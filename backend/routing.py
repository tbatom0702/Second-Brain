import hashlib
import hmac
import json
from typing import Literal
from uuid import UUID

from fastapi import APIRouter,HTTPException
from pydantic import BaseModel
from . import ai

router=APIRouter(prefix="/api/ai/routes")
TASKS=("chat","assist","review","sorting","vision","discovery")


def settings(db):
    pinned={task:dict(main=main,standby=standby) for task,main,standby in
            db.execute("SELECT task,main,standby FROM ai_routes")}
    targets=dict(db.execute("SELECT task,id FROM ai_targets").fetchall())
    result={task:dict(**pinned.get(task,{}),target=targets.get(task),notes=[]) for task in TASKS}
    for task,note in db.execute("SELECT task,note_id FROM ai_task_grants ORDER BY note_id"):
        result[task]["notes"].append(str(note))
    return result


class Change(BaseModel):
    task:Literal["chat","assist","review","sorting","vision","discovery","default","本机","局域网"]
    inherit:bool|None=None
    main:UUID|None=None
    standby:UUID|None=None
    signature:str=""


def change(p,commit):
    with ai.connect() as db:
        db.execute("SELECT revision FROM library FOR UPDATE")
        db.execute("SELECT active FROM ai_gateway FOR UPDATE")
        models={i:(version,zone,vision,name) for i,version,zone,vision,name in db.execute("""
            SELECT m.id,m.version,z.zone,m.vision,m.model FROM ai_models m JOIN ai_zones z USING(id)
            WHERE m.enabled AND m.tested=m.version FOR SHARE OF m""")}
        for ident in (p.main,p.standby):
            if ident is None:
                continue
            if ident not in models:
                raise HTTPException(409,"模型未启用、配置已变化或尚未通过连接测试")
            if p.task=="vision" and not models[ident][2]:
                raise HTTPException(422,"图片理解需要主备模型均支持图片")
        if p.standby and (not p.main or p.main==p.standby or models[p.main][1]!=models[p.standby][1]):
            raise HTTPException(403,"备用模型必须与主模型不同且位于同一信任区域")
        old=settings(db)
        previous=db.execute("SELECT active FROM ai_gateway").fetchone()[0]
        zones=dict(db.execute("SELECT zone,inherit FROM ai_zone_policy").fetchall())
        if p.task in zones:
            if p.inherit is None or p.main or p.standby:
                raise HTTPException(422,"请指定区域授权方式")
            db.execute("UPDATE ai_zone_policy SET inherit=%s WHERE zone=%s",(p.inherit,p.task))
        elif p.task=="default":
            if not p.main or p.standby or models[p.main][1]=="云端":
                raise HTTPException(403,"全局默认只允许本机或局域网模型")
            db.execute("UPDATE ai_gateway SET active=%s",(p.main,))
        else:
            db.execute("DELETE FROM ai_routes WHERE task=%s",(p.task,))
            if p.main:
                db.execute("INSERT INTO ai_routes VALUES (%s,%s,%s,%s,%s)",
                    (p.task,p.main,models[p.main][0],p.standby,models[p.standby][0] if p.standby else None))
        new=settings(db)
        changes=[]
        for task in TASKS:
            if old[task]!=new[task] or task==p.task:
                a,b=set(old[task]["notes"]),set(new[task]["notes"])
                changes.append(dict(task=task,before=old[task]["target"],after=new[task]["target"],
                                    added=len(b-a),removed=len(a-b),total=len(b)))
        bound=db.execute("SELECT count(*) FROM review_tasks WHERE NOT deleted").fetchone()[0]
        data=[p.task,p.main,p.standby,previous,old,new,bound,zones,p.inherit,
              [models.get(i) for i in (p.main,p.standby)]]
        signature=hmac.digest(ai.SIGNING_KEY,json.dumps(data,default=str,sort_keys=True).encode(),"sha256").hex()
        if not commit:
            # 按真实权限视图试算，预览不提交。
            db.rollback()
        elif not hmac.compare_digest(signature.encode(),p.signature.encode()):
            raise HTTPException(409,"模型、授权或路由已变化，请重新预览")
        return dict(signature=signature,changes=changes,bound=bound)


@router.post("/preview")
def preview(p:Change):
    return change(p,False)


@router.post("/apply")
def apply(p:Change):
    return change(p,True)

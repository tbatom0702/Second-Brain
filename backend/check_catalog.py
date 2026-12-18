from uuid import uuid4
from unittest.mock import patch
from .catalog import migrate, RAW, FOLDERS
from . import voice
from psycopg.types.json import Jsonb
from .catalog import TECH, STUDY, LEARNING, AI, DEV


def check_merge(connect):
    with connect() as db:
        branch=TECH+"/AI 模型/历史"
        reading=STUDY+"/阅读笔记"
        folders=["02 · 商业经营","03 · 投资与财富",TECH,TECH+"/AI 模型",branch,
                 TECH+"/软件开发",STUDY,reading,STUDY+"/课程学习"]
        db.execute("UPDATE library SET folders=%s,routes=%s,catalog_version=0",
                   (folders,Jsonb({"微信文件":branch,"网页收藏":reading})))
        for path,mode in [(TECH,"manual"),(STUDY,"block"),(reading,"auto"),(branch,"manual")]:
            db.execute("INSERT INTO ai_folder_policy VALUES (%s,%s)",(path,mode))
        mid=db.execute("SELECT id FROM ai_models WHERE provider='qwen3-8-27b'").fetchone()[0]
        ids=[]
        for path in (branch,reading,STUDY+"/课程学习",TECH+"/软件开发",STUDY):
            ident=uuid4()
            ids.append(ident)
            n=dict(id=str(ident),title="迁移测试",folder=path,at=42,privacy=1,trash=False,body="原文")
            db.execute("INSERT INTO notes(id,data) VALUES (%s,%s)",(ident,Jsonb(n)))
        db.execute("INSERT INTO ai_allowed VALUES (%s,42,%s)",(ids[0],mid))
        db.execute("INSERT INTO ai_denied VALUES (%s)",(ids[3],))
        def snapshot():
            return db.execute("SELECT revision,folders,routes FROM library").fetchone()
        rev=snapshot()[0]
        migrate(db)
        result=snapshot()
        migrate(db)
        assert result==snapshot() and result[0]==rev+1
        assert result[1][:2]==folders[:2] and TECH not in result[1] and STUDY not in result[1]
        assert result[2]=={"微信文件":AI+"/AI 模型/历史","网页收藏":LEARNING+"/阅读笔记"}
        assert db.execute("SELECT data->>'folder' FROM notes WHERE id=%s",(ids[3],)).fetchone()[0]==DEV+"/软件开发"
        assert set(db.execute("SELECT note_id FROM ai_access WHERE note_id=ANY(%s)",(ids,)).fetchall())=={(ids[0],),(ids[1],)}
        assert db.execute("SELECT mode FROM ai_folder_policy WHERE folder=%s",(LEARNING+"/课程学习",)).fetchone()==("block",)
        db.rollback()


def check_catalog(client,connect):
    def lib():
        return client.get("/api/library").json()

    def mutate(action,**kw):
        return client.post("/api/organize",json=dict(action=action,revision=lib()["revision"],**kw))

    before=lib()
    with connect() as db:
        migrate(db)
        migrate(db)
    after=lib()
    assert after["revision"]==before["revision"]+1
    assert len(set(FOLDERS))==len(FOLDERS) and len(after["routes"])==14
    assert set(FOLDERS)<=set(after["folders"])
    check_merge(connect)
    assert [{**n,"folder":""} for n in before["entries"]]==[{**n,"folder":""} for n in after["entries"]]
    assert any(n["folder"]==RAW+"微信语音" for n in after["entries"])
    routes=after["routes"]
    routes["微信文字"]=RAW+"随手记录"
    assert mutate("routes",routes=routes).is_success
    assert mutate("move",path=RAW+"随手记录",parent=RAW[:-1],name="速记").is_success
    assert mutate("up",path=RAW+"速记").is_success
    assert lib()["routes"]["微信文字"]==RAW+"速记"
    session=uuid4()
    with connect() as db:
        db.execute("UPDATE voice_config SET session=%s",(session,))
    msg=dict(message_type=1,from_user_id="self",message_id=100,item_list=[
        dict(type=1,text_item=dict(text="自动归档")),
        dict(type=2,image_item=dict(media={})),
        dict(type=4,file_item=dict(file_name="说明.pdf",media={}))])
    with patch("backend.voice.download",side_effect=[b"\x89PNG\r\n\x1a\n",b"%PDF-1.4"]):
        for _ in range(2):
            voice.receive(dict(owner="self",bot="test"),session,dict(msgs=[msg]))
    entries=lib()["entries"]
    assert len(entries)==len(before["entries"])+3
    for source,path in [("微信文字","速记"),("微信图片","图片与截图"),("微信文件","文档资料")]:
        assert any(n.get("source")==source and n["folder"]==RAW+path for n in entries)
    assert mutate("remove",path=RAW+"速记").is_success
    assert lib()["routes"]["微信文字"]==""
    print("目录初始化、迁移、排序、映射联动及微信图文文件归档校验完成")

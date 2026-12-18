import json
import time
from unittest.mock import patch
from uuid import uuid4

from . import sorting,ai
from .catalog import RAW


def check_sorting(client,connect):
    api="/api/sorting"
    def lib():
        return client.get("/api/library").json()
    def save(n):
        assert client.post("/api/library",json=dict(revision=lib()["revision"],action="save",entries=[n])).is_success
    now=int(time.time()*1000)
    with connect() as db:
        db.execute("UPDATE sorting_config SET since=%s",(now,))
    n=dict(id=str(uuid4()),title="模拟会议",body="项目流程需要按周核对",folder=RAW+"微信文字",
           at=now,privacy=1,level=0,source="微信文字")
    save(n)
    copy=dict(n,id=str(uuid4()),title="另一个来源",privacy=3)
    save(copy)
    target=sorting.targets(lib()["folders"])[0]
    result=dict(title="流程检查",body="建议核对",source_line=1,tags=["流程"],folder=target,level=2,reason="会议")
    path=api+"/"+n["id"]
    def fake(m,messages,kind):
        assert m["provider"]==ai.LAN_PROVIDER and copy["title"] not in str(messages)
        yield ai.packet(text=json.dumps(result))
        yield ai.packet(done=True)
    with patch("backend.ai.generate",fake):
        assert client.post(api+"/automatic?enabled=false").is_success
        assert not sorting.process()
        assert client.post(api+"/automatic?enabled=true").is_success
        assert sorting.process()
        assert client.post(api+"/"+copy["id"]+"/generate").status_code==403
        d=client.get(path).json()
        assert "matches" in d,client.get(api).json()
        assert d["card"]["quote"]==n["body"]
        assert d["matches"][0]["exact"] and d["matches"][0]["id"]==copy["id"]
        payload=dict(**result,token=d["token"])
        def archive(**kw):
            return client.post(path+"/archive",json=dict(payload,**kw))
        assert archive().status_code==403
        assert archive(confirmed=True,level=5).status_code==422
        assert archive(confirmed=True,folder="不存在").status_code==409
        save(dict(n,at=now+1))
        assert archive(confirmed=True).status_code==409
        assert client.post(path+"/generate").json()["state"]=="pending"
        assert archive(confirmed=True).status_code==409
        payload["token"]=client.get(path).json()["token"]
        key=archive(confirmed=True).json()["id"]
        assert archive(confirmed=True).status_code==409
        notes={e["id"]:e for e in lib()["entries"]}
        assert notes[n["id"]]["folder"]==n["folder"] and notes[n["id"]]["body"]==n["body"]
        assert "#note-"+n["id"] in notes[key]["body"] and notes[key]["folder"]==target
        assert not sorting.process()
    print("自动分类、重复检测、权限校验、版本冲突、确认归档和来源回链校验完成")

from uuid import uuid4
from unittest.mock import patch
from .catalog import migrate, RAW, FOLDERS
from . import voice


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

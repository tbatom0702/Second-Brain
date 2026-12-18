from unittest.mock import patch, Mock
from uuid import uuid4
import io
import wave
from . import voice


def check_voice(client, connect):
    # 用合成静音帧覆盖微信原始 Opus 封装，不保存用户的真实语音样本。
    opus=b"#!OPUS_RAW_V1\x02\x01\x00"+b"\x03\x00\xf8\xff\xfe"*10
    decoded,ext,mime=voice.audio(opus)
    assert ext=="wav" and mime=="audio/wav"
    with wave.open(io.BytesIO(decoded)) as wav:
        assert wav.getnframes()==4800 and wav.getframerate()==24000
    base="/api/voice"
    def items():
        return client.get(base).json()["items"]
    session=uuid4()
    with connect() as db:
        db.execute("UPDATE voice_config SET session=%s",(session,))
    account=dict(owner="self",bot="test")
    out=io.BytesIO()
    with wave.open(out,"wb") as w:
        w.setparams((1,2,24000,0,"NONE",""))
        w.writeframes(bytes(48000))
    raw=out.getvalue()
    msg=dict(message_type=1,from_user_id="self",message_id=1,item_list=[
        dict(type=3,voice_item=dict(media={"key":"dummy"},text="第一句。第二句"))])
    with patch("backend.voice.download",return_value=raw):
        voice.receive(account,session,dict(msgs=[msg,msg,dict(msg,message_id=2,from_user_id="other")]))
        assert len(items())==1
        assert client.get("/api/files/"+items()[0]["raw_digest"]).content==raw
        assert items()[0]["transcript"]=="第一句。第二句"
        assert client.post(base+"/settings",json={"key":"mock-voice-key","auto":True}).is_success
        msg["message_id"]=3
        del msg["item_list"][0]["voice_item"]["text"]
        voice.receive(account,session,dict(msgs=[msg]))
        assert items()[0]["state"]=="queued"
        response=Mock()
        response.json.return_value={"text":"这是测试"}
        with patch("backend.gateway.httpx.post",return_value=response):
            voice.process()
        assert items()[0]["transcript"]=="这是测试"
        lib=client.get("/api/library").json()
        n=next(x for x in lib["entries"] if x["id"]==items()[0]["note_id"])
        assert n["level"]==0 and n["body"]=="这是测试。" and n["privacy"]==1
    assert client.post(base+"/upload",files={"file":("fake.wav",b"wrong")}).status_code==415
    ident=client.post(base+"/upload",files={"file":("test.wav",raw)}).json()["id"]
    assert items()[0]["state"]=="waiting"
    lib=client.get("/api/library").json()
    n=next(x for x in lib["entries"] if x["id"]==ident)
    assert client.post("/api/library",json=dict(action="save",revision=lib["revision"],entries=[dict(n,privacy=2)])).is_success
    assert client.post(base+"/"+ident+"/retry",json={}).status_code==409
    assert client.post(base+"/disconnect",json={}).is_success
    print("语音入库、个人消息过滤、去重、模拟转写和隐私校验完成")

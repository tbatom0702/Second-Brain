import base64
import hashlib
import io
import json
import re
import secrets
import subprocess
import time
import wave
from datetime import datetime
from threading import Lock
from urllib.parse import urlsplit, urlencode
from uuid import UUID, uuid4

import httpx
import segno
import win32crypt
from cryptography.hazmat.primitives.ciphers import Cipher, algorithms, modes
from cryptography.hazmat.primitives.padding import PKCS7
from fastapi import APIRouter, HTTPException, UploadFile
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb
from pydantic import BaseModel, Field, SecretStr

from . import ai
from .db import ROOT

router = APIRouter(prefix="/api/voice")
HOST = "https://ilinkai.weixin.qq.com"
CDN = "https://novac2c.cdn.weixin.qq.com/c2c/download"
APP = {"iLink-App-Id":"bot","iLink-App-ClientVersion":str(0x030001)}
INFO = {"channel_version":"3.0.1/second-brain-0.5.5","bot_agent":"SecondBrain/0.5.5"}
LIMIT = 24_000_000
login = {}
guard = Lock()


def protect(value, key):
    return win32crypt.CryptProtectData(value.encode(),"第二大脑",key,None,None,1)


def reveal(value, key):
    return win32crypt.CryptUnprotectData(value,key,None,None,1)[1].decode()


def headers(token=None):
    h = dict(APP, AuthorizationType="ilink_bot_token")
    h["X-WECHAT-UIN"] = base64.b64encode(str(secrets.randbits(32)).encode()).decode()
    if token:
        h["Authorization"] = "Bearer "+token
    return h


def safe_url(url):
    u = urlsplit(url)
    if (u.scheme != "https" or u.username or u.password or u.port not in (None,443)
            or not re.fullmatch(r"[a-zA-Z0-9.-]+\.weixin\.qq\.com",u.netloc)):
        raise ValueError("微信域名异常")
    return url


def call(host, path, data, token=None):
    response = httpx.post(safe_url(host+"/ilink/bot/"+path), json=data, headers=headers(token),
                          timeout=50 if token else 12, trust_env=False, follow_redirects=False)
    response.raise_for_status()
    return response.json()


@router.post("/qr")
def qr():
    try:
        data = call(HOST,"get_bot_qrcode?bot_type=3",{"local_token_list":[]})
        image = segno.make_qr(data["qrcode_img_content"]).png_data_uri(scale=5)
        with guard:
            login.clear()
            login.update(id=secrets.token_hex(16), code=data["qrcode"],host=HOST, end=time.monotonic()+300)
            return {"id":login["id"],"image":image}
    except Exception:
        raise HTTPException(502,"无法获取微信二维码，请检查网络后重试") from None


class Scan(BaseModel):
    id: str
    pin: str = Field(default="",pattern=r"^[0-9]{0,10}$")


@router.post("/scan")
def scan(p: Scan):
    with guard:
        if login.get("id")!=p.id or time.monotonic()>login["end"]:
            return {"status":"expired"}
        params = {"qrcode":login["code"]}
        host = login["host"]
    if p.pin:
        params["verify_code"]=p.pin
    try:
        r=httpx.get(safe_url(host+"/ilink/bot/get_qrcode_status"),params=params,headers=APP,
                    timeout=40,trust_env=False,follow_redirects=False)
        r.raise_for_status()
        data=r.json()
        status=data.get("status","wait")
        with guard:
            if login.get("id")!=p.id:
                return {"status":"expired"}
            if status=="scaned_but_redirect":
                login["host"]=safe_url("https://"+data["redirect_host"])
            if status=="confirmed":
                account=dict(token=data["bot_token"],owner=data["ilink_user_id"],
                             bot=data["ilink_bot_id"],host=safe_url((data.get("baseurl") or HOST).rstrip("/")))
                if not all(account.values()):
                    raise ValueError()
                with ai.connect() as db:
                    db.execute("""UPDATE voice_config SET binding=%s,session=%s,sync_cursor='',synced=NULL,
                        auto_asr=false,status='已连接，等待同步'""",
                        (protect(json.dumps(account),b"ilink"),uuid4()))
                login.clear()
        return {"status":status}
    except httpx.TimeoutException:
        return {"status":"wait"}
    except Exception:
        raise HTTPException(502,"绑定未完成，请刷新二维码") from None


@router.post("/disconnect")
def disconnect():
    with guard, ai.connect() as db:
        login.clear()
        db.execute("""UPDATE voice_config SET binding=NULL,session=NULL,sync_cursor='',status='未连接',
            synced=NULL,auto_asr=false""")
    return {"ok":True}


def decrypt(raw,key):
    key=base64.b64decode(key,validate=True)
    if len(key)==32:
        key=bytes.fromhex(key.decode())
    if len(key)!=16:
        raise ValueError()
    # 微信 CDN 协议使用 AES-128-ECB 和 PKCS#7 填充。
    dec=Cipher(algorithms.AES(key),modes.ECB()).decryptor()
    pad=PKCS7(128).unpadder()
    return pad.update(dec.update(raw)+dec.finalize())+pad.finalize()


def download(media):
    url=media.get("full_url") or CDN+"?"+urlencode({"encrypted_query_param":media["encrypt_query_param"]})
    with httpx.stream("GET",safe_url(url),trust_env=False,follow_redirects=False,timeout=25) as r:
        r.raise_for_status()
        buf=bytearray()
        for part in r.iter_bytes():
            buf.extend(part)
            if len(buf)>LIMIT+16:
                raise OverflowError("微信附件超过 24 MB")
    return decrypt(bytes(buf),media["aes_key"])


def audio(raw):
    opus=raw.startswith(b"#!OPUS_RAW_V1")
    if opus or raw.startswith((b"#!SILK_V3", b"\x02#!SILK_V3")):
        try:
            script="opus.mjs" if opus else "silk.mjs"
            pcm=subprocess.run(["node",str(ROOT/"backend"/script)],input=raw,capture_output=True,
                timeout=20,check=True,creationflags=subprocess.CREATE_NO_WINDOW).stdout
            out=io.BytesIO()
            with wave.open(out,"wb") as w:
                w.setparams((1,2,24000,0,"NONE",""))
                w.writeframes(pcm)
            return out.getvalue(),"wav","audio/wav"
        except (OSError,subprocess.SubprocessError):
            return (raw,"opusraw","application/octet-stream") if opus else (raw,"silk","audio/silk")
    if raw.startswith(b"RIFF") and raw[8:12]==b"WAVE":
        return raw,"wav","audio/wav"
    if raw.startswith(b"ID3") or (len(raw)>1 and raw[0]==255 and raw[1]&224==224):
        return raw,"mp3","audio/mpeg"
    if raw[4:8]==b"ftyp":
        return raw,"m4a","audio/mp4"
    if raw.startswith(b"OggS"):
        return raw,"ogg","audio/ogg"
    if raw.startswith(b"\x1a\x45\xdf\xa3"):
        return raw,"webm","audio/webm"
    if raw.startswith(b"#!AMR"):
        return raw,"amr","audio/amr"
    raise HTTPException(415,"无法识别音频，请使用 WAV、MP3、M4A、OGG、WebM 或 SILK")


def tidy(text):
    lines=[]
    for line in text.splitlines():
        line=line.strip()
        if not line:
            continue
        if re.search(r"[\u4e00-\u9fff]$",line):
            line+="。"
        lines.extend(re.sub(r"([。！？!?])(?=\S)",r"\1\n",line).splitlines())
    return "\n\n".join(lines)


def store(db,raw):
    digest=hashlib.sha256(raw).hexdigest()
    db.execute("INSERT INTO attachments VALUES (%s,%s) ON CONFLICT DO NOTHING",(digest,raw))
    return digest


def ingest(event,origin,text,raw=None,name="",session=None,at=None):
    text=text.replace("\x00","").strip()
    if not text and not raw:
        raise ValueError("消息为空")
    media=origin in ("微信图片","微信文件")
    play=audio(raw) if raw and not media else None
    with ai.connect() as db:
        routes=db.execute("SELECT routes FROM library FOR UPDATE").fetchone()[0] or {}
        active,auto,has_key=db.execute("SELECT session,auto_asr,asr_key IS NOT NULL FROM voice_config FOR SHARE").fetchone()
        if session and active!=session:
            return
        old=db.execute("SELECT note_id FROM voice_items WHERE event=%s",(event,)).fetchone()
        if old:
            return old[0]
        at=at or int(time.time()*1000)
        ident=uuid4()
        digest=None
        engine=("微信转写" if origin=="微信语音" else "微信文本" if session else "手动录入") if text else ""
        title=text[:32].splitlines()[0] if text else "语音 · "+datetime.fromtimestamp(at/1000).strftime("%m-%d %H:%M")
        target=routes.get("本地录音" if origin=="本机上传" else origin,"")
        note=dict(id=str(ident),title=title,folder=target,body=tidy(text),source=origin,at=at,created=at,
                  level=0,privacy=1,tags=["语音" if raw else "微信"],trash=False,star=False,pinned=False)
        state="done" if text else "waiting"
        if media:
            digest=store(db,raw)
            mime="application/octet-stream"
            for prefix,kind in [(b"\xff\xd8\xff","image/jpeg"),(b"\x89PNG\r\n\x1a\n","image/png"),
                                (b"%PDF-","application/pdf"),(b"GIF8","image/gif")]:
                if raw.startswith(prefix):
                    mime=kind
            if raw.startswith(b"RIFF") and raw[8:12]==b"WEBP":
                mime="image/webp"
            name=name or "微信图片."+mime.split("/")[-1]
            note.update(title=name,tags=[origin],file=dict(name=name,type=mime,digest=digest))
        elif play:
            payload,ext,mime=play
            digest=store(db,raw)
            name=name or ("微信语音.opusraw" if raw.startswith(b"#!OPUS_RAW_V1") else "微信语音.silk" if raw!=payload else "微信语音."+ext)
            note["file"]=dict(digest=digest if raw==payload else store(db,payload),name="录音."+ext,type=mime)
            if not text and has_key and session and auto and ext not in ("silk","amr","opusraw"):
                state="queued"
        db.execute("INSERT INTO notes VALUES (%s,%s,%s)",(ident,Jsonb(note),note.get("file",{}).get("digest")))
        if media:
            state="attachment"
            from .parsing import enqueue
            enqueue(db,note)
        db.execute("""INSERT INTO voice_items(note_id,event,origin,raw_digest,raw_name,transcript,engine,state,original_at)
            VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s)""",(ident,event,origin,digest,name,text,engine,state,at))
        db.execute("UPDATE library SET revision=revision+1")
        return ident


def receive(account,session,data):
    for msg in data.get("msgs",[]):
        if (msg.get("from_user_id")!=account["owner"] or msg.get("message_type")!=1
                or msg.get("group_id") or msg.get("message_state")==1):
            continue
        for i,item in enumerate(msg.get("item_list",[])):
            key=msg.get("message_id") or msg.get("seq") or msg.get("client_id")
            if not key or item.get("type") not in (1,2,3,4):
                continue
            event=hashlib.sha256(f"{account['bot']}:{key}:{i}".encode()).hexdigest()
            with ai.connect() as db:
                if db.execute("SELECT 1 FROM voice_items WHERE event=%s",(event,)).fetchone():
                    continue
            if item["type"] in (2,4):
                image=item["type"]==2
                obj=item.get("image_item" if image else "file_item") or {}
                media=dict(obj.get("media") or {})
                if image and obj.get("aeskey"):
                    media["aes_key"]=base64.b64encode(bytes.fromhex(obj["aeskey"])).decode()
                name="" if image else re.split(r"[/\\]",obj.get("file_name") or "")[-1][:200] or "微信文件"
                try:
                    raw=download(media)
                except OverflowError:
                    ingest(event,"微信文字","附件超过 24 MB，未保存原件，请从本机导入："+(name or "微信图片"),
                           session=session,at=msg.get("create_time_ms"))
                    continue
                ingest(event,"微信图片" if image else "微信文件","",raw,name,session,msg.get("create_time_ms"))
                continue
            voice=item.get("voice_item") if item["type"]==3 else None
            if voice is not None:
                raw=download(voice["media"]) if voice.get("media") else None
                text=voice.get("text") or ""
            else:
                raw=None
                text=item.get("text_item",{}).get("text","")
                if not text.strip():
                    continue
            ingest(event,"微信语音" if voice is not None else "微信文字",text,raw,
                   session=session,at=msg.get("create_time_ms"))


def sync(session,status,cursor=None):
    with ai.connect() as db:
        db.execute("""UPDATE voice_config SET status=%s,sync_cursor=coalesce(%s,sync_cursor),
            synced=CASE WHEN %s THEN now() ELSE synced END WHERE session=%s""",
            (status,cursor,cursor is not None,session))


def listen(stop):
    while not stop.wait(2):
        session=None
        try:
            with ai.connect() as db:
                binding,session,cursor,status=db.execute("SELECT binding,session,sync_cursor,status FROM voice_config").fetchone()
            if not binding or status=="登录失效，请重新绑定":
                continue
            account=json.loads(reveal(binding,b"ilink"))
            data=call(account["host"],"getupdates",{"get_updates_buf":cursor,"base_info":INFO},account["token"])
            if -14 in (data.get("ret"),data.get("errcode")):
                sync(session,"登录失效，请重新绑定")
                continue
            if data.get("ret") or data.get("errcode"):
                raise ValueError()
            receive(account,session,data)
            sync(session,"已连接",data.get("get_updates_buf") or cursor)
        except httpx.TimeoutException:
            continue
        except Exception:
            if session:
                try:
                    sync(session,"同步异常，稍后重试。持续失败请重新绑定")
                except Exception:
                    pass
            stop.wait(15)

@router.get("")
def overview():
    with ai.connect() as db:
        c=db.cursor(row_factory=dict_row)
        result=c.execute("SELECT status,synced,binding IS NOT NULL AS bound,asr_key IS NOT NULL AS ready,auto_asr FROM voice_config").fetchone()
        result["revision"]=db.execute("SELECT revision FROM library").fetchone()[0]
        result["items"]=c.execute("""SELECT note_id,origin,received,raw_digest,raw_name,transcript,engine,state,error,
            data->>'title' AS title,data->'file' AS file,coalesce((data->>'privacy')::int,1) AS privacy
            FROM voice_items JOIN notes ON notes.id=note_id WHERE state!='attachment' AND NOT (data->>'trash')::boolean ORDER BY received DESC""").fetchall()
        return result


class Settings(BaseModel):
    key: SecretStr=SecretStr("")
    auto: bool=False
    remove: bool=False


@router.post("/settings")
def settings(p:Settings):
    with ai.connect() as db:
        old=db.execute("SELECT asr_key FROM voice_config FOR UPDATE").fetchone()[0]
        key=p.key.get_secret_value().strip()
        if key and not re.fullmatch(r"[!-~]{8,512}",key):
            raise HTTPException(400,"密钥格式错误")
        value=None if p.remove else protect(key,b"asr") if key else old
        if p.auto and not value:
            raise HTTPException(400,"请先填写 OpenAI API 密钥")
        db.execute("UPDATE voice_config SET asr_key=%s,auto_asr=%s",(value,p.auto))
        if not p.auto or key:
            db.execute("UPDATE voice_items SET state='waiting' WHERE state='queued'")
    return {"ok":True}


@router.post("/upload")
def upload(file:UploadFile):
    raw=file.file.read(LIMIT+1)
    if not raw or len(raw)>LIMIT:
        raise HTTPException(413,"请选择 24 MB 以内的音频")
    return {"id":ingest(str(uuid4()),"本机上传","",raw,(file.filename or "录音")[:200])}


@router.post("/{ident}/retry")
def retry(ident:UUID):
    with ai.connect() as db:
        if not db.execute("SELECT 1 FROM voice_config WHERE asr_key IS NOT NULL").fetchone():
            raise HTTPException(400,"请先配置转写密钥")
        if not db.execute("""UPDATE voice_items SET state='manual',error='' FROM notes
            WHERE note_id=%s AND notes.id=note_id AND state IN ('waiting','failed')
            AND NOT (data->>'trash')::boolean AND (data->>'privacy')::int<2
            AND data->'file'->>'type' NOT IN ('audio/silk','audio/amr','application/octet-stream')""",(ident,)).rowcount:
            raise HTTPException(409,"当前格式、隐私等级或处理状态不允许转写")
    return {"ok":True}


def process():
    with ai.connect() as db:
        if not db.execute("SELECT pg_try_advisory_lock(55110)").fetchone()[0]:
            return
        row=db.execute("""SELECT note_id,data,asr_key,content,original_at FROM voice_items
            JOIN notes ON note_id=notes.id JOIN attachments ON attachment=digest CROSS JOIN voice_config
            WHERE (state='manual' OR (state='queued' AND auto_asr)) AND asr_key IS NOT NULL
            AND NOT (data->>'trash')::boolean AND (data->>'privacy')::int<2 ORDER BY received LIMIT 1""").fetchone()
        if not row:
            return
        ident,n,key,raw,at=row
        db.execute("UPDATE voice_items SET state='working' WHERE note_id=%s",(ident,))
        db.commit()
        try:
            r=httpx.post("https://api.openai.com/v1/audio/transcriptions",
                headers={"Authorization":"Bearer "+reveal(key,b"asr")},data={"model":"gpt-transcribe"},
                files={"file":(n["file"]["name"],raw,n["file"]["type"])},timeout=120,trust_env=False,follow_redirects=False)
            r.raise_for_status()
            text=r.json()["text"].strip()
            if not text or "\x00" in text:
                raise ValueError()
        except Exception:
            db.execute("UPDATE voice_items SET state='failed',error='转写失败，请检查密钥、网络和音频后重试' WHERE note_id=%s",(ident,))
            return
        db.execute("SELECT revision FROM library FOR UPDATE")
        current=db.execute("SELECT data FROM notes WHERE id=%s",(ident,)).fetchone()[0]
        error="笔记已变更，转写保留在收件箱，未覆盖正文"
        if current["at"]==at and not current["body"] and not current["trash"] and current.get("privacy",1)<2:
            db.execute("INSERT INTO versions(note_id,data,attachment) SELECT id,data,attachment FROM notes WHERE id=%s",(ident,))
            current.update(at=int(time.time()*1000),title=text[:32].splitlines()[0],body=tidy(text))
            db.execute("DELETE FROM ai_allowed WHERE note_id=%s",(ident,))
            db.execute("UPDATE notes SET data=%s WHERE id=%s",(Jsonb(current),ident))
            db.execute("UPDATE library SET revision=revision+1")
            error=""
        db.execute("UPDATE voice_items SET state='done',engine='OpenAI',transcript=%s,error=%s WHERE note_id=%s",(text,error,ident))


def transcriber(stop):
    with ai.connect() as db:
        if db.execute("SELECT pg_try_advisory_lock(55110)").fetchone()[0]:
            db.execute("UPDATE voice_items SET state='failed',error='上次转写中断' WHERE state='working'")
    while not stop.wait(4):
        try:
            process()
        except Exception:
            stop.wait(10)

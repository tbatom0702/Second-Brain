from uuid import uuid4
from unittest.mock import patch

import psycopg
from fastapi.testclient import TestClient

from .app import app, HOST
from .db import ROOT, config
from .backup import temporary_db, backup


def check():
    with temporary_db() as name:
        with psycopg.connect(**config(True, name)) as db:
            db.execute((ROOT / "backend/schema.sql").read_text(encoding="utf8"))
        with patch("backend.app.connect", lambda: psycopg.connect(**config(False, name))):
            url = "http://" + HOST
            client = TestClient(app, base_url=url)
            api = "/api/library"
            assert client.post(api,json={}).status_code == 403
            client.headers.update({"origin":url, "x-brain":"1"})
            assert client.get(api).json() is None
            binary = b"test attachment"
            digest = client.post("/api/files",files={"file":("sample.txt",binary)}).json()["digest"]
            assert client.get("/api/files/"+digest).content == binary
            assert client.get("/api/images/"+digest).status_code == 415
            assert client.get("/api/images/"+"0"*64).status_code == 404
            for header, mime in [(b"\x89PNG\r\n\x1a\n","image/png"),
                                 (b"\xff\xd8\xff","image/jpeg"),(b"RIFF1234WEBP","image/webp")]:
                key = client.post("/api/files",files={"file":("sample.bin",header)}).json()["digest"]
                image = client.get("/api/images/"+key)
                assert image.headers["content-type"] == mime and image.content == header
                assert image.headers["x-content-type-options"] == "nosniff"
            n = dict(id=str(uuid4()),title="同名笔记",body="最早正文",at=1,folder="知识",file=dict(digest=digest,name="附件.txt",type="text/plain"))
            v = dict(n,body="旧版")
            def send(action, revision, **kwargs):
                return client.post(api,json=dict(action=action,revision=revision,**kwargs))
            assert send("import",0,folders=["知识"],entries=[n],history=[v]).status_code == 200
            assert send("save",0,entries=[n]).status_code == 409
            assert send("save",1,entries=[dict(n,body="新正文")]).status_code == 200
            assert send("toggle",2,entries=[dict(n,trash=True)]).status_code == 200
            assert send("toggle",3,entries=[dict(n,trash=False,star=True)]).status_code == 200
            assert send("folder",4,folders=["创作"]).status_code == 200
            data = client.get(api).json()
            assert data["entries"][0]["body"] == "新正文" and not data["entries"][0]["trash"]
            assert [h["body"] for h in data["history"]] == ["最早正文","旧版"]
            assert data["entries"][0]["star"]
            assert data["folders"] == ["知识","创作"]
            from .check_ai import check_ai
            from .app import connect
            with patch("backend.ai.connect",connect):
                check_ai(client,connect,n)
                from .check_knowledge import check_knowledge
                check_knowledge(client,n)
                from .check_review import check_review
                check_review(client,connect)
                from .check_voice import check_voice
                check_voice(client,connect)
                from .check_catalog import check_catalog
                check_catalog(client,connect)
                from .check_parsing import check_parsing
                check_parsing(client,connect)
                from .check_sorting import check_sorting
                check_sorting(client,connect)
                from .check_discovery import check_discovery
                check_discovery(client)
                from .check_gateway import check_gateway
                check_gateway(client,connect)
            backup(name).unlink()
            print("隔离库接口和备份恢复校验完成")


if __name__ == "__main__":
    check()

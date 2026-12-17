from contextlib import contextmanager
from unittest.mock import patch
from uuid import uuid4
import json


def check_ai(client, connect, n):
    prefix="/api/ai"
    def post(path,**values):
        return client.post(prefix+path,json=values)
    def settings():
        return client.get(prefix).json()
    key="fake-test-key-12345"
    model=dict(provider="OpenAI",model="unit-test",key=key,currency="USD",enabled=True,input_rate=2,output_rate=8)
    assert post("/models",**dict(model,provider="invalid")).status_code==400
    ident=post("/models",**model).json()["id"]
    assert key not in str(settings())
    with connect() as db:
        assert key.encode() not in db.execute("SELECT secret FROM ai_models").fetchone()[0]
    query=dict(id=ident,scope="doc",doc=n["id"],question="正文")
    permission=dict(id=n["id"],at=n["at"],allow=True)
    assert post("/preview",**query).status_code==403
    assert post("/permission",**permission).is_success
    plan=post("/preview",**query).json()
    assert "新正文" in str(plan) and "旧版" not in str(plan)
    assert post("/chat",**query).status_code==409
    assert post("/permission",**dict(permission,allow=False)).is_success
    assert post("/chat",**query,signature=plan["signature"]).status_code==403
    assert post("/permission",**permission).is_success
    private=dict(n,id=str(uuid4()),body="秘密正文",file=None)
    assert client.post("/api/library",json=dict(action="save",entries=[private],revision=5)).is_success
    query.update(scope="library")
    plan=post("/preview",**query).json()
    assert len(plan["refs"])==1 and "秘密" not in str(plan)
    query.update(signature=plan["signature"])
    assert post("/chat",**dict(query,question="正文变动")).status_code==409

    calls=[]
    @contextmanager
    def fake(method,url,**kwargs):
        assert kwargs["headers"]["Authorization"]=="Bearer "+key
        assert "秘密" not in str(kwargs["json"])
        calls.append(url)
        class Response:
            status_code=200
            def iter_lines(self):
                for word in ["回答","[1]"]:
                    yield "data: "+json.dumps({"choices":[{"delta":{"content":word}}]})
                yield 'data: {"choices":[],"usage":{"prompt_tokens":100,"completion_tokens":50}}'
                yield "data: [DONE]"
        yield Response()
    with patch("backend.ai.httpx.stream",fake):
        result=[json.loads(x) for x in post("/chat",**query).text.splitlines()]
        assert result[0]["text"]=="回答" and result[1]["text"]=="[1]"
        assert float(result[2]["cost"])==0.0006
        assert post("/test/"+ident).is_success
        usage=settings()["usage"][0]
        assert usage["calls"]==2 and float(usage["cost"])==0.0012
        for vendor in ["DeepSeek","通义千问（北京）"]:
            other=post("/models",**dict(model,provider=vendor,input_rate=None)).json()["id"]
            assert post("/test/"+other).json()["cost"] is None
            assert client.delete(prefix+"/models/"+other).is_success
        assert len(set(calls))==3
    assert client.post("/api/library",json=dict(action="save",entries=[n],revision=6)).is_success
    assert not settings()["allowed"]
    assert post("/models",**dict(model,id=ident,enabled=False,key=None)).is_success
    assert post("/test/"+ident).status_code==403

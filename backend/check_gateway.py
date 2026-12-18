from contextlib import contextmanager
from unittest.mock import patch

from . import gateway


def check_gateway(client, connect):
    def config():
        return client.get("/api/ai").json()
    def post(path,**body):
        return client.post("/api/ai/"+path,json=body)
    def switch(model):
        return post("default",id=model["id"],version=model["version"],confirmed=True)
    current=config()["active"]
    assert current
    spec=dict(provider=gateway.COMPAT,model="offline-test",currency="CNY",enabled=True)
    for url in ["http://127.0.0.1:4173/v1","http://192.168.0.1:8080/v1?key=x",
                "http://example.org:80/v1","http://169.254.169.254:80/v1","http://8.8.8.8:80/v1"]:
        assert post("models",endpoint=url,**spec).status_code==422
    endpoint="http://192.168.90.12:9000/v1"
    assert post("models",endpoint=endpoint,key="not-a-real-key",**spec).status_code==422
    ident=post("models",endpoint=endpoint,**spec).json()["id"]
    model=next(m for m in config()["models"] if m["id"]==ident)
    assert config()["active"]==current and switch(model).status_code==409
    assert post("models",id=ident,endpoint=endpoint.replace("9000","9001"),**spec).status_code==409
    calls=[]
    @contextmanager
    def fake(method,url,**kwargs):
        assert url==endpoint+"/chat/completions" and not kwargs["follow_redirects"] and not kwargs["trust_env"]
        assert not kwargs["headers"] and kwargs["json"]["model"]==spec["model"]
        calls.append(url)
        class Response:
            status_code=200
            def iter_lines(self):
                yield 'data: {"choices":[{"delta":{"content":"OK"}}]}'
                yield 'data: [DONE]'
        yield Response()
    def graph():
        return client.get("/api/discovery").json()
    with patch("backend.gateway.httpx.stream",fake):
        assert post("test/"+ident).is_success and switch(model).is_success
        assert config()["active"]==ident and graph()["model"]==spec["model"]
        assert switch(next(m for m in config()["models"] if m["provider"]=="OpenAI")).status_code==409
        q=dict(question="跨文档检索")
        preview=client.post("/api/discovery/preview",json=q).json()
        assert preview["model"]==spec["model"]
        query=dict(id=ident,doc=preview["sources"][0]["id"],question="概括",scope="doc")
        signed=post("preview",**query).json()["signature"]
        assert '"text": "OK"' in post("chat",signature=signed,**query).text
        with connect() as db:
            db.execute("UPDATE ai_models SET tested=version WHERE enabled")
        cloud=next(m["id"] for m in config()["models"] if m["provider"]=="OpenAI" and m["enabled"])
        local=post("models",endpoint="http://127.0.0.1:8101/v1",**dict(spec,model="local-unit")).json()["id"]
        with connect() as db:
            db.execute("UPDATE ai_models SET tested=version WHERE id=%s",(local,))
        route=dict(task="discovery",main=current,standby=ident)
        for cross in (cloud,local):
            assert post("routes/preview",**dict(route,standby=cross)).status_code==403
        assert post("routes/preview",task="vision",main=ident).status_code==422
        def apply(data):
            plan=post("routes/preview",**data).json()
            return post("routes/apply",signature=plan["signature"],**data)
        plan=post("routes/preview",**route).json()
        assert graph()["model"]==spec["model"] and plan["changes"][0]["after"]==current
        assert post("routes/apply",**route).status_code==409
        assert apply(route).is_success
        assert graph()["model"]=="Qwen3.8-27B"
        before=config()["routes"]["discovery"]["notes"]
        assert apply(dict(task="局域网",inherit=False)).is_success
        assert len(config()["routes"]["discovery"]["notes"])<len(before)
        assert apply(dict(task="局域网",inherit=True)).is_success
        assert config()["routes"]["discovery"]["notes"]==before
        assert post("routes/preview",task="云端",inherit=True).status_code==422
        assert client.post("/api/discovery/search",json=dict(q,signature=preview["signature"])).status_code==409
        assert apply(dict(task="sorting",main=cloud)).is_success
        assert not config()["routes"]["sorting"]["notes"]
        assert apply(dict(task="sorting")).is_success
        assert apply(dict(task="discovery",main=ident,standby=current)).is_success
        with patch("backend.gateway.httpx.stream",side_effect=OSError("模拟离线")) as interrupted:
            assert post("test/"+ident).status_code==502
            assert interrupted.call_count==1 and switch(model).status_code==409
            assert config()["active"]==ident
            overview=config()
            assert not overview["routes"]["discovery"]["target"]
            assert next(m for m in overview["models"] if m["id"]==ident)["health"]=="failed"
            assert apply(dict(task="discovery",main=current)).is_success
            assert graph()["model"]=="Qwen3.8-27B"
            assert apply(dict(task="discovery")).is_success
        assert post("models",id=ident,endpoint=endpoint,**dict(spec,enabled=False)).is_success
        assert not graph()["model"] and graph()["nodes"]
        assert client.post("/api/discovery/preview",json=q).status_code==403
        assert post("test/"+ident).status_code==403 and len(calls)==2
        assert switch(model).status_code==409
    print("默认模型验证、私网地址边界、离线图谱、停用和禁止回退校验完成")

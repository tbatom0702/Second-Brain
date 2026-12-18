import json
from unittest.mock import patch
from uuid import uuid4
from . import ai, discovery


def check_discovery(client):
    path="/api/discovery"
    a,b,c=[str(uuid4()) for _ in range(3)]
    for key,body,privacy in [(a,"方案甲\n启用人工确认流程",1),(b,"跳过人工确认流程 #note-"+a,0),(c,"保密资料不可外发",3)]:
        lib=client.get("/api/library").json()
        note=dict(id=key,body=body,privacy=privacy,at=99,folder="",title="试验"+key[:4])
        assert client.post("/api/library",json=dict(action="save",revision=lib["revision"],entries=[note])).is_success
    graph=client.get(path).json()
    assert c not in str(graph) and any({e["a"],e["b"]}=={a,b} and e["kind"]=="原文链接" for e in graph["edges"])
    q=dict(question="两份流程是否兼容",ids=[a,b])
    def post(action,**changes):
        return client.post(path+"/"+action,json=dict(q,**changes))
    assert post("preview",ids=[c]).status_code==409
    p=post("preview").json()
    q["signature"]=p["signature"]
    assert post("search",question="替换问题").status_code==409
    refs=[dict(i=i,quote="启用人工确认流程" if s["id"]==a else "跳过人工确认流程") for i,s in enumerate(p["sources"],1)]
    raw=dict(findings=[dict(kind="潜在矛盾",claim="确认条件不同",evidence=refs),
        dict(kind="相似观点",claim="单来源",evidence=refs[:1]),
        dict(kind="回答",claim="无效",evidence=[dict(i=1,quote="凭空编造")])])
    def mock(model,messages,kind):
        assert model["provider"]==ai.LAN_PROVIDER and "保密资料" not in str(messages)
        yield ai.packet(text=json.dumps(raw))
        yield ai.packet(done=True)
    partial,recovered=discovery.decode(json.dumps(raw)[:-6])
    assert recovered and len(discovery.verified(partial,p["sources"]))==1
    with patch.object(ai,"generate",mock):
        r=post("search").json()
        assert r["discarded"]==2 and len(r["findings"])==1
        assert next(x for x in r["findings"][0]["refs"] if x["id"]==a)["line"]==2
    assert client.post("/api/ai/permission",json=dict(id=a,at=99,allow=False)).is_success
    assert post("search").status_code==409
    print("图谱链接、观点对比、无效引用过滤、行号和撤权校验完成")

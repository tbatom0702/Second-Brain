from uuid import uuid4


def check_knowledge(client, note):
    def library():
        return client.get("/api/library").json()

    def organize(action, **fields):
        return client.post("/api/organize", json=dict(action=action, revision=library()["revision"], **fields))

    def save(entry, confirmed=False):
        return client.post("/api/library", json=dict(action="save", revision=library()["revision"],
                                                      entries=[entry], confirm_core=confirmed))

    def current():
        return next(e for e in library()["entries"] if e["id"] == note["id"])

    parent = "知识/试验"
    child = parent + "/子目录"
    assert organize("create", parent="知识", name="试验").is_success
    assert organize("create", parent=parent, name="子目录").is_success
    assert organize("move", path=parent, parent=child, name="循环").status_code == 422
    assert organize("remove", path=parent).status_code == 422
    assert organize("create", parent=parent, name="子目录").status_code == 422
    before = library()
    assert organize("batch", ids=[note["id"],str(uuid4())], tags=["不应写入"]).status_code == 409
    assert before == library()
    ids = [e["id"] for e in before["entries"]]
    assert organize("batch", ids=ids, tags=["标签","标签","灵感"], relocate=True, parent=child).is_success
    assert current()["tags"]==["标签","灵感"]
    assert organize("move", path=parent, parent="创作", name="改名").is_success
    assert all(e["folder"]=="创作/改名/子目录" for e in library()["entries"])
    assert organize("remove", path="创作/改名/子目录").is_success
    assert current()["folder"]=="" and current()["file"]==note["file"]
    core=dict(current(), level=5, source="语音", pinned=True)
    assert save(core).status_code == 403
    assert save(core,True).is_success
    assert current()["level"]==5 and current()["pinned"]
    def allow(model_id):
        return client.post("/api/ai/permission", json=dict(id=note["id"],at=note["at"],allow=True,model_id=model_id))
    def preview(model_id):
        return client.post("/api/ai/preview", json=dict(id=model_id,scope="doc",doc=note["id"],question="归纳"))
    def summary(model_id):
        return client.post("/api/ai/preview", json=dict(id=model_id,scope="assist",doc=note["id"],
                                                       at=note["at"],question="全文摘要"))
    models=[client.post("/api/ai/models",json=dict(provider="OpenAI",model="local-test-"+str(i),
            key="test-only",enabled=True,currency="CNY")).json()["id"] for i in range(2)]
    assert allow(models[0]).is_success
    assert preview(models[0]).is_success and preview(models[1]).status_code==403
    assert summary(models[0]).is_success and summary(models[1]).status_code==403
    assert save(dict(core,body="文"*24001),True).is_success
    assert allow(models[0]).is_success and summary(models[0]).status_code==400
    for value in [2,3]:
        assert save(dict(core,privacy=value),True).is_success
        assert allow(None).status_code==403
        assert not client.get("/api/ai").json()["allowed"]
        assert preview(models[0]).status_code==403
        assert summary(models[0]).status_code==403
    print("目录、批量操作、模型隔离和隐私分级校验完成")

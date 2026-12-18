from datetime import datetime
from unittest.mock import patch
from . import review, ai


def check_review(client, connect):
    sample = [{"id":"a","body":"项目尚未完成"}]
    proposal = "- [ ] 跟踪进度｜未明确｜未明确｜项目尚未完成 [1]"
    assert len(list(review.proposals(proposal,sample)))==1
    assert not list(review.proposals(proposal.replace("尚未","已经"),sample))
    assert not list(review.proposals(proposal.replace("[1]","[2]"),sample))
    base = "/api/reviews"
    def post(path, **body):
        return client.post(base+path,json=body)
    def runs():
        return client.get(base).json()["runs"]
    mid = client.post("/api/ai/models",json=dict(provider=ai.LAN_PROVIDER,model="Qwen3.8-27B",
        currency="CNY",enabled=True)).json()["id"]
    with connect() as db:
        db.execute("UPDATE ai_gateway SET active=%s",(mid,))
    docs = client.get("/api/library").json()["entries"]
    public = next(n for n in docs if n.get("privacy",1)<2)
    def grant(value):
        return client.post("/api/ai/permission",json=dict(id=public["id"],at=public["at"],allow=value,model_id=mid))
    assert grant(True).is_success
    spec = dict(name="测试周报",model=mid,period="monthly",clock="09:05",day=31,
                prompt="提取变化",scope="allowed",automatic=True)
    now=datetime(2028,2,1,tzinfo=review.ZONE)
    assert review.next_time(review.Task(**spec),now).day==29
    assert review.next_time(review.Task(**dict(spec,period="weekly",day=2)),now).isoweekday()==2
    assert review.next_time(review.Task(**dict(spec,period="daily")),now).hour==9
    assert post("/save",task=spec).status_code==403
    ident=post("/save",task=spec,consent=True).json()["id"]
    def preview():
        return client.get(base+"/"+ident+"/preview").json()
    plan=preview()
    assert plan["count"]==1 and public["body"] in plan["messages"][1]["content"]
    assert grant(False).is_success
    assert post("/"+ident+"/run",signature=plan["signature"]).status_code==409
    assert grant(True).is_success
    def due():
        with connect() as db:
            db.execute("UPDATE review_tasks SET due=now()-interval '5 days' WHERE id=%s",(ident,))
    def fake(m,messages,kind):
        assert kind.startswith("review:")
        yield ai.packet(text="测试结果 [1]")
        yield ai.packet(done=True)
    with patch("backend.ai.generate",fake):
        due()
        review.tick()
        review.tick()
        assert len(runs())==1 and runs()[0]["state"]=="pending"
        rid=runs()[0]["id"]
        assert preview()["count"]==0
        due()
        review.tick()
        assert runs()[0]["state"]=="skipped"
        path="/runs/"+rid+"/decide"
        decision=dict(action="archive",title="确认归档",body="核对后的正文 [1]",level=4)
        assert post(path,**decision).status_code==403
        assert post(path,**dict(decision,body="错误 [2]"),confirmed=True).status_code==422
        note=post(path,**decision,confirmed=True).json()["id"]
        assert post(path,**decision,confirmed=True).status_code==409
        library=client.get("/api/library").json()
        archived=next(n for n in library["entries"] if n["id"]==note)
        assert archived["level"]==4 and "#note-"+public["id"] in archived["body"]
        assert client.get("/api/ai").json()["grants"][note]==mid
        snapshot = client.get(base+"/runs/"+rid).json()
        assert snapshot["started"] and snapshot["archived"]==note
        newer=dict(public,at=public["at"]+1,body="修改后的正文")
        assert client.post("/api/library",json=dict(action="save",revision=library["revision"],entries=[newer])).is_success
        assert preview()["count"]==1
        public.update(newer)
        assert client.get(base+"/runs/"+rid).json()["sources"][0]["body"] != newer["body"]
        assert grant(True).is_success
        assert preview()["count"]==1
        with patch("backend.ai.generate",return_value=[ai.packet(error="测试失败")]):
            due()
            review.tick()
        assert runs()[0]["state"]=="failed" and preview()["count"]==1
        key=post("/"+ident+"/run",signature=preview()["signature"]).json()["id"]
        assert post("/runs/"+key+"/decide",action="reject").is_success
        assert runs()[0]["state"]=="rejected"
    print("复盘调度、授权、增量、失败重试和审核归档校验完成")

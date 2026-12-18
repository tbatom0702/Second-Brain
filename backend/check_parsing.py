import io
from uuid import uuid4
from unittest.mock import patch

from . import parsing
from .extract import parse


def check_parsing(client,connect):
    from docx import Document
    from pptx import Presentation
    from openpyxl import Workbook
    from PIL import Image, ImageDraw, ImageFont

    doc=Document()
    doc.add_heading("项目决议",1)
    doc.add_paragraph("落实计划")
    doc.add_table(1,1).cell(0,0).text="负责人"
    raw=io.BytesIO()
    doc.save(raw)
    text=parse(raw.getvalue(),"docx")
    assert "项目决议" in text and "负责人" in text and "落实计划" in text
    book=Workbook()
    book.active.append(["项目","进展"])
    book.active.append(["归档","已完成"])
    raw=io.BytesIO()
    book.save(raw)
    assert "已完成" in parse(raw.getvalue(),"xlsx")
    slides=Presentation()
    slides.slides.add_slide(slides.slide_layouts[0]).shapes.title.text="季度回顾"
    raw=io.BytesIO()
    slides.save(raw)
    assert "季度回顾" in parse(raw.getvalue(),"pptx")
    img=Image.new("RGB",(900,220),"white")
    ImageDraw.Draw(img).text((30,60),"会议复盘 测试 12345",font=ImageFont.truetype("msyh.ttc",55),fill="black")
    raw=io.BytesIO()
    img.save(raw,"PDF")
    assert "12345" in parse(raw.getvalue(),"pdf")
    raw=io.BytesIO()
    img.save(raw,"PNG")
    assert "会议复盘" in parse(raw.getvalue(),"image")
    base="/api/parsing"
    def upload(content,name,mime,body=""):
        key=client.post("/api/files",files={"file":(name,content)}).json()["digest"]
        item=dict(title=name,id=str(uuid4()),at=123,body=body,folder="",file=dict(digest=key,name=name,type=mime))
        revision=client.get("/api/library").json()["revision"]
        assert client.post("/api/library",json=dict(action="save",revision=revision,entries=[item])).is_success
        return item
    n=upload("解析验收".encode(),"check.txt","text/plain")
    manual=upload(b"file body","manual.txt","text/plain","保留手动正文")
    image=upload(raw.getvalue(),"check.png","image/png")
    with connect() as db:
        db.execute("UPDATE extractions SET state='failed' WHERE note_id<>ALL(%s::uuid[])",([n["id"],manual["id"],image["id"]],))
    for _ in range(3):
        assert parsing.process()
    rows={x["id"]:x for x in client.get("/api/library").json()["entries"]}
    assert rows[n["id"]]["body"]=="解析验收"
    assert rows[manual["id"]]["body"]=="保留手动正文"
    assert client.get(base+"/"+manual["id"]).json()["text"]=="file body"
    assert "会议复盘" in rows[image["id"]]["body"]
    path=base+"/"+manual["id"]+"/actions"
    initial=client.get(path).json()
    assert initial["items"]==[]
    initial["items"]=[dict(title="核对方案",owner="项目组",due="2020-01-01",done=False,quote="file body")]
    assert client.post(path,json=initial).is_success
    assert any(r["id"]==manual["id"] for r in client.get("/api/reviews").json()["reminders"])
    assert client.post(path,json=initial).status_code==409
    saved=client.get(path).json()
    assert saved["items"]==initial["items"]
    saved["items"][0]["done"]=True
    assert client.post(path,json=saved).is_success
    assert client.get(path).json()["items"][0]["done"]
    assert not any(r["id"]==manual["id"] for r in client.get("/api/reviews").json()["reminders"])
    assert client.get(base+"/"+image["id"]+"/actions").json()["items"]==[]
    assert client.post(path,json={**saved,"revision":2,"digest":image["file"]["digest"]}).status_code==409
    assert client.post(base+"/"+image["id"]+"/describe",json=dict(digest=image["file"]["digest"],confirmed=True)).status_code==403
    assert client.post(base+"/queue",json={"ids":[n["id"]]}).json()["count"]==1
    assert client.post(base+"/queue",json={"ids":[n["id"]]}).json()["count"]==0
    assert parsing.process()
    assert any(i["id"]==n["id"] and i["state"]=="done" for i in client.get(base).json())
    print("Office、扫描 PDF、中文 OCR、补解析、已有正文保护及图片授权校验完成")

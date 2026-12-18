"""独立进程解析不可信附件，只从标准输入读取文件，不打开外部链接。"""
import io
import json
import re
import struct
import sys
import zipfile
from pathlib import Path

MAX_TEXT=300000


def clean(value):
    text=re.sub(r"[\x00-\x08\x0b-\x1f]", "", str(value if value is not None else "")).strip()
    # 避免外部文档中的标记成为可点击链接、图片或 HTML。
    return re.sub(r"([\\\[\]<>*~\x60])",r"\\\1",text)


def table(rows):
    lines=[]
    for row in rows:
        cells=[clean(c).replace("\n"," ").replace("|",r"\|") for c in row]
        if not any(cells):
            continue
        if len(cells)>256 or len(lines)>=5000:
            raise ValueError("表格过大，请拆分工作表")
        lines.append(cells)
    if not lines:
        return ""
    width=max(map(len,lines))
    lines.insert(1,["---"]*width)
    return "\n".join("| "+" | ".join(r+[""]*(width-len(r)))+" |" for r in lines)


def office(data,kind):
    from defusedxml import ElementTree
    with zipfile.ZipFile(io.BytesIO(data)) as z:
        files=z.infolist()
        if len(files)>5000 or sum(f.file_size for f in files)>128*1024**2:
            raise ValueError("文档展开后过大，请拆分")
        for f in files:
            if f.filename.endswith((".xml",".rels")):
                ElementTree.fromstring(z.read(f),forbid_dtd=True)
    src=io.BytesIO(data)
    if kind=="docx":
        from docx import Document
        from docx.table import Table
        for block in Document(src).iter_inner_content():
            if isinstance(block,Table):
                yield table([[c.text for c in row.cells] for row in block.rows])
            else:
                style=block.style.name if block.style else ""
                yield ("## " if style.startswith(("Heading","Title")) else "")+clean(block.text)
    elif kind=="xlsx":
        import openpyxl
        book=openpyxl.load_workbook(src,read_only=True,data_only=False,keep_links=False)
        for sheet in book:
            if sheet.sheet_state!="visible":
                continue
            if (sheet.max_row or 0)>5000 or (sheet.max_column or 0)>256:
                raise ValueError("工作表超过 5000 行或 256 列，请拆分")
            body=table(sheet.values)
            if body:
                yield "## "+clean(sheet.title)+"\n\n"+body
    else:
        from pptx import Presentation
        def shapes(items):
            for shape in items:
                if hasattr(shape,"shapes"):
                    yield from shapes(shape.shapes)
                elif shape.has_table:
                    yield table([[c.text for c in r.cells] for r in shape.table.rows])
                elif shape.has_text_frame:
                    yield clean(shape.text)
        for i,slide in enumerate(Presentation(src).slides,1):
            parts=[s for s in shapes(slide.shapes) if s]
            if parts:
                yield f"## 第 {i} 页\n\n"+"\n\n".join(parts)


def old_ppt(data):
    import olefile
    with olefile.OleFileIO(io.BytesIO(data)) as doc:
        buf=doc.openstream("PowerPoint Document").read()
    def records(start,end,depth=0):
        while start+8<=end:
            ver,kind,length=struct.unpack_from("<HHI",buf,start)
            start+=8
            if start+length>end or depth>24:
                break
            if ver&15==15:
                yield from records(start,start+length,depth+1)
            elif kind in (4000,4008):
                yield clean(buf[start:start+length].decode("utf-16le" if kind==4000 else "latin1","replace"))
            start+=length
    return list(dict.fromkeys(records(0,len(buf))))


engine=None
def ocr(image):
    global engine
    from PIL import ImageOps
    import numpy as np
    if image.width*image.height>32000000:
        raise ValueError("图片分辨率过高")
    if engine is None:
        from rapidocr_onnxruntime import RapidOCR
        engine=RapidOCR(intra_op_num_threads=3,inter_op_num_threads=1)
    image=ImageOps.exif_transpose(image).convert("RGB")
    image.thumbnail((2400,2400))
    rows,_=engine(np.asarray(image)[:,:,::-1].copy())
    return "\n".join(clean(row[1]) for row in rows or [] if row[1].strip())


def pdf(data):
    import pdfplumber
    import pypdfium2
    doc=pypdfium2.PdfDocument(data)
    with pdfplumber.open(io.BytesIO(data)) as book:
        if len(book.pages)>100:
            raise ValueError("PDF 超过 100 页，请拆分")
        for i,page in enumerate(book.pages):
            tables=page.find_tables()
            def outside(obj):
                return not any(t.bbox[0]<=obj["x0"]<t.bbox[2] and t.bbox[1]<=obj["top"]<t.bbox[3] for t in tables)
            text=clean(page.filter(outside).extract_text() if tables else page.extract_text())
            parts=[text]+[table(t.extract()) for t in tables]
            if not any(parts) or (page.images and len(text)<20 and not tables):
                p=doc[i]
                image=p.render(scale=min(2.5,2200/max(p.get_size()))).to_pil()
                parts=[ocr(image) or text]
            if any(parts):
                yield f"## 第 {i+1} 页\n\n"+"\n\n".join(filter(None,parts))
            page.close()


def parse(data,kind):
    if kind in ("docx","xlsx","pptx"):
        parts=office(data,kind)
    elif kind=="xls":
        import xlrd
        book=xlrd.open_workbook(file_contents=data)
        parts=[]
        for sheet in book.sheets():
            if not sheet.visibility and sheet.nrows:
                body=table(sheet.row_values(i) for i in range(sheet.nrows))
                if body:
                    parts.append("## "+clean(sheet.name)+"\n\n"+body)
    elif kind=="ppt":
        parts=old_ppt(data)
    elif kind=="pdf":
        parts=pdf(data)
    elif kind=="image":
        from PIL import Image
        with Image.open(io.BytesIO(data)) as img:
            parts=[ocr(img)]
    elif kind=="doc":
        import subprocess
        raw=subprocess.run(["node","--max-old-space-size=320",str(Path(__file__).with_name("word.cjs"))],
            input=data,capture_output=True,check=True,timeout=35,creationflags=subprocess.CREATE_NO_WINDOW).stdout
        parts=[clean(line) for line in raw.decode().splitlines()]
    else:
        try:
            text=data.decode("utf-8-sig")
        except UnicodeDecodeError:
            text=data.decode("gb18030")
        parts=[text.replace("\x00","").strip()]
    output="\n\n".join(x for x in parts if x.strip()).strip()
    if not output and kind!="image":
        raise ValueError("未识别出可用文字，请检查原件")
    if len(output)>MAX_TEXT:
        raise ValueError("提取内容超过 30 万字符，请拆分")
    return output


if __name__=="__main__":
    try:
        result=dict(text=parse(sys.stdin.buffer.read(),sys.argv[1]))
        if not result["text"]:
            result["empty"]=True
    except Exception as exc:
        error=str(exc) if type(exc)==ValueError and str(exc).startswith(("文档展开","工作表超过","图片分辨率","表格过大","PDF 超过","未识别出","提取内容")) else "解析失败，请检查文件格式、加密状态或原件完整性"
        result=dict(error=error)
    print(json.dumps(result,ensure_ascii=True))

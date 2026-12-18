import hashlib
from uuid import UUID
from typing import Literal

from fastapi import FastAPI, HTTPException, Request, UploadFile
from fastapi.responses import JSONResponse, Response
from fastapi.staticfiles import StaticFiles
from psycopg.types.json import Jsonb
from pydantic import BaseModel, Field

from .db import ROOT, connect
from .catalog import ROUTES, ordered
from .parsing import enqueue, router as parsing_router

app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
HOST = "127.0.0.1:4173"


@app.middleware("http")
async def local_only(request: Request, call_next):
    headers = request.headers
    if headers.get("host") != HOST or headers.get("sec-fetch-site") in ("cross-site", "same-site"):
        return Response(status_code=403)
    if request.method not in ("GET", "HEAD"):
        if headers.get("origin") != "http://" + HOST or headers.get("x-brain") != "1":
            return Response(status_code=403)
    response = await call_next(request)
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "SAMEORIGIN"
    response.headers["Cache-Control"] = "no-store"
    return response


from fastapi.exceptions import RequestValidationError

@app.exception_handler(RequestValidationError)
async def invalid(request, exc):
    return JSONResponse({"detail": "数据格式不正确"}, status_code=422)


class Attachment(BaseModel):
    digest: str = Field(pattern="^[0-9a-f]{64}$")
    name: str
    type: str


class Note(BaseModel):
    id: UUID
    title: str = Field(min_length=1)
    body: str
    at: int
    folder: str
    tags: list[str] = Field(default_factory=list, max_length=40)
    source: str = Field(default="", max_length=160)
    level: int = Field(default=0,ge=0,le=5)
    privacy: int = Field(default=1,ge=0,le=3)
    pinned: bool = False
    created: int | None = None
    star: bool = False
    trash: bool = False
    file: Attachment | None = None

    def values(self):
        return (self.id, Jsonb(self.model_dump(mode="json", exclude_none=True)),
                self.file.digest if self.file else None)


class Change(BaseModel):
    revision: int
    action: Literal["import", "folder", "save", "toggle"]
    entries: list[Note] = []
    history: list[Note] = []
    confirm_core: bool = False
    folders: list[str] = []


@app.post("/api/files")
def upload(file: UploadFile):
    raw = file.file.read(52428801)
    if len(raw) > 52428800:
        raise HTTPException(413)
    digest = hashlib.sha256(raw).hexdigest()
    with connect() as db:
        db.execute("INSERT INTO attachments VALUES (%s,%s) ON CONFLICT DO NOTHING", (digest, raw))
    return {"digest": digest}


@app.get("/api/files/{digest}")
def download(digest: str):
    with connect() as db:
        result = db.execute("SELECT content FROM attachments WHERE digest=%s", (digest,)).fetchone()
    if not result:
        raise HTTPException(404)
    return Response(result[0], media_type="application/octet-stream",
                    headers={"Content-Disposition": "attachment"})


@app.get("/api/images/{digest}")
def inline_image(digest: str):
    # 只在同源页面内展示经过文件头检查的位图，不直接展示 HTML 或 SVG。
    with connect() as db:
        row = db.execute("SELECT content FROM attachments WHERE digest=%s", (digest,)).fetchone()
    if not row:
        raise HTTPException(404)
    raw = row[0]
    if raw.startswith(b"\x89PNG\r\n\x1a\n"):
        mime = "image/png"
    elif raw.startswith(b"\xff\xd8\xff"):
        mime = "image/jpeg"
    elif raw.startswith(b"RIFF") and raw[8:12] == b"WEBP":
        mime = "image/webp"
    else:
        raise HTTPException(415)
    return Response(raw, media_type=mime, headers={"Content-Security-Policy": "default-src 'none'; sandbox"})


@app.get("/api/library/revision")
def revision():
    with connect() as db:
        return db.execute("SELECT coalesce(max(revision),0) FROM library").fetchone()[0]


@app.get("/api/library")
def library():
    with connect() as db:
        db.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY")
        row = db.execute("SELECT revision,folders,routes FROM library").fetchone()
        if not row:
            return None
        return dict(revision=row[0], folders=row[1],routes=row[2] or {},
                    entries=[x[0] for x in db.execute("SELECT data FROM notes ORDER BY (data->>'at')::bigint DESC,id")],
                    history=[x[0] for x in db.execute("SELECT data FROM versions ORDER BY seq DESC")])


@app.post("/api/library")
def change(payload: Change):
    with connect() as db:
        db.execute("INSERT INTO library VALUES (1,0,'{}') ON CONFLICT DO NOTHING")
        revision, folders = db.execute("SELECT revision,folders FROM library FOR UPDATE").fetchone()
        if revision != payload.revision:
            raise HTTPException(409)
        importing = payload.action == "import"
        if importing or payload.action == "folder":
            for folder in payload.folders:
                if not importing and ("/" in folder or len(folder)>48):
                    raise HTTPException(422)
                if not folder.strip() or (not importing and folder in folders):
                    raise HTTPException(422)
                if folder not in folders:
                    folders.append(folder)
        if not importing and (payload.history or len(payload.entries) != int(payload.action != "folder")):
            raise HTTPException(422)
        for note in payload.entries:
            note.tags=list(dict.fromkeys(t.strip() for t in note.tags if t.strip()))
            if any(len(t)>40 for t in note.tags):
                raise HTTPException(422,"标签过长")
            if note.folder and note.folder not in folders:
                raise HTTPException(422)
            old = db.execute("SELECT data FROM notes WHERE id=%s", (note.id,)).fetchone()
            if old and payload.action=="save":
                for field in ("tags","source","level","privacy","pinned"):
                    if field not in note.model_fields_set and field in old[0]:
                        setattr(note,field,old[0][field])
            if importing and old:
                raise HTTPException(409)
            note.created=(old[0].get("created") or old[0]["at"]) if old else note.at
            if note.level>=4 and payload.action!="toggle" and not payload.confirm_core:
                raise HTTPException(403,"核心知识须本人确认")
            if note.trash:
                db.execute("DELETE FROM ai_allowed WHERE note_id=%s",(note.id,))
            if payload.action == "toggle":
                if not old:
                    raise HTTPException(404)
                note = Note.model_validate(old[0]).model_copy(update={"star":note.star,"trash":note.trash,"pinned":note.pinned})
            elif old:
                db.execute("DELETE FROM ai_allowed WHERE note_id=%s",(note.id,))
                db.execute("INSERT INTO versions(note_id,data,attachment) SELECT id,data,attachment FROM notes WHERE id=%s", (note.id,))
            db.execute("""INSERT INTO notes VALUES (%s,%s,%s)
                ON CONFLICT(id) DO UPDATE SET data=excluded.data,attachment=excluded.attachment""", note.values())
            if note.file and (not old or (old[0].get("file") or {}).get("digest") != note.file.digest):
                enqueue(db,note.model_dump(mode="json"))
        if importing:
            ids = {n.id for n in payload.entries}
            for version in reversed(payload.history):
                if version.id not in ids:
                    raise HTTPException(422)
                db.execute("INSERT INTO versions(note_id,data,attachment) VALUES (%s,%s,%s)", version.values())
        db.execute("UPDATE library SET revision=revision+1,folders=%s", (folders,))
    return {"revision":revision+1}


class Organize(BaseModel):
    revision:int
    action:Literal["create","move","remove","batch","routes","up","down"]
    routes:dict[str,str]=Field(default_factory=dict)
    path:str=""
    parent:str=""
    name:str=Field(default="",max_length=48)
    ids:list[UUID]=[]
    tags:list[str]=[]
    relocate:bool=False


@app.post("/api/organize")
def organize(p:Organize):
    with connect() as db:
        rev,folders,routes=db.execute("SELECT revision,folders,routes FROM library FOR UPDATE").fetchone()
        if rev!=p.revision:
            raise HTTPException(409,"其他页面已修改资料，请刷新")
        if p.parent and p.parent not in folders:
            raise HTTPException(422,"目标目录不存在")
        path=p.path
        edits={}
        if p.action=="routes":
            if set(p.routes)!=set(ROUTES) or any(f and f not in folders for f in p.routes.values()):
                raise HTTPException(422,"来源或目标目录无效")
            routes=p.routes
        elif p.action in ("up","down"):
            siblings=[f for f in folders if f.rpartition("/")[0]==path.rpartition("/")[0]]
            if path not in siblings:
                raise HTTPException(422,"目录不存在")
            pos=siblings.index(path)+(-1 if p.action=="up" else 1)
            if not 0<=pos<len(siblings):
                raise HTTPException(422,"已经到达边界")
            i,j=folders.index(path),folders.index(siblings[pos])
            folders[i],folders[j]=folders[j],folders[i]
        elif p.action=="batch":
            if not p.ids or not (p.relocate or p.tags):
                raise HTTPException(422,"请选择笔记和操作")
        elif p.action=="remove":
            if path not in folders or any(f.startswith(path+"/") for f in folders):
                raise HTTPException(422,"请先移走子目录")
            folders.remove(path)
            edits[path]=""
        else:
            name=p.name.strip()
            dest=(p.parent+"/" if p.parent else "")+name
            if not name or "/" in name or dest in folders or dest in ("全部知识","我的收藏","收件箱","回收站"):
                raise HTTPException(422,"名称为空、重复或包含斜杠")
            if p.action=="create":
                folders.append(dest)
            else:
                if path not in folders or p.parent==path or p.parent.startswith(path+"/"):
                    raise HTTPException(422,"不能将目录移到自身及下级")
                edits={f:dest+f[len(path):] for f in folders if f==path or f.startswith(path+"/")}
                folders=[edits.get(f,f) for f in folders]
        for src,dst in edits.items():
            if dst:
                db.execute("UPDATE ai_folder_policy SET folder=%s WHERE folder=%s",(dst,src))
            else:
                db.execute("DELETE FROM ai_folder_policy WHERE folder=%s",(src,))
        # 只处理受影响的记录，回收站中的文档也跟随目录迁移
        if p.action=="batch":
            rows=db.execute("SELECT data FROM notes WHERE id=ANY(%s::uuid[])",(p.ids,)).fetchall()
            if len(rows)!=len(set(p.ids)):
                raise HTTPException(409)
        else:
            rows=db.execute("SELECT data FROM notes WHERE data->>'folder'=ANY(%s::text[])",(list(edits),)).fetchall()
        for (data,) in rows:
            if p.action=="batch":
                if data.get("trash"):
                    raise HTTPException(422)
                if p.relocate:
                    data["folder"]=p.parent
                data["tags"]=list(dict.fromkeys(data.get("tags",[])+[s.strip() for s in p.tags if s.strip()]))
                if len(data["tags"])>40 or any(len(t)>40 for t in data["tags"]):
                    raise HTTPException(422,"每条最多 40 个标签，每个不超过 40 字")
            else:
                data["folder"]=edits[data["folder"]]
            db.execute("INSERT INTO versions(note_id,data,attachment) SELECT id,data,attachment FROM notes WHERE id=%s",(data["id"],))
            db.execute("UPDATE notes SET data=%s WHERE id=%s",(Jsonb(data),data["id"]))
            db.execute("DELETE FROM ai_allowed WHERE note_id=%s",(data["id"],))
        if routes is not None:
            routes={k:edits.get(v,v) for k,v in routes.items()}
        db.execute("UPDATE library SET revision=revision+1,folders=%s,routes=%s",
                   (ordered(folders),Jsonb(routes) if routes is not None else None))
    return library()


from .ai import router
app.include_router(router)
from .routing import router as routing_router
app.include_router(routing_router)
from .review import router as review_router
app.include_router(review_router)
from .voice import router as voice_router
app.include_router(voice_router)
app.include_router(parsing_router)
from .sorting import router as sorting_router
app.include_router(sorting_router)
from .discovery import router as discovery_router
app.include_router(discovery_router)
app.mount("/", StaticFiles(directory=ROOT / "dist", html=True))

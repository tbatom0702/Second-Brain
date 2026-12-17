import hashlib
from uuid import UUID
from typing import Literal

from fastapi import FastAPI, HTTPException, Request, UploadFile
from fastapi.responses import JSONResponse, Response
from fastapi.staticfiles import StaticFiles
from psycopg.types.json import Jsonb
from pydantic import BaseModel, Field

from .db import ROOT, connect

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


@app.get("/api/library")
def library():
    with connect() as db:
        db.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY")
        row = db.execute("SELECT revision,folders FROM library").fetchone()
        if not row:
            return None
        return dict(revision=row[0], folders=row[1],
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
                if not folder.strip() or (not importing and folder in folders):
                    raise HTTPException(422)
                if folder not in folders:
                    folders.append(folder)
        if not importing and (payload.history or len(payload.entries) != int(payload.action != "folder")):
            raise HTTPException(422)
        for note in payload.entries:
            if note.folder and note.folder not in folders:
                raise HTTPException(422)
            old = db.execute("SELECT data FROM notes WHERE id=%s", (note.id,)).fetchone()
            if importing and old:
                raise HTTPException(409)
            if note.trash:
                db.execute("DELETE FROM ai_allowed WHERE note_id=%s",(note.id,))
            if payload.action == "toggle":
                if not old:
                    raise HTTPException(404)
                note = Note.model_validate(old[0]).model_copy(update={"star":note.star,"trash":note.trash})
            elif old:
                db.execute("DELETE FROM ai_allowed WHERE note_id=%s",(note.id,))
                db.execute("INSERT INTO versions(note_id,data,attachment) SELECT id,data,attachment FROM notes WHERE id=%s", (note.id,))
            db.execute("""INSERT INTO notes VALUES (%s,%s,%s)
                ON CONFLICT(id) DO UPDATE SET data=excluded.data,attachment=excluded.attachment""", note.values())
        if importing:
            ids = {n.id for n in payload.entries}
            for version in reversed(payload.history):
                if version.id not in ids:
                    raise HTTPException(422)
                db.execute("INSERT INTO versions(note_id,data,attachment) VALUES (%s,%s,%s)", version.values())
        db.execute("UPDATE library SET revision=revision+1,folders=%s", (folders,))
    return {"revision":revision+1}


from .ai import router
app.include_router(router)
app.mount("/", StaticFiles(directory=ROOT / "dist", html=True))

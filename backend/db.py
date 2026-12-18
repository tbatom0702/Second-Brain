import json
import os
import secrets
import subprocess
from pathlib import Path

import psycopg
from psycopg import sql

ROOT = Path(__file__).resolve().parents[1]
STORE = ROOT / "storage"
BIN = Path(os.getenv("BRAIN_PG_BIN", r"D:\Program Files\PostgreSQL\17\bin"))
DATA = STORE / "pg17"
KEYS = STORE / "credentials.json"
PORT = 55432


def config(admin=False, name="brain"):
    user = "brain_admin" if admin else "brain_web"
    return dict(host="127.0.0.1", port=PORT, dbname=name, user=user,
                password=json.loads(KEYS.read_text())[user], connect_timeout=4)


def connect():
    return psycopg.connect(**config())


def tool(name, *args, **kwargs):
    return subprocess.run([BIN / (name + ".exe"), *args], check=True, **kwargs)


def bootstrap():
    STORE.mkdir(exist_ok=True)
    if not KEYS.exists():
        if DATA.exists():
            raise RuntimeError("已有数据目录但缺少凭据，停止初始化")
        keys = {k: secrets.token_hex(32) for k in ("brain_admin", "brain_web")}
        with KEYS.open("x") as f:
            json.dump(keys, f)
    if not (DATA / "PG_VERSION").exists():
        pw = STORE / "init.pass"
        pw.write_text(config(True)["password"] + "\n")
        try:
            tool("initdb", "-D", DATA, "-U", "brain_admin", "-A", "scram-sha-256",
                 "--pwfile", pw, "--locale=C", "-E", "UTF8")
        finally:
            pw.unlink(missing_ok=True)
    status = subprocess.run([BIN / "pg_ctl.exe", "status", "-D", DATA], stdout=subprocess.DEVNULL)
    if status.returncode:
        tool("pg_ctl", "start", "-D", DATA, "-l", STORE / "postgres.log",
             "-o", f"-h 127.0.0.1 -p {PORT}", "-w")
    with psycopg.connect(**config(True, "postgres"), autocommit=True) as conn:
        if not conn.execute("SELECT 1 FROM pg_roles WHERE rolname='brain_web'").fetchone():
            conn.execute(sql.SQL("CREATE ROLE brain_web LOGIN PASSWORD {}").format(
                sql.Literal(config()["password"])))
        if not conn.execute("SELECT 1 FROM pg_database WHERE datname='brain'").fetchone():
            conn.execute("CREATE DATABASE brain")
    with psycopg.connect(**config(True)) as conn:
        conn.execute((ROOT / "backend/schema.sql").read_text(encoding="utf8"))
        from .catalog import migrate
        migrate(conn)


if __name__ == "__main__":
    bootstrap()

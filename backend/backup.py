import os
import secrets
from datetime import datetime
from contextlib import contextmanager
import psycopg
from psycopg import sql
from .db import config, tool, STORE


@contextmanager
def temporary_db():
    name = "check_" + secrets.token_hex(10)
    with psycopg.connect(**config(True, "postgres"), autocommit=True) as db:
        db.execute(sql.SQL("CREATE DATABASE {}").format(sql.Identifier(name)))
        try:
            yield name
        finally:
            db.execute(sql.SQL("DROP DATABASE {}").format(sql.Identifier(name)))


def pg(name, database, *args):
    settings = config(True, database)
    tool(name, "-h", settings["host"], "-p", str(settings["port"]), "-U",
         settings["user"], "-d", database, *args,
         env={**os.environ, "PGPASSWORD": settings["password"]})


def fingerprint(database):
    with psycopg.connect(**config(True, database)) as db:
        return [db.execute("SELECT count(*),md5(coalesce(string_agg(md5(row_to_json(t)::text),'' ORDER BY md5(row_to_json(t)::text)),'')) FROM " + table + " t").fetchone()
                for table in ("library", "notes", "versions", "ai_models", "ai_allowed", "ai_usage",
                              "review_tasks", "review_runs", "voice_config","voice_items","extractions","reading_actions","ai_denied","ai_folder_policy",
                              "sorting","sorting_config","ai_gateway","ai_routes","ai_zone_policy","(SELECT digest,sha256(content) FROM attachments)")]


def backup(database="brain"):
    folder = STORE / "backups"
    folder.mkdir(exist_ok=True)
    path = folder / (database + datetime.now().strftime("-%Y%m%d-%H%M%S-%f.dump"))
    pg("pg_dump", database, "-Fc", "-f", path)
    with temporary_db() as verify:
        pg("pg_restore", verify, "--exit-on-error", path)
        if fingerprint(database) != fingerprint(verify):
            raise RuntimeError("恢复校验不一致，请暂停写入后重新备份")
    return path


if __name__ == "__main__":
    print(backup())

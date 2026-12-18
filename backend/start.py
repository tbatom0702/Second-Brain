import uvicorn
from threading import Event, Thread
from .db import bootstrap

if __name__ == "__main__":
    bootstrap()
    from .review import scheduler
    from .voice import listen, transcriber
    from .parsing import worker as parser
    from .sorting import worker as sorter
    stop = Event()
    workers = [Thread(target=job, args=(stop,), daemon=True) for job in (scheduler,listen,transcriber,parser,sorter)]
    for worker in workers:
        worker.start()
    try:
        uvicorn.run("backend.app:app", host="127.0.0.1", port=4173, access_log=False)
    finally:
        stop.set()
        for worker in workers:
            worker.join(timeout=1)

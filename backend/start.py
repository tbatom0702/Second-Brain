import uvicorn
from threading import Event, Thread
from .db import bootstrap

if __name__ == "__main__":
    bootstrap()
    from .review import scheduler
    stop = Event()
    worker = Thread(target=scheduler, args=(stop,), daemon=True)
    worker.start()
    try:
        uvicorn.run("backend.app:app", host="127.0.0.1", port=4173, access_log=False)
    finally:
        stop.set()
        worker.join(timeout=3)

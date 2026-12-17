import uvicorn
from .db import bootstrap

if __name__ == "__main__":
    bootstrap()
    uvicorn.run("backend.app:app", host="127.0.0.1", port=4173, access_log=False)

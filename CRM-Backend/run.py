import sys
import os
import types
import asyncio

# Ensure repo directory is in sys.path
current_dir = os.path.dirname(os.path.abspath(__file__))
if current_dir not in sys.path:
    sys.path.insert(0, current_dir)

# Self-alias 'backend' module when repo is named CRM-Backend
if "backend" not in sys.modules:
    backend_mod = types.ModuleType("backend")
    backend_mod.__path__ = [current_dir]
    sys.modules["backend"] = backend_mod

# Fix psycopg3 ProactorEventLoop issue on Windows Python 3.12+
if sys.platform == "win32":
    asyncio.set_event_loop_policy(asyncio.WindowsSelectorEventLoopPolicy())
    try:
        import uvicorn.loops.asyncio
        uvicorn.loops.asyncio.asyncio_loop_factory = lambda use_subprocess=False: asyncio.SelectorEventLoop
    except Exception:
        pass

if __name__ == "__main__":
    from backend.app.core.config import settings
    import uvicorn
    print(f"[RUNNER] Starting Dakini CRM Backend on port {settings.PORT}...", flush=True)
    uvicorn.run("backend.app.main:app", host=settings.HOST, port=settings.PORT, reload=True)

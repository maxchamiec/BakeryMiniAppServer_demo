import asyncio
from aiohttp import web
from bot.api_server import create_app
import os

# Create aiohttp application
app = create_app()

# When running under a plain Python process (python -m bot.asgi),
# spin up the server for local debugging.
if __name__ == "__main__":
    web.run_app(app, host="0.0.0.0", port=int(os.environ.get("API_PORT", "8080")))

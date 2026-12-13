import json
import os
from pathlib import Path
from urllib.parse import urlsplit


base_url = os.environ.get("GCS_BASE_URL", "").strip().rstrip("/")
game_key = os.environ.get("GCS_GAME_KEY", "").strip()
url = urlsplit(base_url)
if url.scheme not in ("http", "https") or not url.hostname or not game_key:
    raise SystemExit("GCS_BASE_URL과 GCS_GAME_KEY를 설정하세요.")

config = Path(__file__).resolve().parents[1] / "game-server-config.json"
config.write_text(json.dumps({"baseUrl": base_url, "gameKey": game_key}) + "\n")

"""
F1 CANLI — Lightweight Local Server + Secure F1 Audio Proxy, Transcript Cache & EN->TR Translator
Zero external dependencies (Python standard library only).

Usage:
    python server.py
    -> Opens dashboard at http://127.0.0.1:8082
"""

import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

PORT = int(os.environ.get("PORT", "8082"))
HOST = "127.0.0.1"
BASE_DIR = os.path.dirname(os.path.abspath(__file__))
CACHE_FILE = os.path.join(BASE_DIR, "transcripts-cache.json")
ALLOWED_AUDIO_PREFIX = "https://livetiming.formula1.com/static/"


def load_transcript_cache():
    if not os.path.exists(CACHE_FILE):
        return {}
    try:
        with open(CACHE_FILE, "r", encoding="utf-8") as f:
            data = json.load(f)
            return data if isinstance(data, dict) else {}
    except Exception:
        return {}


def save_transcript_cache(data):
    try:
        with open(CACHE_FILE, "w", encoding="utf-8") as f:
            json.dump(data, f, ensure_ascii=False, indent=2)
    except Exception as exc:
        print(f"[server.py] Transcript cache write error: {exc}", file=sys.stderr)


def translate_en_to_tr(text):
    clean = str(text or "").strip()
    if not clean or len(clean) < 2:
        return ""
    try:
        q = urllib.parse.quote(clean[:500])
        url = f"https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl=tr&dt=t&q={q}"
        req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
        with urllib.request.urlopen(req, timeout=7) as resp:
            data = json.loads(resp.read().decode("utf-8"))
            if isinstance(data, list) and data and isinstance(data[0], list):
                return "".join(seg[0] for seg in data[0] if seg and seg[0]).strip()
    except Exception:
        pass
    return ""


class PitWallRequestHandler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=BASE_DIR, **kwargs)

    extensions_map = {
        **SimpleHTTPRequestHandler.extensions_map,
        ".js": "application/javascript; charset=utf-8",
        ".mjs": "application/javascript; charset=utf-8",
        ".css": "text/css; charset=utf-8",
        ".svg": "image/svg+xml",
        ".webp": "image/webp",
        ".json": "application/json; charset=utf-8",
    }

    def end_headers(self):
        self.send_header("Cache-Control", "no-cache")
        super().end_headers()

    def do_GET(self):
        parsed = urllib.parse.urlsplit(self.path)

        if parsed.path == "/api/audio-proxy":
            self.handle_audio_proxy(parsed.query)
            return

        if parsed.path == "/api/transcripts":
            self.handle_get_transcripts()
            return

        super().do_GET()

    def do_POST(self):
        parsed = urllib.parse.urlsplit(self.path)
        if parsed.path == "/api/transcripts":
            self.handle_save_transcript()
            return
        if parsed.path == "/api/translate":
            self.handle_translate()
            return
        self.send_error(404, "Not Found")

    def handle_audio_proxy(self, query_str):
        params = urllib.parse.parse_qs(query_str)
        target_url = (params.get("url") or [""])[0].strip()

        if not target_url.startswith(ALLOWED_AUDIO_PREFIX) or not target_url.lower().endswith(".mp3"):
            self.send_response(403)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(b'{"error":"Only official Formula 1 Team Radio MP3 URLs are allowed"}')
            return

        req = urllib.request.Request(
            target_url,
            headers={"User-Agent": "Mozilla/5.0 (compatible; F1Canli/1.0)"},
        )
        try:
            with urllib.request.urlopen(req, timeout=15) as resp:
                audio_bytes = resp.read()
                content_type = resp.headers.get("Content-Type", "audio/mpeg")
                self.send_response(200)
                self.send_header("Content-Type", content_type)
                self.send_header("Content-Length", str(len(audio_bytes)))
                self.send_header("Access-Control-Allow-Origin", "*")
                self.end_headers()
                self.wfile.write(audio_bytes)
        except urllib.error.HTTPError as err:
            self.send_response(err.code)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(json.dumps({"error": f"Upstream HTTP {err.code}"}).encode("utf-8"))
        except Exception as exc:
            self.send_response(502)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(json.dumps({"error": str(exc)}).encode("utf-8"))

    def handle_get_transcripts(self):
        cache = load_transcript_cache()
        payload = json.dumps(cache, ensure_ascii=False).encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

    def handle_save_transcript(self):
        length = int(self.headers.get("Content-Length", "0"))
        if length <= 0 or length > 65536:
            self.send_error(400, "Invalid body length")
            return
        try:
            raw = self.rfile.read(length).decode("utf-8")
            body = json.loads(raw)
            url = str(body.get("url", "")).strip()
            text_en = str(body.get("en", body.get("text", ""))).strip()
            text_tr = str(body.get("tr", "")).strip()
            if not url.startswith(ALLOWED_AUDIO_PREFIX) or not text_en:
                self.send_error(400, "Invalid transcript payload")
                return
            cache = load_transcript_cache()
            cache[url] = {"en": text_en, "tr": text_tr}
            save_transcript_cache(cache)
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(b'{"ok":true}')
        except Exception as exc:
            self.send_response(500)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(json.dumps({"error": str(exc)}).encode("utf-8"))

    def handle_translate(self):
        length = int(self.headers.get("Content-Length", "0"))
        if length <= 0 or length > 16384:
            self.send_error(400, "Invalid body length")
            return
        try:
            raw = self.rfile.read(length).decode("utf-8")
            body = json.loads(raw)
            text = str(body.get("text", "")).strip()
            translated = translate_en_to_tr(text)
            payload = json.dumps({"tr": translated}, ensure_ascii=False).encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)
        except Exception as exc:
            self.send_response(500)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(json.dumps({"error": str(exc)}).encode("utf-8"))

    def log_message(self, fmt, *args):
        pass


class ExclusiveThreadingHTTPServer(ThreadingHTTPServer):
    allow_reuse_address = False


if __name__ == "__main__":
    server = None
    bound_port = PORT
    for candidate in range(PORT, PORT + 10):
        try:
            server = ExclusiveThreadingHTTPServer((HOST, candidate), PitWallRequestHandler)
            bound_port = candidate
            break
        except OSError:
            continue

    if server is None:
        print(f"No available port found in range {PORT}-{PORT + 9}", file=sys.stderr)
        sys.exit(1)

    print(f"F1 CANLI server running at http://{HOST}:{bound_port}", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        server.server_close()

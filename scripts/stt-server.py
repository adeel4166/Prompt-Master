#!/usr/bin/env python3
"""
Local speech-to-text service for Jarvis (free, no API key, audio never leaves the server).

Runs faster-whisper on CPU and listens on 127.0.0.1 only. The web app posts recorded audio to
POST /transcribe?lang=ur-PK (body = raw audio bytes, any format ffmpeg/PyAV can decode:
webm/opus from Chrome, mp4/aac from iPhone Safari, ogg, wav).

The model loads on the first request and is unloaded after STT_IDLE_SECONDS without use, so the
service costs almost no memory while nobody is talking to Jarvis.

Env:
  STT_PORT (3019), STT_MODEL (small), STT_MODEL_DIR (/opt/pm-whisper/models),
  STT_IDLE_SECONDS (1800), STT_THREADS (2)

POST /warm loads the model in the background (the Jarvis page calls it when it opens), so the
first voice command does not wait for the model to load.
"""
import gc
import json
import os
import tempfile
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

PORT = int(os.environ.get("STT_PORT", "3019"))
MODEL_NAME = os.environ.get("STT_MODEL", "small")
MODEL_DIR = os.environ.get("STT_MODEL_DIR", "/opt/pm-whisper/models")
IDLE_SECONDS = int(os.environ.get("STT_IDLE_SECONDS", "1800"))
THREADS = int(os.environ.get("STT_THREADS", "2"))
MAX_BYTES = 15 * 1024 * 1024

_model = None
_last_used = 0.0
_lock = threading.Lock()


def get_model():
    global _model, _last_used
    if _model is None:
        from faster_whisper import WhisperModel

        _model = WhisperModel(MODEL_NAME, device="cpu", compute_type="int8", cpu_threads=THREADS, download_root=MODEL_DIR)
    _last_used = time.time()
    return _model


def reaper():
    global _model
    while True:
        time.sleep(30)
        with _lock:
            if _model is not None and time.time() - _last_used > IDLE_SECONDS:
                _model = None
                gc.collect()


def transcribe(data: bytes, lang: str):
    with tempfile.NamedTemporaryFile(suffix=".audio", delete=True) as f:
        f.write(data)
        f.flush()
        with _lock:
            model = get_model()
            segments, info = model.transcribe(
                f.name,
                language=lang or None,
                beam_size=1,
                vad_filter=True,
                condition_on_previous_text=False,
            )
            text = " ".join(s.text.strip() for s in segments).strip()
            global _last_used
            _last_used = time.time()
        return text, info.language


class Handler(BaseHTTPRequestHandler):
    def _json(self, code, obj):
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if urlparse(self.path).path == "/health":
            return self._json(200, {"ok": True, "model": MODEL_NAME, "loaded": _model is not None})
        self._json(404, {"error": "not found"})

    def do_POST(self):
        url = urlparse(self.path)
        if url.path == "/warm":
            def load():
                with _lock:
                    get_model()

            threading.Thread(target=load, daemon=True).start()
            return self._json(202, {"ok": True, "loaded": _model is not None})
        if url.path != "/transcribe":
            return self._json(404, {"error": "not found"})
        length = int(self.headers.get("Content-Length") or 0)
        if length <= 0 or length > MAX_BYTES:
            return self._json(400, {"error": "audio missing or larger than 15 MB"})
        data = self.rfile.read(length)
        lang = (parse_qs(url.query).get("lang") or [""])[0].split("-")[0].lower()
        if lang and not lang.isalpha():
            lang = ""
        started = time.time()
        try:
            text, detected = transcribe(data, lang)
        except Exception as e:  # decoding errors, corrupt audio
            return self._json(422, {"error": f"could not transcribe audio: {e}"[:300]})
        self._json(200, {"text": text, "language": detected, "ms": int((time.time() - started) * 1000)})

    def log_message(self, fmt, *args):
        pass


if __name__ == "__main__":
    threading.Thread(target=reaper, daemon=True).start()
    server = ThreadingHTTPServer(("127.0.0.1", PORT), Handler)
    print(f"Jarvis STT listening on 127.0.0.1:{PORT} (model {MODEL_NAME})", flush=True)
    server.serve_forever()

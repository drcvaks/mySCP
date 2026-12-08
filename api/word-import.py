import json
import sys
from pathlib import Path
from http.server import BaseHTTPRequestHandler

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from word_import.service import process, AccessError
from word_import.extractor import WordError
from word_import.ai import suggest


class handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def reply(self, status, value):
        raw = json.dumps(value, ensure_ascii=False).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def do_POST(self):
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if not 0 < length <= 131072:
                return self.reply(413, {"error": "Invalid request size."})
            body = json.loads(self.rfile.read(length))
            action = body.get("action", "extract") if isinstance(body, dict) else None
            if action not in ("extract", "suggest", "refine"):
                raise WordError("Unknown Word import action.")
            worker = suggest if action in ("suggest", "refine") else process
            result = worker(body, self.headers.get("Authorization"))
            self.reply(200, result)
        except AccessError as exc:
            self.reply(exc.status, {"error": str(exc)})
        except (WordError, ValueError, KeyError) as exc:
            self.reply(400, {"error": str(exc) if isinstance(exc, WordError) else "Invalid Word document or request."})
        except Exception:
            self.reply(500, {"error": "Extraction failed. No official content was changed."})

    def do_GET(self):
        self.reply(405, {"error": "Use the Global Admin Word import form."})

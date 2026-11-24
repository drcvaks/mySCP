"""Same-origin local preview: Python API plus the running Expo web server."""
import argparse
import importlib.util
import sys
from pathlib import Path
from http.server import ThreadingHTTPServer
from urllib.request import Request, urlopen
from urllib.error import HTTPError, URLError

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
spec = importlib.util.spec_from_file_location("word_endpoint", ROOT / "api" / "word-import.py")
endpoint = importlib.util.module_from_spec(spec)
spec.loader.exec_module(endpoint)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, default=8084)
    parser.add_argument("--expo-port", type=int, default=8083)
    args = parser.parse_args()

    class LocalHandler(endpoint.handler):
        def do_POST(self):
            if self.path != "/api/word-import":
                return self.reply(404, {"error": "Not found"})
            super().do_POST()

        def do_GET(self):
            if self.path.startswith("/api/"):
                return super().do_GET()
            try:
                with urlopen(Request("http://127.0.0.1:" + str(args.expo_port) + self.path), timeout=90) as result:
                    self.send_response(result.status)
                    for name, value in result.headers.items():
                        if name.lower() not in ("connection", "transfer-encoding", "content-length"):
                            self.send_header(name, value)
                    data = result.read()
                    self.send_header("Content-Length", str(len(data)))
                    self.end_headers()
                    self.wfile.write(data)
            except (HTTPError, URLError, TimeoutError):
                self.reply(502, {"error": "Start Expo web on port " + str(args.expo_port) + "."})

    print("Word import preview: http://localhost:" + str(args.port) + "/global-admin", flush=True)
    ThreadingHTTPServer(("127.0.0.1", args.port), LocalHandler).serve_forever()


if __name__ == "__main__":
    main()

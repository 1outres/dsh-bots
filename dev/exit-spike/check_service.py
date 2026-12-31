import json
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

EXIT = "198.51.100.7"
BIG = 3 << 20


class Check(BaseHTTPRequestHandler):
    def do_GET(self):
        client = self.client_address[0]
        tunnel = client.startswith("10.64.")
        reply = {"ip": EXIT if tunnel else client, "mullvad_exit_ip": tunnel}
        body = bytes(BIG) if self.path == "/big" else json.dumps(reply).encode()
        self.send_response(200)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *_):
        pass


ThreadingHTTPServer(("0.0.0.0", 80), Check).serve_forever()

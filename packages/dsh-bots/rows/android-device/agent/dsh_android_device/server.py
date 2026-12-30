import json
import os
import queue
import socketserver
import threading
import traceback

from .errors import RpcError

MAX_REQUEST = 1 << 20


class _Server(socketserver.ThreadingUnixStreamServer):
    daemon_threads = True

    def __init__(self, path: str, service):
        self.service = service
        super().__init__(path, _Connection)


class _Connection(socketserver.StreamRequestHandler):
    def handle(self):
        converse(self.server.service, self.rfile, self.wfile)


def converse(service, reader, writer):
    requests: queue.SimpleQueue = queue.SimpleQueue()
    worker = threading.Thread(target=_work, args=(service, requests, writer), daemon=True)
    worker.start()
    while True:
        line = reader.readline(MAX_REQUEST + 1)
        if not line or len(line) > MAX_REQUEST:
            break
        requests.put((line, service.clock.now()))
    requests.put(None)
    worker.join()


def _work(service, requests, writer):
    while (request := requests.get()) is not None:
        reply = answer(service, *request)
        try:
            writer.write(json.dumps(reply, ensure_ascii=False).encode() + b"\n")
            writer.flush()
        except OSError:
            return


def serve(path: str, service) -> _Server:
    if os.path.exists(path):
        os.unlink(path)
    old = os.umask(0o177)
    try:
        return _Server(path, service)
    finally:
        os.umask(old)


def answer(service, line: bytes, received: float) -> dict:
    request_id = None
    try:
        request = json.loads(line)
        if not isinstance(request, dict):
            raise RpcError("invalid_params", "a request must be an object")
        request_id = request.get("id")
        method = request.get("method")
        if method not in service.budgets:
            raise RpcError("method_not_found", f"unknown method {method}")
        p = request.get("params", {})
        if not isinstance(p, dict):
            raise RpcError("invalid_params", "params must be an object")
        return {"jsonrpc": "2.0", "id": request_id, "result": service.call(method, p, received)}
    except RpcError as error:
        return _failure(request_id, error.code, error.message)
    except json.JSONDecodeError as error:
        return _failure(request_id, "invalid_params", f"the request is not JSON: {error}")
    except Exception as error:
        traceback.print_exc()
        return _failure(request_id, "internal", repr(error))


def _failure(request_id, code: str, message: str) -> dict:
    return {"jsonrpc": "2.0", "id": request_id, "error": {"code": code, "message": message[:4000]}}

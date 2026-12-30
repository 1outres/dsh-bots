import json
import os
import queue
import socketserver
import threading
import traceback
from typing import NamedTuple, Optional

from .errors import RpcError

MAX_REQUEST = 1 << 20


class _Request(NamedTuple):
    id: object
    method: Optional[str]
    params: object
    problem: Optional[str]


class _Server(socketserver.ThreadingUnixStreamServer):
    daemon_threads = True

    def __init__(self, path: str, services):
        self.services = services
        super().__init__(path, _Connection)


class _Connection(socketserver.StreamRequestHandler):
    def handle(self):
        converse(self.server.services, self.rfile, self.wfile)


def converse(services, reader, writer):
    writing = threading.Lock()
    lanes = [queue.SimpleQueue() for _ in services]
    workers = [threading.Thread(target=_work, args=(service, lane, writer, writing), daemon=True)
               for service, lane in zip(services, lanes)]
    for worker in workers:
        worker.start()
    while True:
        line = reader.readline(MAX_REQUEST + 1)
        if not line or len(line) > MAX_REQUEST:
            break
        request = _parse(line)
        lane = next((index for index, service in enumerate(services) if request.method in service.budgets), 0)
        lanes[lane].put((request, services[lane].clock.now()))
    for lane in lanes:
        lane.put(None)
    for worker in workers:
        worker.join()


def _work(service, requests, writer, writing):
    while (asked := requests.get()) is not None:
        reply = json.dumps(_answer(service, *asked), ensure_ascii=False).encode() + b"\n"
        try:
            with writing:
                writer.write(reply)
                writer.flush()
        except OSError:
            return


def serve(path: str, services) -> _Server:
    if os.path.exists(path):
        os.unlink(path)
    old = os.umask(0o177)
    try:
        return _Server(path, services)
    finally:
        os.umask(old)


def _parse(line: bytes) -> _Request:
    try:
        request = json.loads(line)
    except (ValueError, RecursionError) as error:
        return _Request(None, None, None, f"the request is not JSON: {error}")
    if not isinstance(request, dict):
        return _Request(None, None, None, "a request must be an object")
    p = request.get("params", {})
    method = request.get("method")
    if not isinstance(method, str):
        return _Request(request.get("id"), None, None, "a request must name its method")
    return _Request(request.get("id"), method, p, None if isinstance(p, dict) else "params must be an object")


def _answer(service, request: _Request, received: float) -> dict:
    try:
        if request.problem is not None:
            raise RpcError("invalid_params", request.problem)
        if request.method not in service.budgets:
            raise RpcError("method_not_found", f"unknown method {request.method}")
        return {"jsonrpc": "2.0", "id": request.id, "result": service.call(request.method, request.params, received)}
    except RpcError as error:
        return _failure(request.id, error.code, error.message)
    except Exception as error:
        traceback.print_exc()
        return _failure(request.id, "internal", repr(error))


def _failure(request_id, code: str, message: str) -> dict:
    return {"jsonrpc": "2.0", "id": request_id, "error": {"code": code, "message": message[:4000]}}

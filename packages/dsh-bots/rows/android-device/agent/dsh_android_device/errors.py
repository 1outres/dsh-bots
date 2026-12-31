class RpcError(Exception):
    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code
        self.message = message


def invalid_params(message: str) -> RpcError:
    return RpcError("invalid_params", message)


def stale_element(element_id: str) -> RpcError:
    return RpcError("stale_element", f"element {element_id} is not on the screen as it was read; read the screen again with {{tree}} or {{find}}")


def interrupted() -> RpcError:
    return RpcError("interrupted", "a person operates the device and stopped this call; part of it may have been done")


def unexpected_output(what: str) -> RpcError:
    return RpcError("unexpected_output", what)

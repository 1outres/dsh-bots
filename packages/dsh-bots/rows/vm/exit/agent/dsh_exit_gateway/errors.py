class GatewayFailure(Exception):
    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code
        self.message = message


def bad_request(message: str) -> GatewayFailure:
    return GatewayFailure("bad_request", message)

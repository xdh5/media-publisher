"""Zernio 错误的公共序列化接口。"""


class ZernioError(Exception):
    code = "ZERNIO_ERROR"

    def __init__(self, message: str, details: dict | None = None):
        super().__init__(message)
        self.message = message
        self.details = details or {}

    def to_dict(self) -> dict:
        return {"error": {"code": self.code, "message": self.message, "details": self.details}}

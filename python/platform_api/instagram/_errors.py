"""Instagram 发布错误。"""

from ..zernio.errors import ZernioError


class InstagramToolError(ZernioError):
    code = "INSTAGRAM_TOOL_ERROR"


class InvalidParameterError(InstagramToolError):
    code = "INVALID_PARAMETER"


class CredentialError(InstagramToolError):
    code = "ZERNIO_CREDENTIAL_ERROR"


class PublishError(InstagramToolError):
    code = "ZERNIO_INSTAGRAM_PUBLISH_FAILED"

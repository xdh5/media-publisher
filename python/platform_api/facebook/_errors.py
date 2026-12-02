"""Zernio Facebook 发布错误。"""

from ..zernio.errors import ZernioError


class FacebookToolError(ZernioError):
    code = "FACEBOOK_TOOL_ERROR"


class InvalidParameterError(FacebookToolError):
    code = "INVALID_PARAMETER"


class CredentialError(FacebookToolError):
    code = "ZERNIO_CREDENTIAL_ERROR"


class PublishError(FacebookToolError):
    code = "ZERNIO_FACEBOOK_PUBLISH_FAILED"

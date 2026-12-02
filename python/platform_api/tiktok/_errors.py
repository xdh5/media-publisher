"""Zernio TikTok 发布错误。"""

from ..zernio.errors import ZernioError


class TikTokToolError(ZernioError):
    code = "TIKTOK_TOOL_ERROR"


class InvalidParameterError(TikTokToolError):
    code = "INVALID_PARAMETER"


class AccountNotFoundError(TikTokToolError):
    code = "TIKTOK_ACCOUNT_NOT_FOUND"


class CredentialError(TikTokToolError):
    code = "ZERNIO_CREDENTIAL_ERROR"


class PublishError(TikTokToolError):
    code = "ZERNIO_TIKTOK_PUBLISH_FAILED"

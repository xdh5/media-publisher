"""Facebook Page 账号映射和 Reel 发布参数。"""

from ..zernio import ZernioClient
from . import _errors
from ._errors import CredentialError, InvalidParameterError


_client = ZernioClient("facebook", _errors)


def list_facebook_accounts(account: str | None = None) -> list[dict]:
    """列出已选定且仍连接的 Facebook Page。"""
    result = []
    for row in _client.selected_accounts(account):
        metadata = row.get("metadata") or {}
        platform_id = str(metadata.get("selectedPageId") or "").strip()
        if not platform_id:
            platform_id = str(row.get("platformUserId") or "").strip().rsplit(":page:", 1)[-1]
        if not platform_id:
            raise CredentialError("Facebook 账号缺少真实 Page ID", {"account": row["account"]})
        result.append({"account": row["account"], "page_id": row["account_id"], "platform_account_id": platform_id,
                       "page_name": str(row.get("displayName") or row.get("username") or row["account_id"])})
    return result


def check_facebook_connection() -> dict:
    """检查已选 Facebook Page 的实际发布授权。"""
    accounts = list_facebook_accounts()
    if not accounts:
        raise CredentialError("Zernio 尚未连接 Facebook Page")
    account = accounts[0]
    _client.check_account_health(account["page_id"])
    return {"connected": True, **account}


def publish_to_facebook(page_id: str, video_url: str, description: str, *,
                        title: str = "", publish_at: str | None = None) -> dict:
    """立即或预约发布 Facebook Page Reel。"""
    account_id = str(page_id or "").strip()
    if not account_id:
        raise InvalidParameterError("page_id 不能为空", {"parameter": "page_id"})
    if account_id not in {row["page_id"] for row in list_facebook_accounts()}:
        raise CredentialError("请求的 Facebook 账号不在 Zernio 已选账号中", {"page_id": account_id})
    url = _client.video_url(video_url)
    content = _client.content(description, "description", 63206)
    normalized_title = _client.content(title, "title", 255)
    scheduled_for = _client.normalize_publish_at(publish_at)
    payload = _client.video_payload(account_id, url, content, scheduled_for,
                                    {"contentType": "reel", "title": normalized_title})
    request_id = _client.request_id(account_id, url, content, normalized_title, scheduled_for or "now")
    return _client.submit_video(payload, account_id, request_id, scheduled_for)

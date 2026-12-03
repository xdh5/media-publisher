"""Instagram 账号映射和 Reel 发布参数。"""

from ..zernio import ZernioClient
from . import _errors
from ._errors import CredentialError, InvalidParameterError


_client = ZernioClient("instagram", _errors)


def list_instagram_accounts(account: str | None = None) -> list[dict]:
    """列出已选定且仍连接的 Instagram 账号。"""
    result = []
    for row in _client.selected_accounts(account):
        platform_id = str(row.get("platformUserId") or "").strip()
        if not platform_id:
            raise CredentialError("Instagram 账号缺少 platformUserId", {"account": row["account"]})
        username = str(row.get("username") or "").strip()
        result.append({"account": row["account"], "user_id": row["account_id"], "platform_account_id": platform_id,
                       "account_title": str(row.get("displayName") or username or row["account_id"]), "username": username})
    return result


def check_instagram_connection() -> dict:
    """检查已选 Instagram 账号的实际发布授权。"""
    accounts = list_instagram_accounts()
    if not accounts:
        raise CredentialError("Zernio 尚未连接 Instagram 专业账号")
    account = accounts[0]
    _client.check_account_health(account["user_id"])
    return {"connected": True, "user_id": account["user_id"], "username": account["username"]}


def delete_zernio_post(post_id: str) -> dict:
    """删除 Meta 所在 Zernio 工作区的帖子。"""
    return _client.delete_post(post_id)


def publish_to_instagram(user_id: str, video_url: str, caption: str, *,
                         share_to_feed: bool = True, publish_at: str | None = None) -> dict:
    """立即或预约发布 Instagram Reel。"""
    account_id = str(user_id or "").strip()
    if not account_id:
        raise InvalidParameterError("user_id 不能为空", {"parameter": "user_id"})
    if account_id not in {row["user_id"] for row in list_instagram_accounts()}:
        raise CredentialError("请求的 Instagram 账号不在 Zernio 已选账号中", {"user_id": account_id})
    url = _client.video_url(video_url)
    content = _client.content(caption, "caption", 2200)
    scheduled_for = _client.normalize_publish_at(publish_at)
    payload = _client.video_payload(account_id, url, content, scheduled_for,
                                    {"contentType": "reel", "shareToFeed": bool(share_to_feed)})
    request_id = _client.request_id(account_id, url, content, bool(share_to_feed), scheduled_for or "now")
    return _client.submit_video(payload, account_id, request_id, scheduled_for)

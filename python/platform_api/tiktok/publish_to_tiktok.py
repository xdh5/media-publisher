"""TikTok 账号映射、发布参数及直发容量限制处理。"""

from copy import deepcopy

from ..account_registry import env_value
from ..zernio import ZernioClient
from ..zernio.client import FAILURE_STATUSES as TIKTOK_FAILURE_STATUSES
from . import _errors
from ._errors import AccountNotFoundError, InvalidParameterError, PublishError


_client = ZernioClient("tiktok", _errors, account_error=AccountNotFoundError)


def list_tiktok_accounts(account: str | None = None) -> list[dict]:
    """列出已选 TikTok 账号，并核实平台返回的真实账号标识。"""
    result = []
    for row in _client.selected_accounts(account):
        slug = row["account"]
        platform_id = str(row.get("platformUserId") or "").strip()
        if not platform_id:
            raise AccountNotFoundError("TikTok 账号缺少 platformUserId", {"account": slug, "connector_account_id": row["account_id"]})
        result.append({"account": slug, "account_id": row["account_id"], "platform_account_id": platform_id,
                       "account_title": env_value(slug.upper() + "_TIKTOK_ACCOUNT_TITLE") or slug,
                       "username": env_value(slug.upper() + "_TIKTOK_USERNAME")})
    return result


def delete_zernio_post(post_id: str) -> dict:
    """删除 TikTok 所在 Zernio 工作区的帖子。"""
    return _client.delete_post(post_id)


def _configured_account(account_id: str, account: str | None) -> dict:
    normalized_id = str(account_id or "").strip()
    if not normalized_id:
        raise InvalidParameterError("account_id 不能为空", {"parameter": "account_id"})
    matches = [
        item for item in list_tiktok_accounts(account)
        if item["account_id"] == normalized_id
    ]
    if not matches:
        raise AccountNotFoundError(
            f"找不到 TikTok 账号 {normalized_id}。请配置 {{ACCOUNT}}_TIKTOK_ACCOUNT_ID",
            {"account_id": normalized_id, "account": account},
        )
    return matches[0]


def _is_direct_capacity_error(exc: PublishError) -> bool:
    return "direct posting is at capacity" in str(exc).casefold()


def _deliver_to_creator_inbox(payload: dict, account_id: str, failed_post_id: str) -> dict:
    draft_payload = deepcopy(payload)
    settings = dict(draft_payload.get("tiktokSettings") or {})
    settings["draft"] = True
    draft_payload["tiktokSettings"] = settings
    # Zernio 的重复内容哈希会忽略 draft 设置；加入不可见分隔符，避免草稿被错误映射到直发失败记录。
    draft_payload["content"] = str(draft_payload.get("content") or "") + "\u2060"
    request_id = _client.request_id(failed_post_id, "draft-2")
    post_id, duplicate = _client.create_post(draft_payload, request_id)
    terminal = _client.wait_for_terminal(post_id, account_id)
    return {
        **terminal,
        "status": "draft_delivered",
        "delivery_mode": "draft",
        "duplicate": duplicate,
    }


def publish_to_tiktok(
    account_id: str,
    video_url: str,
    content: str,
    *,
    account: str | None = None,
    publish_at: str | None = None,
) -> dict:
    """立即或定时发布单个 TikTok 视频。"""
    configured = _configured_account(account_id, account)
    normalized_url = _client.video_url(video_url)
    normalized_content = _client.content(content, "content", 2200)
    scheduled_for = _client.normalize_publish_at(publish_at)
    request_id = _client.request_id(configured['account_id'], normalized_url, normalized_content, scheduled_for or 'now')
    payload = _client.video_payload(configured['account_id'], normalized_url, normalized_content, scheduled_for)
    payload["tiktokSettings"] = {
        "privacy_level": "PUBLIC_TO_EVERYONE", "allow_comment": True, "allow_duet": True,
        "allow_stitch": True, "content_preview_confirmed": True, "express_consent_given": True,
        "video_made_with_ai": True, "commercialContentType": "none",
    }
    post_id, duplicate = _client.create_post(payload, request_id)
    if scheduled_for:
        return {
            "post_id": post_id,
            "platform_url": "",
            "account_id": account_id,
            "status": "scheduled",
            "delivery_mode": "direct",
            "duplicate": duplicate,
        }
    try:
        if duplicate:
            try:
                terminal = _client.wait_for_terminal(post_id, account_id)
            except PublishError as exc:
                if str(exc.details.get("status") or "") not in TIKTOK_FAILURE_STATUSES:
                    raise
                retry_request_id = _client.request_id(post_id, "retry-1")
                post_id, duplicate = _client.create_post(payload, retry_request_id)
                terminal = _client.wait_for_terminal(post_id, account_id)
        else:
            terminal = _client.wait_for_terminal(post_id, account_id)
        return {**terminal, "duplicate": duplicate, "delivery_mode": "direct"}
    except PublishError as exc:
        if not _is_direct_capacity_error(exc):
            raise
        failed_post_id = str(exc.details.get("post_id") or post_id)
        return _deliver_to_creator_inbox(payload, account_id, failed_post_id)

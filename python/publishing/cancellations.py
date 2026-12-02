"""取消官方平台预约；只操作明确的账号和平台作品，不读取调用方数据库。"""

import importlib
import re
import time
from contextlib import nullcontext
from datetime import datetime
from zoneinfo import ZoneInfo

from platform_api.account_registry import account_context
from platform_api.zernio import ZernioClient
from .accounts import resolve_group_accounts
from .platforms import PublishError, resolve_platform
from .youtube import open_youtube_account


SUPPORTED_PLATFORMS = {"youtube", "tiktok", "instagram", "facebook"}


def _check_date(value: str, expected_date: str | None) -> None:
    if expected_date:
        actual = datetime.fromisoformat(value.replace("Z", "+00:00")).astimezone(ZoneInfo("Asia/Shanghai")).date().isoformat()
        if actual != expected_date:
            raise PublishError("平台实际预约日期已变化，未取消预约")


def _cancel_youtube(account: dict, external_id: str, expected_date: str | None) -> str:
    with open_youtube_account(account) as youtube:
        channels = youtube.channels().list(part="id", mine=True).execute().get("items", [])
        if {row["id"] for row in channels} != {account["platform_account_id"]}:
            raise PublishError("YouTube 实际授权频道与目标账号不一致")
        videos = youtube.videos().list(part="snippet,status", id=external_id).execute().get("items", [])
        if not videos:
            return "not_found"
        video = videos[0]
        if video["snippet"]["channelId"] != account["platform_account_id"]:
            raise PublishError("YouTube 预约视频不属于目标频道")
        status = video["status"]
        if status["privacyStatus"] != "private":
            raise PublishError("YouTube 视频已公开或转为不公开，不能按预约取消")
        if not status.get("publishAt"):
            return "already_cancelled"
        _check_date(status["publishAt"], expected_date)
        updated = {key: status[key] for key in (
            "license", "embeddable", "publicStatsViewable", "selfDeclaredMadeForKids", "containsSyntheticMedia",
        ) if key in status}
        updated.update(privacyStatus="private", publishAt=None)
        youtube.videos().update(part="status", body={"id": external_id, "status": updated}).execute()
        deadline = time.monotonic() + 30
        while True:
            latest = youtube.videos().list(part="status", id=external_id).execute().get("items", [])
            if not latest or (latest[0]["status"]["privacyStatus"] == "private"
                              and not latest[0]["status"].get("publishAt")):
                return "cancelled"
            if time.monotonic() >= deadline:
                raise PublishError("YouTube 尚未确认取消预约")
            time.sleep(1)


def _cancel_zernio(account: dict, external_id: str, expected_date: str | None, allowed_accounts: set[str]) -> str:
    errors = importlib.import_module(f"platform_api.{account['platform']}._errors")
    client = ZernioClient(account["platform"], errors)
    with (account_context(account) if account.get("credential_ref") else nullcontext()):
        try:
            post = client.get_post(external_id)
        except errors.PublishError as exc:
            if exc.details.get("status_code") == 404:
                return "not_found"
            raise
        accounts = {str(row["accountId"]["_id"] if isinstance(row["accountId"], dict) else row["accountId"])
                    for row in post["platforms"]}
        if str(account["connector_account_id"]) not in accounts or not accounts <= allowed_accounts:
            raise PublishError("Zernio 帖子包含本次取消范围以外的账号，未删除")
        if post["status"] not in {"scheduled", "cancelled", "canceled"}:
            raise PublishError(f"Zernio 帖子不是待取消预约：{post['status']}")
        if post["status"] == "scheduled":
            _check_date(post["scheduledFor"], expected_date)
        client.delete_post(external_id)
        try:
            client.get_post(external_id)
        except errors.PublishError as exc:
            if exc.details.get("status_code") == 404:
                return "cancelled"
            raise
        raise PublishError("Zernio 尚未确认删除预约")


def cancel_scheduled_publication(account: dict, external_id: str, *, expected_date: str | None = None,
                                 allowed_accounts: set[str] | None = None) -> dict:
    """YouTube 保留私密视频，Zernio 删除预约帖子；回读确认后返回成功。"""
    platform = account["platform"]
    if platform not in SUPPORTED_PLATFORMS:
        raise PublishError("取消预约只支持 YouTube、TikTok、Instagram、Facebook")
    external_id = str(external_id or "").strip()
    if not re.fullmatch(r"[A-Za-z0-9_-]+", external_id):
        raise PublishError("external_id 必须是有效的平台作品或帖子 ID")
    if expected_date:
        expected_date = datetime.strptime(expected_date, "%Y-%m-%d").date().isoformat()
    status = (_cancel_youtube(account, external_id, expected_date) if platform == "youtube" else
              _cancel_zernio(account, external_id, expected_date,
                             allowed_accounts or {str(account["connector_account_id"])}))
    return {"platform": platform, "external_id": external_id, "status": status, "confirmed": True}


def cancel_batch(request: dict, progress=None) -> dict:
    """按账号组取消明确列出的预约；失败项单独返回，不操作业务回执。"""
    group = str(request.get("account_group") or "").strip()
    items = request.get("items")
    if not group or not isinstance(items, list) or not items:
        raise PublishError("取消预约须提供 account_group 和非空 items")
    targets = []
    for item in items:
        spec = resolve_platform(item.get("platform"))
        if spec.code not in SUPPORTED_PLATFORMS:
            raise PublishError(f"{spec.label}暂不支持自动取消预约")
        external_id = str(item.get("external_id") or "").strip()
        if not re.fullmatch(r"[A-Za-z0-9_-]+", external_id):
            raise PublishError("取消预约必须提供有效的 external_id")
        if item.get("publish_date"):
            datetime.strptime(item["publish_date"], "%Y-%m-%d")
        targets.append({**item, "platform": spec.code, "external_id": external_id})
    routes = resolve_group_accounts(group, [resolve_platform(name) for name in sorted({t["platform"] for t in targets})])
    routes = {key: {**row, "connector_account_id": str(row.get("connector_account_id") or row.get("account_id") or "")}
              for key, row in routes.items()}
    allowed = {}
    for target in targets:
        account = routes.get(target.get("account_key") or target["platform"])
        if account and account.get("platform") == target["platform"] and not account.get("error"):
            allowed.setdefault(target["external_id"], set()).add(str(account["connector_account_id"]))
    cancelled, failed = [], []
    for target in targets:
        try:
            account = routes.get(target.get("account_key") or target["platform"])
            if not account or account.get("error"):
                raise PublishError((account or {}).get("error") or "请指定唯一的 account_key")
            if account["platform"] != target["platform"]:
                raise PublishError("目标账号与平台不一致")
            if progress:
                progress(f"正在取消 {target['platform']} 预约：{target['external_id']}")
            cancelled.append(cancel_scheduled_publication(account, target["external_id"],
                expected_date=target.get("publish_date"), allowed_accounts=allowed[target["external_id"]]))
        except Exception as exc:
            failed.append({"platform": target["platform"], "external_id": target["external_id"], "error": str(exc)})
    return {"status": "partial" if cancelled and failed else "failed" if failed else "success",
            "account_group": group, "cancelled": cancelled, "failed": failed}

"""统一处理 Zernio 请求、账号查询、帖子提交和终态轮询。"""

import re
import sys
import time
import uuid
from datetime import datetime, timezone

import requests

from ..account_registry import env_value
from ..group_env import accounts_with_suffix, load_matrix_group_envs


API_BASE_URL = "https://zernio.com/api/v1"
SUCCESS_STATUSES = frozenset({"published", "success"})
FAILURE_STATUSES = frozenset({"failed", "cancelled", "canceled"})
PLATFORM_LABELS = {"tiktok": "TikTok", "instagram": "Instagram", "facebook": "Facebook"}


class ZernioClient:
    def __init__(self, platform: str, errors, *, account_error=None):
        self.platform = platform
        self.label = PLATFORM_LABELS[platform]
        self.errors = errors
        self.account_error = account_error or errors.CredentialError
        self.status_timeout = 120 if platform == "tiktok" else 180

    def request(self, method: str, path: str, *, params=None, json=None, request_id: str = "") -> dict:
        load_matrix_group_envs()
        key_names = ("ZERNIO_API_KEY", "zernio_api_key") if self.platform == "tiktok" else ("zernio_api_key_meta",)
        api_key = next((env_value(name) for name in key_names if env_value(name)), "")
        if not api_key:
            raise self.errors.CredentialError(f"缺少 {key_names[0]}，请配置 Publisher 对应账号凭据")
        headers = {"Authorization": f"Bearer {api_key}"}
        if json is not None:
            headers["Content-Type"] = "application/json"
        if request_id:
            headers["x-request-id"] = request_id
        for attempt in range(5):
            try:
                response = requests.request(method, API_BASE_URL + path, headers=headers,
                                            params=params, json=json, timeout=120)
                break
            except requests.RequestException as exc:
                if attempt == 4:
                    raise self.errors.PublishError(f"请求 Zernio {self.label} API 失败：{exc}") from exc
                time.sleep(2 * (attempt + 1))
        try:
            payload = response.json()
        except ValueError:
            payload = {}
        print(f"[Zernio/{self.platform}] {method} {path} HTTP {response.status_code}", file=sys.stderr, flush=True)
        if not response.ok:
            message = str(payload.get("error") or payload.get("message") or response.text[:500])
            raise self.errors.PublishError(f"Zernio {self.label} API 返回 HTTP {response.status_code}：{message}",
                                           {"status_code": response.status_code, "response": payload})
        return payload

    def selected_accounts(self, account: str | None = None) -> list[dict]:
        wanted = str(account or "").strip().lower()
        if wanted and not re.fullmatch(r"[a-z][a-z0-9_]{0,63}", wanted):
            raise self.errors.InvalidParameterError("account 必须是小写字母开头的账号标识", {"parameter": "account"})
        payload = self.request("GET", "/accounts", params={"platform": self.platform, "status": "connected"})
        rows = {str(row.get("_id") or row.get("id") or ""): row for row in payload.get("accounts", [])}
        selected = []
        for slug, account_id in accounts_with_suffix(f"_{self.platform.upper()}_ACCOUNT_ID", wanted or None):
            if account_id not in rows:
                raise self.account_error(f"Zernio 中找不到账号组 {slug} 的 {self.label} 账号", {"account": slug})
            selected.append({**rows[account_id], "account": slug, "account_id": account_id})
        return sorted(selected, key=lambda row: row["account"])

    def check_account_health(self, account_id: str) -> None:
        health = self.request("GET", f"/accounts/{account_id}/health")
        if health.get("canPost") is False or health.get("tokenValid") is False:
            raise self.errors.CredentialError(f"Zernio {self.label} 账号当前不可发布",
                                              {"account_id": account_id, "status": health.get("status"),
                                               "issues": health.get("issues") or []})

    def normalize_publish_at(self, value: str | None) -> str | None:
        text = str(value or "").strip()
        if not text:
            return None
        try:
            parsed = datetime.fromisoformat(text.replace("Z", "+00:00"))
        except ValueError as exc:
            raise self.errors.InvalidParameterError("publish_at 必须是带时区的 ISO 8601 时间", {"parameter": "publish_at"}) from exc
        if parsed.tzinfo is None or parsed.utcoffset() is None:
            raise self.errors.InvalidParameterError("publish_at 必须包含时区", {"parameter": "publish_at"})
        parsed = parsed.astimezone(timezone.utc).replace(microsecond=0)
        if parsed <= datetime.now(timezone.utc):
            raise self.errors.InvalidParameterError("publish_at 必须是未来时间", {"parameter": "publish_at"})
        return parsed.isoformat().replace("+00:00", "Z")

    def video_url(self, value: str) -> str:
        normalized = str(value or "").strip()
        if not normalized.startswith(("https://", "http://")):
            raise self.errors.InvalidParameterError("video_url 必须是 HTTP(S) 公网地址", {"parameter": "video_url"})
        return normalized

    def content(self, value: str, field: str, limit: int) -> str:
        normalized = str(value or "").strip()
        if len(normalized) > limit:
            raise self.errors.InvalidParameterError(f"{self.label} {field} 不能超过 {limit} 个字符", {"parameter": field})
        return normalized

    def video_payload(self, account_id: str, video_url: str, content: str,
                      scheduled_for: str | None, platform_options: dict | None = None) -> dict:
        platform = {"platform": self.platform, "accountId": account_id}
        if platform_options is not None:
            platform["platformSpecificData"] = platform_options
        return {"content": content, "mediaItems": [{"type": "video", "url": video_url}],
                "platforms": [platform], **({"scheduledFor": scheduled_for} if scheduled_for else {"publishNow": True})}

    @staticmethod
    def request_id(*parts) -> str:
        return str(uuid.uuid5(uuid.NAMESPACE_URL, "|".join(str(part) for part in parts)))

    @staticmethod
    def post_data(payload: dict) -> dict:
        return payload.get("post") or payload.get("existingPost") or payload.get("data") or payload

    @staticmethod
    def post_status(post: dict, account_id: str) -> tuple[str, str, str]:
        platform = next((row for row in post.get("platforms", [])
                         if str(row.get("accountId", {}).get("_id") if isinstance(row.get("accountId"), dict)
                                else row.get("accountId") or "") == account_id), {})
        return (str(platform.get("status") or post.get("status") or "").strip().casefold(),
                str(platform.get("errorMessage") or post.get("errorMessage") or "").strip(),
                str(platform.get("platformPostUrl") or post.get("platformPostUrl") or "").strip())

    def get_post(self, post_id: str) -> dict:
        return self.post_data(self.request("GET", f"/posts/{post_id}"))

    def create_post(self, payload: dict, request_id: str) -> tuple[str, bool]:
        try:
            result = self.request("POST", "/posts", json=payload, request_id=request_id)
        except self.errors.PublishError as exc:
            response = exc.details.get("response") or {}
            post_id = str((response.get("details") or {}).get("existingPostId") or "")
            if exc.details.get("status_code") == 409 and post_id:
                return post_id, True
            raise
        post = self.post_data(result)
        post_id = str(post.get("_id") or post.get("id") or result.get("postId") or "")
        if not post_id:
            raise self.errors.PublishError(f"Zernio 未返回 post ID，无法确认 {self.label} 发布任务")
        return post_id, isinstance(result.get("existingPost"), dict)

    def delete_post(self, post_id: str) -> dict:
        post_id = str(post_id or "").strip()
        if not post_id:
            raise self.errors.InvalidParameterError("post_id 不能为空", {"parameter": "post_id"})
        self.request("DELETE", f"/posts/{post_id}")
        return {"post_id": post_id, "deleted": True}

    def wait_for_terminal(self, post_id: str, account_id: str) -> dict:
        deadline = time.monotonic() + self.status_timeout
        while True:
            status, message, platform_url = self.post_status(self.get_post(post_id), account_id)
            if status in SUCCESS_STATUSES:
                return {"post_id": post_id, "platform_url": platform_url, "account_id": account_id, "status": "published"}
            details = {"post_id": post_id, "account_id": account_id, "status": status}
            if status in FAILURE_STATUSES:
                raise self.errors.PublishError(f"{self.label} 未发布成功：{message or status}", details)
            if time.monotonic() >= deadline:
                raise self.errors.PublishError(f"等待 {self.label} 发布终态超时，当前状态：{status or 'unknown'}", details)
            time.sleep(2)

    def submit_video(self, payload: dict, account_id: str, request_id: str, scheduled_for: str | None) -> dict:
        post_id, duplicate = self.create_post(payload, request_id)
        if scheduled_for:
            return {"post_id": post_id, "platform_url": "", "account_id": account_id,
                    "status": "scheduled", "duplicate": duplicate}
        return {**self.wait_for_terminal(post_id, account_id), "duplicate": duplicate}

"""YouTube 公开发布接口，不依赖调用方的业务或数据库。"""

from contextlib import contextmanager, nullcontext
from pathlib import Path

import requests
from googleapiclient.discovery import build

from platform_api.account_registry import account_context, verify_account
from platform_api.youtube._transport import authorized_http
from platform_api.youtube.publish_to_youtube import (
    _find_existing_video,
    _load_credentials,
    _upload_tag,
    publish_to_youtube,
)


def verify_youtube_account(account: dict) -> dict:
    """核实真实频道和授权范围，返回频道信息及 OAuth 权限。"""
    verified = verify_account(account)
    with account_context(account) as key:
        credentials = _load_credentials(account["platform_account_id"], key)
        response = requests.get("https://oauth2.googleapis.com/tokeninfo",
                                params={"access_token": credentials.token}, timeout=30)
        response.raise_for_status()
        scopes = response.json().get("scope", "").split()
    return {**verified, "scopes": scopes}


@contextmanager
def open_youtube_account(account: dict):
    """打开账号对应的 YouTube API 客户端，并在退出时关闭传输连接。"""
    context = account_context(account) if account.get("credential_ref") else nullcontext(account["account_group"])
    with context as key:
        transport = authorized_http(_load_credentials(account["platform_account_id"], key))
        try:
            with build("youtube", "v3", http=transport, cache_discovery=False) as service:
                yield service
        finally:
            transport.http.close()


def create_upload_marker(video_path: str | Path, publication_id: str) -> str:
    """根据文件内容和调用方产物标识生成稳定的上传标记。"""
    return _upload_tag(Path(video_path), publication_id)


def find_uploaded_video(account: dict, title: str, upload_marker: str) -> dict | None:
    """按频道、标题和上传标记查找已提交视频，返回原始状态。"""
    with open_youtube_account(account) as service:
        return _find_existing_video(service, account["platform_account_id"], title, upload_marker)


def publish_video(account: dict, video_path: str | Path, title: str, *, description: str = "",
                  tags: list[str] | None = None, category_id: str = "24", privacy_status: str = "private",
                  made_for_kids: bool = False, thumbnail_path: str | Path | None = None,
                  caption_path: str | Path | None = None, language: str = "zh",
                  publish_at: str | None = None, on_progress=None, publication_id: str = "") -> dict:
    """上传视频；内容规则、回执持久化与工作流由调用方管理。"""
    with account_context(account) as key:
        return publish_to_youtube(
            account["platform_account_id"], video_path, title, description=description,
            tags=tags, category_id=category_id, privacy_status=privacy_status,
            made_for_kids=made_for_kids, thumbnail_path=thumbnail_path, caption_path=caption_path,
            language=language, account=key, publish_at=publish_at,
            on_progress=on_progress, publication_id=publication_id,
        )

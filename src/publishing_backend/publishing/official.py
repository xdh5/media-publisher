"""官方平台视频发布的统一派发入口。"""

from .platforms import PublishError


def publish_official_video(target: dict, account: dict, publish_at: str | None) -> dict:
    """按平台派发官方视频上传，并隔离账号凭据上下文。"""
    if account.get("credential_ref"):
        from platform_api.account_registry import account_context
        with account_context(account) as key:
            return _publish_with_account(target, {**account, "account_group": key}, publish_at)
    return _publish_with_account(target, account, publish_at)

def _publish_with_account(target: dict, account: dict, publish_at: str | None) -> dict:
    from platform_api.facebook.publish_to_facebook import publish_to_facebook
    from platform_api.instagram.publish_to_instagram import publish_to_instagram
    from platform_api.tiktok.publish_to_tiktok import publish_to_tiktok
    from platform_api.youtube.publish_to_youtube import publish_to_youtube

    description = target["description"]
    if target["platform"] == "youtube":
        options = target["youtube_options"]
        return publish_to_youtube(
            account["account_id"],
            target["file"],
            target["title"],
            description=description,
            account=account["account_group"],
            privacy_status=options["privacy_status"],
            category_id=options["category_id"],
            language=options["language"],
            made_for_kids=options["made_for_kids"],
            publish_at=publish_at,
            publication_id=target["publication_id"],
            thumbnail_path=target["thumbnail_path"] or None,
        )
    if target["platform"] == "tiktok":
        return publish_to_tiktok(
            account["account_id"],
            target["video_url"],
            description,
            account=account["account_group"],
            publish_at=publish_at,
        )
    if target["platform"] == "instagram":
        return publish_to_instagram(account["account_id"], target["video_url"], description, publish_at=publish_at)
    if target["platform"] == "facebook":
        return publish_to_facebook(
            account["account_id"],
            target["video_url"],
            target["description"],
            title=target["title"],
            publish_at=publish_at,
        )
    raise PublishError(f"不支持的官方平台：{target['platform']}")

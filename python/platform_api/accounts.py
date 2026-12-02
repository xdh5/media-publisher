"""官方平台账号查询，供命令行和授权核验共用。"""

from platform_api.facebook.publish_to_facebook import (
    list_facebook_accounts,
)
from platform_api.instagram.publish_to_instagram import (
    list_instagram_accounts,
)
from platform_api.tiktok.publish_to_tiktok import (
    list_tiktok_accounts,
)
from platform_api.youtube.publish_to_youtube import (
    list_youtube_accounts,
)


def list_platform_accounts(group: str, platform: str | None = None) -> list[dict]:
    rows = []
    for item in (list_youtube_accounts(group) if platform in (None, "youtube") else []):
        rows.append({
            "platform": "youtube",
            "account_ref": item["account"],
            "account_id": item["channel_id"],
            "platform_account_id": item["channel_id"],
            "display_name": item["channel_title"],
        })
    for item in (list_tiktok_accounts(group) if platform in (None, "tiktok") else []):
        rows.append({
            "platform": "tiktok",
            "account_ref": item["account"],
            "account_id": item["account_id"],
            "platform_account_id": item["platform_account_id"],
            "display_name": item["account_title"],
        })
    for item in (list_instagram_accounts(group) if platform in (None, "instagram") else []):
        rows.append({
            "platform": "instagram",
            "account_ref": item["account"],
            "account_id": item["user_id"],
            "platform_account_id": item["platform_account_id"],
            "display_name": item["account_title"],
        })
    for item in (list_facebook_accounts(group) if platform in (None, "facebook") else []):
        rows.append({
            "platform": "facebook",
            "account_ref": item["account"],
            "account_id": item["page_id"],
            "platform_account_id": item["platform_account_id"],
            "display_name": item["page_name"],
        })
    return rows


"""矩媒官方平台命令行：账号查询与发布。"""

from __future__ import annotations

import argparse
import json
import sys

from platform_api.accounts import list_platform_accounts


def _dump(payload: dict | list) -> None:
    sys.stdout.write(json.dumps(payload, ensure_ascii=False) + "\n")


def _publish(args: argparse.Namespace) -> dict:
    """独立命令从 Publisher 目录解析账号与凭据引用。"""
    from publishing.platforms import resolve_platform

    from .account_registry import account_context, registry

    data = registry()
    codes = {row["code"] for row in data["groups"] if row["name"] == args.phone and row.get("enabled", True)}
    platform = resolve_platform(args.platform).code
    matches = [row for row in data["members"] if row["group_code"] in codes
               and row["platform"] == platform and row.get("enabled", True)
               and args.account_id in {row.get("account_key"), row.get("connector_account_id")}]
    if len(matches) > 1:
        raise ValueError("账号匹配不唯一，请指定 account_key")
    if matches:
        row = matches[0]
        with account_context(row) as key:
            return _publish_with_credentials(argparse.Namespace(**{**vars(args), "phone": key, "account_id": row["connector_account_id"]}))
    return _publish_with_credentials(args)


def _publish_with_credentials(args: argparse.Namespace) -> dict:
    from publishing.official import publish_official_video
    from publishing.platforms import resolve_platform

    target = {
        "platform": resolve_platform(args.platform).code,
        "file": args.file, "video_url": args.video_url,
        "title": args.title or "", "description": args.description or "",
        "thumbnail_path": args.thumbnail_path or "", "publication_id": args.publication_id or "",
        "youtube_options": {"privacy_status": args.privacy, "category_id": args.category_id,
                            "language": args.language, "made_for_kids": args.made_for_kids},
    }
    account = {"account_id": str(args.account_id).strip(), "account_group": str(args.phone).strip()}
    return publish_official_video(target, account, str(args.publish_at or "").strip() or None)


def main() -> None:
    parser = argparse.ArgumentParser(description="矩媒官方平台发布")
    sub = parser.add_subparsers(dest="command", required=True)

    accounts = sub.add_parser("accounts")
    accounts.add_argument("--group", required=True)

    publish = sub.add_parser("publish")
    publish.add_argument("-p", "--platform", required=True)
    publish.add_argument("--phone", required=True)
    publish.add_argument("--account-id", required=True)
    publish.add_argument("-f", "--file", default="")
    publish.add_argument("--video-url", default="")
    publish.add_argument("--title", default="")
    publish.add_argument("--description", default="")
    publish.add_argument("--publish-at", default="")
    publish.add_argument("--publication-id", default="")
    publish.add_argument("--privacy", default="public")

    publish.add_argument("--category-id", default="24")
    publish.add_argument("--language", default="zh")
    publish.add_argument("--made-for-kids", action="store_true")
    publish.add_argument("--thumbnail-path", default="")

    args = parser.parse_args()
    try:
        if args.command == "accounts":
            _dump(list_platform_accounts(args.group))
            return
        _dump(_publish(args))
    except Exception as exc:
        _dump({"error": str(exc)})
        sys.exit(1)


if __name__ == "__main__":
    main()

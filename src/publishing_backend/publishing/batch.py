"""按发布目标执行视频、头条文章和微头条。"""

from __future__ import annotations

import json
import tempfile
from pathlib import Path

from .accounts import resolve_group_accounts
from .platforms import PlatformSpec, PublishError, resolve_platform
from .runner import run_browser_publish
from .official import publish_official_video
from .schedule import resolve_timings
from .toutiao import normalize_text_publication, publish_text_publication

def _text(value: object) -> str:
    return str(value or "").strip()

def _target_from_item(item: dict, platform: str) -> dict:
    if not isinstance(item, dict):
        raise PublishError("发布条目必须是对象")
    if "content_type" in item or "request_path" in item:
        raise PublishError("请使用 toutiao、toutiao_article、toutiao_micro 发布目标及各自的参数")
    if platform in {"toutiao_article", "toutiao_micro"}:
        return normalize_text_publication(item, platform)
    if any(field in item for field in ("article_path", "text", "image_path", "quote_ai", "first_publish", "sync_micro")):
        raise PublishError("文章与微头条参数不能用于视频发布目标")
    title = _text(item.get("title"))
    if not title:
        raise PublishError("视频缺少 title")
    return {
        "platform": platform,
        "account_key": _text(item.get("account_key")),
        "title": title,
        "description": _text(item.get("description")),
        "file": _text(item.get("file")),
        "thumbnail_path": _text(item.get("thumbnail_path")),
        "portrait_thumbnail_path": _text(item.get("portrait_thumbnail_path")),
        "widescreen_thumbnail_path": _text(item.get("widescreen_thumbnail_path")),
        "ai_chapters": item.get("ai_chapters") is True,
        "declare_original": item.get("declare_original") is True,
        "generate_image_text": item.get("generate_image_text"),
        "system_cover_index": item.get("system_cover_index"),
        "youtube_options": item.get("youtube_options") or {},
        "category": _text(item.get("category")),
        "video_url": _text(item.get("video_url")),
        "tags": _text(item.get("tags")),
        "bt2": _text(item.get("bt2") or item.get("short_title")),
        "publication_id": _text(item.get("publication_id")),
        "creative_statement": _text(item.get("creative_statement") or item.get("creativeStatement")),
        "draft": item.get("draft") is True,
        "sph_product_id": _text(item.get("sph_product_id") or item.get("sphProductId")),
        "client_ref": _text(item.get("client_ref")),
    }

def expand_request(request: dict) -> list[dict]:
    """items × platforms 展开成逐条目标。已经带 targets 时直接使用。"""
    if not isinstance(request, dict):
        raise PublishError("发布请求必须是对象")
    raw_targets = request.get("targets")
    if raw_targets is not None and ("platforms" in request or "items" in request):
        raise PublishError("targets 与 platforms/items 不能同时使用")
    if raw_targets is not None:
        if not isinstance(raw_targets, list) or not raw_targets:
            raise PublishError("targets 至少要有一条")
        targets = []
        for item in raw_targets:
            if not isinstance(item, dict):
                raise PublishError("targets 中的每一项必须是对象")
            targets.append(_target_from_item(item, resolve_platform(item.get("platform")).code))
        return targets
    platforms = request.get("platforms")
    items = request.get("items")
    if not isinstance(platforms, list) or not platforms:
        raise PublishError("platforms 至少要指定一个平台")
    if not isinstance(items, list) or not items:
        raise PublishError("items 至少要有一条内容")
    specs = []
    for name in platforms:
        spec = resolve_platform(name)
        if spec not in specs:
            specs.append(spec)
    targets = []
    for item in items:
        for spec in specs:
            targets.append(_target_from_item(item if isinstance(item, dict) else {}, spec.code))
    return targets

def _check_target(target: dict, spec: PlatformSpec) -> None:
    if spec.code in {"toutiao_article", "toutiao_micro"}:
        return
    if spec.code == "youtube":
        for field in ("privacy_status", "category_id", "language", "made_for_kids"):
            if field not in target["youtube_options"]:
                raise PublishError(f"发布业务必须指定 youtube_options.{field}")
    if (spec.connector == "browser" or spec.code == "youtube") and not target["file"]:
        raise PublishError(f"发布到 {spec.code} 需要本地 file")
    if spec.connector == "official" and spec.code != "youtube" and not target["video_url"]:
        raise PublishError(f"发布到 {spec.code} 需要公网 video_url")
    if spec.code == "wechat_channels" and target["bt2"]:
        length = len(target["bt2"])
        if length < 6 or length > 16:
            raise PublishError(f"视频号短标题须为 6～16 字，当前 {length} 字：{target['title']}")

def _build_browser_video_args(target: dict, account: dict, spec: PlatformSpec, timing: dict) -> list[str]:
    arguments = [
        "-p", spec.cli,
        "-f", target["file"],
        "--title", target["title"],
        "--description", target["description"],
        "--name", target["title"],
        "--phone", account["account_group"],
        "--creative-statement", target["creative_statement"] or "none",
    ]
    if target["declare_original"]:
        arguments.append("--declare-original")
    if target["generate_image_text"] is not None:
        arguments.extend(["--generate-image-text", str(target["generate_image_text"]).lower()])
    if target["system_cover_index"] is not None:
        arguments.extend(["--system-cover-index", str(target["system_cover_index"])])
    if spec.code == 'bilibili':
        if target['widescreen_thumbnail_path']:
            arguments.extend(['--widescreen-cover', target['widescreen_thumbnail_path']])
        if target['category']:
            arguments.extend(['--category', target['category']])
        if target['thumbnail_path']:
            arguments.extend(['--cover', target['thumbnail_path']])
    if spec.code == "douyin":
        if target["ai_chapters"]:
            arguments.append("--ai-chapters")
        if target["thumbnail_path"]:
            arguments.extend(["--cover", target["thumbnail_path"]])
        if target["portrait_thumbnail_path"]:
            arguments.extend(["--portrait-cover", target["portrait_thumbnail_path"]])
    if spec.code == "wechat_channels":
        if target["thumbnail_path"]:
            arguments.extend(["--cover", target["thumbnail_path"]])
        if target["portrait_thumbnail_path"]:
            arguments.extend(["--portrait-cover", target["portrait_thumbnail_path"]])
    if spec.code == "kuaishou":
        ks_cover = target["thumbnail_path"] or target["portrait_thumbnail_path"]
        if ks_cover:
            arguments.extend(["--cover", ks_cover])
    if spec.code == "toutiao" and target["thumbnail_path"]:
        arguments.extend(["--cover", target["thumbnail_path"]])
    if target["tags"]:
        arguments.extend(["--tags", target["tags"]])
    if target["bt2"]:
        arguments.extend(["--bt2", target["bt2"]])
    if timing["cli_publish_at"]:
        arguments.extend(["--publish-at", timing["cli_publish_at"]])
    if target["draft"]:
        arguments.append("--draft")
    if spec.code == "wechat_channels" and target["sph_product_id"]:
        arguments.extend(["--sph-product-id", target["sph_product_id"]])
    return arguments

def _validate_browser_payload(payload: dict, spec: PlatformSpec, timing: dict) -> dict:
    status = str(payload.get("resultStatus") or payload.get("status") or "success")
    if payload.get("status") is False or status in {"needs_attention", "failed", "failure"}:
        raise RuntimeError(f"{spec.label}发布未成功：{payload.get('message') or status}")
    if timing["publish_mode"] == "scheduled" and spec.schedule == "browser_official" and payload.get("officialScheduled") is not True:
        raise RuntimeError(f"{spec.label}未确认平台官方预约成功，不能把应用内定时记为成功")
    return payload

def _publish_browser(target: dict, account: dict, spec: PlatformSpec, timing: dict) -> dict:
    if spec.code == "bilibili" and target["ai_chapters"]:
        raise PublishError("B站不支持智能章节")
    if target["draft"] and timing["publish_mode"] == "scheduled":
        raise PublishError(f"{spec.label}预约发布不能同时保存草稿")
    if spec.code in {"toutiao_article", "toutiao_micro"}:
        return publish_text_publication(target, account, spec, timing)
    arguments = ["publish", *_build_browser_video_args(target, account, spec, timing)]
    payload = run_browser_publish(arguments, runtime_platform=account.get("runtime_platform"))
    return _validate_browser_payload(payload, spec, timing)

def _publish_browser_session_batch(entries: list[tuple[dict, dict, PlatformSpec, dict]]) -> list[dict]:
    """同一账号同一平台的多条视频在单个 Electron 进程内复用同一个浏览器窗口连续发布。"""
    items_args = [_build_browser_video_args(t, a, s, tm) for t, a, s, tm in entries]
    runtime_platform = entries[0][1].get("runtime_platform")
    with tempfile.TemporaryDirectory(prefix="media-publisher-batch-") as tmp_dir:
        manifest_path = Path(tmp_dir) / "manifest.json"
        manifest_path.write_text(json.dumps({"items": items_args}, ensure_ascii=False), encoding="utf-8")
        response = run_browser_publish(["publish-batch", "--manifest", str(manifest_path)], runtime_platform=runtime_platform)
    raw_results = response.get("results") if isinstance(response, dict) else None
    if not isinstance(raw_results, list) or len(raw_results) != len(entries):
        raise RuntimeError(f"批量发布返回结果数量异常：{response}")
    return raw_results

def publish_batch(request: dict, progress=None, *, account_routes: dict | None = None) -> dict:
    """发布 targets，或把 items 发到全部 platforms。单条失败不会中断其余目标。"""
    account_group = str((request or {}).get("account_group") or "").strip()
    if not account_group:
        raise PublishError("account_group 不能为空")
    targets = expand_request(request)
    specs = []
    for target in targets:
        spec = resolve_platform(target["platform"])
        _check_target(target, spec)
        if spec not in specs:
            specs.append(spec)
    timings = resolve_timings(
        specs,
        request.get("publish_mode"),
        request.get("publish_at"),
        request.get("publish_at_by_platform"),
    )
    accounts = account_routes or resolve_group_accounts(account_group, specs)
    expanded = []
    for target in targets:
        if target["account_key"]:
            expanded.append(target)
            continue
        matches = {
            row["account_key"]: row for row in accounts.values()
            if row.get("account_key") and row.get("platform") == target["platform"]
        }
        if matches:
            expanded.extend({**target, "account_key": key} for key in matches)
        else:
            expanded.append(target)
    targets = expanded
    published = []
    failed = []
    total = len(targets)

    # 同一账号同一平台的多条浏览器视频合并为一次 Electron 进程复用浏览器连续发布。
    resolved_rows = []
    browser_groups: dict[tuple[str, str], list[int]] = {}
    for index, target in enumerate(targets):
        spec = resolve_platform(target["platform"])
        timing = timings[spec.code]
        if target["draft"] and timing["publish_mode"] == "scheduled":
            failed.append({
                "platform": spec.code,
                "title": target["title"],
                "client_ref": target["client_ref"],
                "error": f"{spec.label}预约发布不能同时保存草稿",
            })
            resolved_rows.append(None)
            continue
        account = accounts.get(target["account_key"] or spec.code)
        if not account:
            failed.append({"platform": spec.code, "title": target["title"], "client_ref": target["client_ref"],
                           "error": f"请为 {spec.label} 指定唯一的 account_key"})
            resolved_rows.append(None)
            continue
        if account.get("platform") and account["platform"] != spec.code:
            failed.append({"platform": spec.code, "title": target["title"], "client_ref": target["client_ref"],
                           "error": f"账号 {target['account_key']} 不属于 {spec.label}"})
            resolved_rows.append(None)
            continue
        if account.get("error"):
            failed.append({"platform": spec.code, "title": target["title"], "client_ref": target["client_ref"],
                           "error": str(account["error"])})
            resolved_rows.append(None)
            continue
        row = (target, account, spec, timing)
        resolved_rows.append(row)
        if spec.connector != "official" and spec.code not in {"toutiao_article", "toutiao_micro"}:
            if not (spec.code == "bilibili" and target["ai_chapters"]):
                group_key = (spec.code, account["account_group"])
                browser_groups.setdefault(group_key, []).append(index)

    handled_indices: set[int] = set()
    for index, row in enumerate(resolved_rows):
        if row is None or index in handled_indices:
            continue
        target, account, spec, timing = row
        group_key = (spec.code, account["account_group"])
        group_indices = browser_groups.get(group_key, [])
        if len(group_indices) > 1 and index == group_indices[0]:
            handled_indices.update(group_indices)
            group_entries = [resolved_rows[i] for i in group_indices]
            if progress:
                progress(f"正在复用浏览器连续发布 {len(group_entries)} 条：{spec.code}（{account['account_group']}）")
            try:
                batch_payloads = _publish_browser_session_batch(group_entries)
            except Exception as exc:
                for g_target, _, g_spec, _ in group_entries:
                    failed.append({
                        "platform": g_spec.code,
                        "title": g_target["title"],
                        "client_ref": g_target["client_ref"],
                        "error": str(exc),
                    })
                continue
            for (g_target, g_account, g_spec, g_timing), payload in zip(group_entries, batch_payloads):
                try:
                    result = _validate_browser_payload(payload, g_spec, g_timing)
                except Exception as exc:
                    failed.append({
                        "platform": g_spec.code,
                        "title": g_target["title"],
                        "client_ref": g_target["client_ref"],
                        "error": str(exc),
                    })
                    continue
                published.append({
                    "platform": g_spec.code,
                    "title": g_target["title"],
                    "client_ref": g_target["client_ref"],
                    "account_id": g_account["account_id"],
                    "platform_account_id": g_account["platform_account_id"],
                    "account_key": g_account.get("account_key", ""),
                    "publish_mode": g_timing["publish_mode"],
                    "publish_at": g_timing["publish_at"],
                    "result": result,
                })
            continue

        handled_indices.add(index)
        if progress:
            progress(f"正在发布 {index + 1}/{total}：{spec.code} - {target['title']}")
        try:
            if spec.connector == "official":
                result = publish_official_video(target, account, timing["cli_publish_at"])
            else:
                result = _publish_browser(target, account, spec, timing)
        except Exception as exc:
            failed.append({
                "platform": spec.code,
                "title": target["title"],
                "client_ref": target["client_ref"],
                "error": str(exc),
            })
            continue
        published.append({
            "platform": spec.code,
            "title": target["title"],
            "client_ref": target["client_ref"],
            "account_id": account["account_id"],
            "platform_account_id": account["platform_account_id"],
            "account_key": account.get("account_key", ""),
            "publish_mode": timing["publish_mode"],
            "publish_at": timing["publish_at"],
            "result": result,
        })
    if not published and failed:
        status = "failed"
    elif failed:
        status = "partial"
    else:
        status = "success"
    return {
        "status": status,
        "account_group": account_group,
        "publish_timings": timings,
        "published": published,
        "failed": failed,
    }

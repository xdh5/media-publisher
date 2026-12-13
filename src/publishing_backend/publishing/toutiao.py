"""头条文章与微头条的独立参数、素材校验及执行请求。"""

from __future__ import annotations

import json
from pathlib import Path

from .platforms import PublishError
from .runner import run_browser_publish


def normalize_text_publication(item: dict, platform: str) -> dict:
    common = {"platform", "account_key", "client_ref", "output_dir", "quote_ai"}
    specific = {"article_path", "first_publish", "sync_micro"} if platform == "toutiao_article" else {"text", "image_path"}
    unexpected = set(item) - common - specific
    if unexpected:
        raise PublishError(f"{platform} 不接受参数：{'、'.join(sorted(unexpected))}")
    for field in ("output_dir", *specific):
        if field in {"first_publish", "sync_micro"}:
            continue
        if not isinstance(item.get(field), str) or not item[field].strip():
            raise PublishError(f"{platform} 缺少 {field}")
    for field in ("quote_ai", *(["first_publish", "sync_micro"] if platform == "toutiao_article" else [])):
        if not isinstance(item.get(field), bool):
            raise PublishError(f"{platform} 必须指定布尔参数 {field}")
    target = {**item, "platform": platform, "account_key": str(item.get("account_key") or ""),
              "client_ref": str(item.get("client_ref") or ""), "draft": False}
    if platform == "toutiao_article":
        filename = Path(item["article_path"]).expanduser().resolve()
        article = json.loads(filename.read_text(encoding="utf-8"))
        if not str(article.get("title") or "").strip() or not article.get("paragraphs"):
            raise PublishError("文章文件必须包含 title 和非空 paragraphs")
        for paragraph in article["paragraphs"]:
            if not isinstance(paragraph.get("text"), str):
                raise PublishError("文章每段必须包含 text")
            if paragraph.get("image") and not (filename.parent / paragraph["image"]).is_file():
                raise PublishError(f"文章插图不存在：{paragraph['image']}")
        target.update(article_path=str(filename), title=article["title"])
    else:
        image = Path(item["image_path"]).expanduser().resolve()
        if not image.is_file():
            raise PublishError(f"微头条图片不存在：{image}")
        target.update(image_path=str(image), title=item["text"].strip().splitlines()[0][:80])
    return target


def publish_text_publication(target: dict, account: dict, spec, timing: dict) -> dict:
    output = Path(target["output_dir"]).expanduser().resolve()
    output.mkdir(parents=True, exist_ok=True)
    kind = "article" if spec.code == "toutiao_article" else "micro"
    payload = {
        "title": target["title"],
        "output_dir": str(output), "publish_options": {"quote_ai": target["quote_ai"]},
    }
    if kind == "article":
        payload["toutiao_article_path"] = target["article_path"]
        payload["publish_options"].update(first_publish=target["first_publish"], sync_micro=target["sync_micro"])
    else:
        payload.update(micro_text=target["text"], micro_image_path=target["image_path"])
    filename = output / f"{spec.code}-request.json"
    filename.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    arguments = [f"publish-toutiao-{kind}", "--phone", account["account_group"], "--file", str(filename)]
    if timing["cli_publish_at"]:
        arguments.extend(["--publish-at", timing["cli_publish_at"]])
    result = run_browser_publish(arguments, runtime_platform=account.get("runtime_platform"))
    if result.get("status") is not True:
        raise PublishError(result.get("message") or f"{spec.label}发布未成功")
    if timing["publish_mode"] == "scheduled" and result.get("officialScheduled") is not True:
        raise PublishError(f"{spec.label}未确认官方预约成功")
    return result

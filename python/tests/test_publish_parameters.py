"""独立安装后的发布参数验收；外部发布边界使用替身，不产生真实作品。"""

import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from datetime import datetime, timedelta
from pathlib import Path
from unittest.mock import patch

from publishing.batch import publish_batch
from publishing.platforms import PublishError


class PublishParametersTest(unittest.TestCase):
    """从公开批次入口检查平台路由、参数传递和失败结果。"""

    def setUp(self):
        self.item = {
            "file": "素材目录/测试 视频.mp4", "title": "中文标题", "description": "中文描述",
            "tags": "知识 成长", "thumbnail_path": "封面/横图.png",
            "portrait_thumbnail_path": "封面/竖图.png", "widescreen_thumbnail_path": "封面/宽图.png",
            "creative_statement": "none", "publication_id": "独立验收", "client_ref": "验收条目",
        }
        self.future = (datetime.now().astimezone() + timedelta(days=2)).replace(microsecond=0).isoformat()

    def request(self, platform, **item):
        return {"account_group": "demo", "platforms": [platform], "items": [{**self.item, **item}],
                "publish_mode": "immediate", "publish_at": "now"}

    def run_batch(self, request):
        routes = {p: {"account_id": "demo-id", "platform_account_id": "platform-id", "account_group": "demo"}
                  for p in request["platforms"]}
        return publish_batch(request, account_routes=routes)

    def test_browser_common_parameters(self):
        for platform, code in [("douyin", "dy"), ("bilibili", "blbl"), ("kuaishou", "ks"),
                               ("toutiao", "tt"), ("wechat_channels", "sph")]:
            with self.subTest(platform=platform), patch("publishing.batch.run_browser_publish", return_value={"status": True}) as call:
                result = self.run_batch(self.request(platform))
                self.assertEqual(result["status"], "success")
                args = call.call_args.args[0]
                for flag, value in {"-p": code, "-f": self.item["file"], "--title": self.item["title"],
                                    "--description": self.item["description"], "--tags": self.item["tags"],
                                    "--phone": "demo", "--creative-statement": "none", "--cover": self.item["thumbnail_path"]}.items():
                    self.assertEqual(args[args.index(flag) + 1], value)
                self.assertNotIn("--publish-at", args)
                self.assertEqual(result["published"][0]["client_ref"], "验收条目")

    def test_browser_special_parameters(self):
        cases = [
            ("douyin", {"ai_chapters": True}, {"--portrait-cover": "封面/竖图.png"}, ["--ai-chapters"]),
            ("bilibili", {"category": "知识"}, {"--category": "知识", "--widescreen-cover": "封面/宽图.png"}, []),
            ("wechat_channels", {"bt2": "这是六个汉字", "sph_product_id": "123", "declare_original": True},
             {"--bt2": "这是六个汉字", "--sph-product-id": "123", "--portrait-cover": "封面/竖图.png"}, ["--declare-original"]),
            ("kuaishou", {"generate_image_text": False, "system_cover_index": 0, "draft": True},
             {"--generate-image-text": "false", "--system-cover-index": "0"}, ["--draft"]),
        ]
        for platform, item, values, flags in cases:
            with self.subTest(platform=platform), patch("publishing.batch.run_browser_publish", return_value={"status": True}) as call:
                self.assertEqual(self.run_batch(self.request(platform, **item))["status"], "success")
                args = call.call_args.args[0]
                for flag, value in values.items():
                    self.assertEqual(args[args.index(flag) + 1], value)
                for flag in flags:
                    self.assertIn(flag, args)

    def test_scheduled_browser_requires_platform_confirmation(self):
        for platform in ("douyin", "bilibili", "kuaishou", "toutiao", "wechat_channels"):
            request = self.request(platform)
            request.update(publish_mode="scheduled", publish_at=self.future)
            for confirmed in (True, False):
                with self.subTest(platform=platform, confirmed=confirmed), patch("publishing.batch.run_browser_publish", return_value={"status": True, "officialScheduled": confirmed}) as call:
                    result = self.run_batch(request)
                    self.assertEqual(result["status"], "success" if confirmed else "failed")
                    self.assertIn("--publish-at", call.call_args.args[0])

    def test_invalid_parameters_do_not_publish(self):
        cases = [("douyin", {"file": ""}), ("youtube", {}), ("tiktok", {}),
                 ("instagram", {}), ("facebook", {}), ("wechat_channels", {"bt2": "短"})]
        for platform, item in cases:
            with self.subTest(platform=platform), patch("publishing.batch.run_browser_publish") as call:
                with self.assertRaises(PublishError):
                    self.run_batch(self.request(platform, **item))
                call.assert_not_called()

    def test_rejected_combinations_do_not_publish(self):
        for platform, item, scheduled in [("bilibili", {"ai_chapters": True}, False), ("douyin", {"draft": True}, True)]:
            request = self.request(platform, **item)
            if scheduled:
                request.update(publish_mode="scheduled", publish_at=self.future)
            with self.subTest(platform=platform), patch("publishing.batch.run_browser_publish") as call:
                self.assertEqual(self.run_batch(request)["status"], "failed")
                call.assert_not_called()

    def test_toutiao_article_and_micro(self):
        for kind in ("article", "micro"):
            with self.subTest(kind=kind), patch("publishing.batch.run_browser_publish", return_value={"status": True}) as call:
                self.assertEqual(self.run_batch(self.request("toutiao", content_type=kind, request_path="请求.json"))["status"], "success")
                self.assertEqual(call.call_args.args[0], [f"publish-toutiao-{kind}", "--phone", "demo", "--file", "请求.json"])

    def test_official_parameters(self):
        options = {"privacy_status": "private", "category_id": "27", "language": "zh", "made_for_kids": False}
        for platform in ("youtube", "tiktok", "instagram", "facebook"):
            module = f"platform_api.{platform}.publish_to_{platform}"
            with self.subTest(platform=platform), patch(f"{module}.publish_to_{platform}", return_value={"id": "作品编号"}) as call:
                request = self.request(platform, video_url="https://example.com/video.mp4", youtube_options=options)
                request.update(publish_mode="scheduled", publish_at=self.future)
                self.assertEqual(self.run_batch(request)["status"], "success")
                self.assertEqual(call.call_args.kwargs["publish_at"], self.future)
                self.assertEqual(call.call_args.args[0], "demo-id")
                self.assertEqual(call.call_args.args[1], self.item["file"] if platform == "youtube" else "https://example.com/video.mp4")
                if platform == "youtube":
                    for key, value in {**options, "publication_id": "独立验收", "thumbnail_path": self.item["thumbnail_path"], "description": "中文描述"}.items():
                        self.assertEqual(call.call_args.kwargs[key], value)
                else:
                    self.assertEqual(call.call_args.args[2], "中文描述")

    def test_account_configuration_without_existing_data(self):
        with tempfile.TemporaryDirectory(prefix="publisher-账号-") as directory:
            code = "from platform_api.account_registry import save_registry; import json; print(json.dumps(save_registry({'groups':[{'code':'demo','name':'demo'}], 'members':[]})))"
            env = {key: value for key, value in os.environ.items() if not key.startswith(("MEDIA_", "PUBLISHING_", "PYTHON"))}
            result = subprocess.run([sys.executable, "-I", "-c", code], cwd=directory, env=env, capture_output=True, text=True)
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertEqual(json.loads(result.stdout), {"groups": 1, "members": 0})
            self.assertTrue((Path(directory) / "data" / "accounts.json").is_file())

    def test_generated_arguments_are_accepted_by_real_cli_parser(self):
        root = Path(__file__).resolve().parents[2]
        temporary = tempfile.TemporaryDirectory(prefix="publisher-cli-")
        self.addCleanup(temporary.cleanup)
        module_root = Path(temporary.name)
        shutil.copytree(root / "src", module_root / "src")
        (module_root / "package.json").write_text('{"type":"module"}', encoding="utf-8")
        parser_url = (module_root / "src/main/cli/parsePublishArgs.js").as_uri()
        script = f"import {{parsePublishArgs}} from {json.dumps(parser_url)}; console.log(JSON.stringify(parsePublishArgs(JSON.parse(process.argv[1]))));"
        for platform in ("douyin", "bilibili", "kuaishou", "toutiao", "wechat_channels"):
            with self.subTest(platform=platform), patch("publishing.batch.run_browser_publish", return_value={"status": True}) as call:
                self.run_batch(self.request(platform))
                args = call.call_args.args[0][1:]
                parsed = subprocess.run(["node", "--input-type=module", "-e", script, json.dumps(args)],
                                        cwd=root, capture_output=True, text=True, encoding="utf-8")
                self.assertEqual(parsed.returncode, 0, parsed.stderr)
                result = json.loads(parsed.stdout)
                self.assertTrue(result["ok"], result)
                self.assertEqual(result["value"]["title"], self.item["title"])

    def test_account_key_routes_to_selected_account(self):
        request = self.request("douyin", account_key="second")
        routes = {"first": {"account_key": "first", "platform": "douyin", "account_group": "first"},
                  "second": {"account_key": "second", "platform": "douyin", "account_group": "second",
                             "account_id": "second-id", "platform_account_id": "second-platform"}}
        with patch("publishing.batch.run_browser_publish", return_value={"status": True}) as call:
            result = publish_batch(request, account_routes=routes)
            self.assertEqual(result["status"], "success")
            args = call.call_args.args[0]
            self.assertEqual(args[args.index("--phone") + 1], "second")
            self.assertEqual(result["published"][0]["account_key"], "second")

    def test_platform_time_overrides_and_partial_failure(self):
        request = self.request("douyin")
        request["platforms"] = ["douyin", "bilibili"]
        request["publish_at_by_platform"] = {"bilibili": self.future}
        with patch("publishing.batch.run_browser_publish", side_effect=[{"status": True}, {"status": False, "message": "平台拒绝"}]) as call:
            result = self.run_batch(request)
            self.assertEqual(result["status"], "partial")
            self.assertEqual(len(result["published"]), 1)
            self.assertEqual(len(result["failed"]), 1)
            self.assertNotIn("--publish-at", call.call_args_list[0].args[0])
            self.assertIn("--publish-at", call.call_args_list[1].args[0])


if __name__ == "__main__":
    unittest.main()

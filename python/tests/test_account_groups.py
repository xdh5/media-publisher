"""账号组配置、路由和凭据隔离回归；不连接平台、不读取用户凭据。"""

import json
import os
import subprocess
import sys
import tempfile
import threading
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from unittest.mock import patch
from urllib.parse import quote

from platform_api import account_registry
from publishing import accounts
from publishing.platforms import PublishError, resolve_platform


class AccountGroupsTest(unittest.TestCase):
    """每个场景使用独立目录，账号和密钥均为本轮合成数据。"""

    def setUp(self):
        temporary = tempfile.TemporaryDirectory(prefix="publisher-account-groups-")
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        clean_env = {key: value for key, value in os.environ.items()
                     if not key.startswith(("MEDIA_", "PUBLISHING_", "PYTHON", "ZERNIO", "YOUTUBE_OAUTH"))
                     and not any(mark in key for mark in ("_YOUTUBE_", "_TIKTOK_", "_INSTAGRAM_", "_FACEBOOK_"))
                     and key != "zernio_api_key_meta"}
        clean_env["MEDIA_PUBLISHER_DIR"] = str(self.root)
        self.enterContext(patch.dict(os.environ, clean_env, clear=True))
        self.enterContext(patch.object(account_registry, "DATA_ROOT", self.root / "data"))

    def save(self, names=("alpha", "beta"), members=None):
        return account_registry.save_registry({
            "groups": [{"code": name, "name": name} for name in names],
            "members": members or [],
        })

    def partition(self, group, platform):
        directory = self.root / "data" / group / "Partitions" / quote(group + platform, safe="")
        directory.mkdir(parents=True, exist_ok=True)
        return directory

    def member(self, group, platform="tiktok", key=None):
        return {"group_code": group, "platform": platform, "account_key": key or group + "_account",
                "connector_account_id": group + "_connector", "platform_account_id": group + "_platform",
                "credential_ref": group + "_credential"}

    def test_empty_environment_has_no_groups_or_credentials(self):
        self.assertEqual(accounts.list_account_groups(), [])
        self.assertEqual(account_registry.registry(), {"groups": [], "members": []})
        with self.assertRaisesRegex(ValueError, "缺少发布凭据"):
            account_registry.credential("old_credential")

    def test_add_switch_and_reload_in_new_process(self):
        self.save(("alpha",))
        self.save()
        for name in ("alpha", "beta", "alpha"):
            self.assertEqual(accounts.list_account_groups(name)[0]["account_group"], name)
        result = subprocess.run([sys.executable, "-I", "-m", "publishing", "groups"],
                                env=os.environ.copy(), cwd=self.root, capture_output=True, text=True, encoding="utf-8")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(json.loads(result.stdout), ["alpha", "beta"])

    def test_configuration_is_full_replacement(self):
        self.save()
        self.partition("alpha", "视频号")
        self.save(("beta",))
        self.assertEqual(accounts.list_data_groups(), ["beta"])
        with self.assertRaisesRegex(PublishError, "未配置"):
            accounts.require_group("alpha")

    def test_disabled_group_cannot_be_restored_by_session_directory(self):
        self.save()
        self.partition("alpha", "视频号")
        configured = account_registry.registry()
        configured["groups"][0]["enabled"] = False
        account_registry.save_registry(configured)
        self.assertEqual(accounts.list_data_groups(), ["beta"])
        with self.assertRaisesRegex(PublishError, "已停用"):
            accounts.list_account_groups("alpha")
        self.save()
        self.assertEqual(accounts.list_account_groups("alpha", "wechat_channels")[0]["accounts"][0]["partition"],
                         "persist:alpha视频号")

    def test_empty_catalog_does_not_inherit_disk_sessions_or_environment(self):
        self.partition("legacy", "抖音")
        os.environ["LEGACY_YOUTUBE_CHANNEL_ID"] = "old_channel"
        self.save(())
        self.assertEqual(accounts.list_account_groups(), [])
        with self.assertRaises(PublishError):
            accounts.require_group("legacy")

    def test_invalid_configuration_preserves_previous_catalog(self):
        self.save()
        path = self.root / "data/accounts.json"
        previous = path.read_bytes()
        valid = account_registry.registry()
        invalid = [
            {"groups": [{"code": "x", "name": name}], "members": []}
            for name in ("", "UPPER", "中文", "../escape", "alpha-beta", "a" * 65)
        ]
        invalid.extend([
            {"groups": [{"code": "a", "name": "alpha"}, {"code": "b", "name": "alpha"}], "members": []},
            {"groups": [{"code": "same", "name": "alpha"}, {"code": "same", "name": "beta"}], "members": []},
            {"groups": [{"code": "", "name": "alpha"}], "members": []},
            {**valid, "members": [self.member("missing")]},
            {**valid, "members": [self.member("alpha", key="same"), self.member("beta", key="same")]},
            {**valid, "members": [self.member("alpha", key="../escape")]},
            {**valid, "members": [self.member("alpha", platform="unknown")]},
            {"groups": {}, "members": []}, {"groups": [], "members": {}},
        ])
        for value in invalid:
            with self.subTest(value=value), self.assertRaises((ValueError, PublishError)):
                account_registry.save_registry(value)
            self.assertEqual(path.read_bytes(), previous)

    def test_catalog_does_not_store_inline_credentials(self):
        account_registry.save_registry({"groups": [{"code": "alpha", "name": "alpha", "api_key": "secret"}],
                                        "members": [{**self.member("alpha"), "refresh_token": "secret"}]})
        self.assertNotIn("secret", (self.root / "data/accounts.json").read_text())

    def test_browser_platforms_are_discovered_only_in_selected_group(self):
        self.save()
        for name in ("抖音", "快手", "视频号", "哔哩哔哩", "头条"):
            self.partition("alpha", name)
        self.partition("alpha", "beta抖音")
        expected = {"douyin", "kuaishou", "wechat_channels", "bilibili", "toutiao", "toutiao_article", "toutiao_micro"}
        rows = accounts.list_account_groups("alpha")[0]["accounts"]
        self.assertEqual({row["platform"] for row in rows}, expected)
        self.assertEqual(accounts.list_account_groups("beta")[0]["accounts"], [])
        for platform in expected:
            filtered = accounts.list_account_groups("alpha", platform)[0]["accounts"]
            self.assertEqual(len(filtered), 1)
            self.assertEqual(filtered[0]["account_group"], "alpha")
        self.assertEqual(len({row["partition"] for row in rows if row["platform"].startswith("toutiao")}), 1)

    def test_browser_directory_is_not_proof_of_login(self):
        self.save()
        self.partition("alpha", "视频号")
        row = accounts.list_account_groups("alpha")[0]["accounts"][0]
        self.assertNotIn("loggedIn", row)
        self.assertNotIn("login_status", row)

    def test_official_accounts_cannot_cross_groups(self):
        self.save(members=[self.member("alpha"), self.member("beta")])
        for name in ("alpha", "beta"):
            row = accounts.list_account_groups(name, "tiktok")[0]["accounts"][0]
            self.assertEqual(row["account_key"], name + "_account")
            self.assertIn("缺少发布凭据", row["error"])

    def test_disabled_member_does_not_disable_other_members(self):
        self.save(members=[{**self.member("alpha"), "enabled": False}, self.member("alpha", key="other")])
        rows = accounts.list_account_groups("alpha", "tiktok")[0]["accounts"]
        self.assertEqual([row["account_key"] for row in rows], ["other"])

    def test_multiple_accounts_require_explicit_account_key(self):
        self.save(members=[self.member("alpha"), self.member("alpha", key="second")])
        routes = accounts.resolve_group_accounts("alpha", [resolve_platform("tiktok")])
        self.assertNotIn("tiktok", routes)
        self.assertEqual(set(routes), {"alpha_account", "second"})

    def test_missing_platform_returns_route_error(self):
        self.save()
        routes = accounts.resolve_group_accounts("alpha", [resolve_platform("douyin")])
        self.assertIn("缺少", routes["douyin"]["error"])

    def test_platform_filter_does_not_verify_unselected_official_accounts(self):
        self.save(members=[self.member("alpha")])
        self.partition("alpha", "视频号")
        with patch.object(account_registry, "verify_account") as verify:
            accounts.list_account_groups("alpha", "wechat_channels")
        verify.assert_not_called()

    def credentials(self):
        os.environ["PUBLISHING_CREDENTIALS_JSON"] = json.dumps({
            name + "_credential": {"api_key": name + "_key", "client_id": name, "refresh_token": name + "_token"}
            for name in ("alpha", "beta")})

    def test_nested_credentials_restore_even_when_operation_fails(self):
        self.credentials()
        os.environ["ZERNIO_API_KEY"] = "ambient_key"
        with account_registry.account_context(self.member("alpha")):
            self.assertEqual(account_registry.env_value("ZERNIO_API_KEY"), "alpha_key")
            with self.assertRaises(RuntimeError):
                with account_registry.account_context(self.member("beta", "youtube")):
                    self.assertEqual(account_registry.env_value("ZERNIO_API_KEY"), "")
                    self.assertEqual(account_registry.env_value("YOUTUBE_OAUTH_CLIENT_ID"), "beta")
                    raise RuntimeError("模拟平台调用失败")
            self.assertEqual(account_registry.env_value("ZERNIO_API_KEY"), "alpha_key")
        self.assertEqual(account_registry.env_value("ZERNIO_API_KEY"), "ambient_key")

    def test_parallel_account_credentials_do_not_leak(self):
        self.credentials()
        barrier = threading.Barrier(2)

        def read(name):
            with account_registry.account_context(self.member(name)):
                barrier.wait(timeout=5)
                return account_registry.env_value("ZERNIO_API_KEY")

        with ThreadPoolExecutor(max_workers=2) as executor:
            futures = [executor.submit(read, name) for name in ("alpha", "beta")]
            self.assertEqual([future.result(timeout=10) for future in futures], ["alpha_key", "beta_key"])
        self.assertEqual(account_registry.env_value("ZERNIO_API_KEY"), "")

    def test_authorized_account_identity_must_match_route(self):
        self.credentials()
        member = self.member("alpha")
        for platform_id, accepted in (("alpha_platform", True), ("other_platform", False)):
            with self.subTest(platform_id=platform_id), patch("platform_api.accounts.list_platform_accounts", return_value=[
                {"account_id": "alpha_connector", "platform_account_id": platform_id}
            ]):
                if accepted:
                    self.assertEqual(account_registry.verify_account(member)["login_status"], "connected")
                else:
                    with self.assertRaisesRegex(ValueError, "不一致"):
                        account_registry.verify_account(member)


if __name__ == "__main__":
    unittest.main()

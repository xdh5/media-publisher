<div align="center">

# 👥 账号与登录

**把账号分好组，登录一次，按需切换。**

[🏠 项目首页](../README.md) · [💻 开始发布](cli.md) · [🤖 通过 MCP 操作](mcp.md)

</div>

---

## 🗂️ 创建账号组

在仓库内新建 `data/accounts.json`：

```json
{
  "groups": [
    {"code": "daily", "name": "daily"},
    {"code": "brand", "name": "brand"}
  ],
  "members": []
}
```

| 字段 | 怎么填 |
| --- | --- |
| `code` | 组的唯一代码，成员通过 `group_code` 归属到它 |
| `name` | 登录和发布时选择的账号组；小写字母开头，只用字母、数字或下划线，最长 64 位 |
| `enabled` | 可选，默认启用；设为 `false` 停用该组 |
| `members` | 官方接口账号配置；仅使用扫码账号时可为空 |

新增组时保留原有配置。停用或移除后，残留的会话目录不会让该组重新出现在账号列表；重新加入同名组会继续使用自身已有会话。

查看和切换组：

```sh
python -m publishing groups
python -m publishing accounts --group daily
python -m publishing accounts --group brand
```

CLI 通过 `--phone` 选择组，MCP 通过 `account_group` 选择组。

## 📱 国内平台扫码

```sh
npx electron . -- cli login -p dy --phone daily --save-qr-png ./login.png
```

使用对应 App 扫描 `login.png`；视频号使用微信。换平台时替换 `-p`，换账号组时替换 `--phone`。

| 平台 | 抖音 | B站 | 快手 | 视频号 | 头条 |
| --- | --- | --- | --- | --- | --- |
| 登录平台码 | `dy` | `blbl` | `ks` | `sph` | `tt` |

头条视频、文章和微头条共用一个头条登录。登录状态保存在 `data/<账号组>/Partitions/`，后续使用同一组会继续使用已有会话。

<details>
<summary><b>展开登录参数</b></summary>

| 参数 | 用途 |
| --- | --- |
| `-p`、`--platform` | 登录平台 |
| `--phone` | 账号组 |
| `--save-qr-png 路径` | 保存二维码图片 |
| `--timeout-sec 秒数` | 最长等待时间，默认 900 秒 |
| `--force` | 刷新旧会话并重新登录 |
| `--partition` | 完整会话分区，仍须指定所属账号组 |
| `--show`、`--hide` | 请求显示或隐藏窗口，支持情况由平台决定 |
| `--puppeteer-headless` | 抖音使用系统 Chrome/Chromium 无头登录 |
| `--no-terminal-qr` | 不在终端输出二维码，需配合无头模式及图片保存 |
| `--client-secret 文件` | Google OAuth 客户端 JSON |
| `--api-key 密钥` | Zernio API Key |
| `--profile ID` | 有多个 Zernio profile 时指定 |

</details>

## 🌐 海外平台授权

### YouTube

先完成 [Google OAuth 配置](../src/publishing_backend/platform_api/youtube/google-oauth-client.md)，再执行：

```sh
npx electron . -- cli login -p youtube --phone daily --client-secret ./data/google-oauth-client.json
```

在打开的系统浏览器中登录 Google，选择目标频道并完成授权。

### TikTok · Instagram · Facebook

使用自己的 Zernio API Key，选择要登录的平台：

```sh
npx electron . -- cli login -p tiktok --phone daily --api-key "你的Zernio密钥"
npx electron . -- cli login -p instagram --phone daily --api-key "你的Zernio密钥"
npx electron . -- cli login -p facebook --phone daily --api-key "你的Zernio密钥"
```

登录写入的官方凭据保存在 `data/<账号组>/.env`。

## 🔍 发布前预检

浏览器平台同时核实客户端身份响应与真实发布页；官方平台核实实际授权。可只检查本次使用的账号：

```sh
npx electron . -- cli accounts --phone daily --platforms dy,blbl,sph --json
npx electron . -- cli accounts --phone daily --platform toutiao_article --json
npx electron . -- cli accounts --phone daily --platform toutiao_micro --json
npx electron . -- cli accounts --phone daily --official --json
```

| 返回状态 | 含义 |
| --- | --- |
| `connected` | 浏览器账号的身份和发布页均通过 |
| `login_required` | 需要重新扫码登录 |
| `error` | 页面、网络或检查异常，查看返回原因 |

浏览器结果的 `checks.identity` 和 `checks.publishPage` 分别给出两项检查详情。账号目录存在不代表已登录。

查询支持 `--platform`、逗号分隔的 `--platforms`、`--official`、`--logged-in`、`--logged-out` 和 `--json`。单平台、多平台、官方账号查询三种模式互斥；已登录和未登录过滤互斥。

## 🔑 手动配置官方账号

需要在同平台绑定多个账号时，在 `members` 中填入账号和凭据引用：

```json
{
  "groups": [{"code": "daily", "name": "daily"}],
  "members": [
    {
      "group_code": "daily",
      "platform": "youtube",
      "account_key": "daily_youtube",
      "connector_account_id": "频道ID",
      "platform_account_id": "频道ID",
      "credential_ref": "google",
      "enabled": true
    }
  ]
}
```

`account_key` 是唯一账号标识，命名规则与组名相同。同一平台有多个账号时，发布和取消操作使用它明确指定目标。成员的 `enabled=false` 只停用该成员。

凭据正文单独写入 `data/credentials.json`：

```json
{
  "google": {"client_id": "客户端ID", "client_secret": "客户端密钥", "refresh_token": "刷新令牌"},
  "social": {"api_key": "Zernio密钥"}
}
```

`credential_ref` 对应这里的键。Zernio 账号的 `connector_account_id` 填 Zernio 账号 ID，`platform_account_id` 填对应的平台账号 ID。更多运行配置见 [环境变量](cli.md#-环境变量)。

## 🐧 Linux 与容器

浏览器登录和发布需要显示环境，可使用 Xvfb；容器以 root 执行时使用 `npx electron --no-sandbox . -- cli ...`。将仓库内的 `data/` 挂载到持久化目录，保存账号配置与会话。

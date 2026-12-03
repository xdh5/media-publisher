<div align="center">

# 🚀 Media Publisher

### 一份内容，多平台发布。

视频 · 头条文章 · 微头条 ｜ 多账号组 ｜ 预约发布 ｜ CLI & MCP

[![回归检查](https://github.com/xdh5/media-publisher/actions/workflows/account-group-regression.yml/badge.svg)](https://github.com/xdh5/media-publisher/actions/workflows/account-group-regression.yml)
[![Node.js](https://img.shields.io/badge/Node.js-20%2B-339933?logo=nodedotjs&logoColor=white)](https://nodejs.org/)
[![Python](https://img.shields.io/badge/Python-3.10%2B-3776AB?logo=python&logoColor=white)](https://www.python.org/)
[![开源协议](https://img.shields.io/badge/License-GPL--2.0-blue)](LICENSE)

**[✨ 核心能力](#-核心能力) · [🌏 支持平台](#-支持平台) · [🚀 快速开始](#-快速开始) · [🤖 MCP 接入](#-mcp-接入) · [📖 使用文档](#-使用文档)**

</div>

---

## ✨ 核心能力

| 你要做的事 | Publisher 帮你完成 |
| --- | --- |
| 🎬 把视频发到多个平台 | 一次提交多条内容，按目标平台分别发布 |
| 🗓️ 提前安排内容 | 设置平台预约时间，查看每条任务结果 |
| 👥 管理多个账号 | 按账号组组织账号，分别保存登录会话和授权 |
| 📱 登录国内平台 | 获取二维码，用对应 App 扫码登录 |
| 🔍 发布前确认登录 | 检查账号身份和真实发布页，确认可用后上传 |
| 📝 发布头条图文 | 头条视频、文章、微头条，三个独立发布入口 |
| 🤖 交给 AI 助手操作 | 通过 MCP 配置账号、登录、预检、发布和查询进度 |
| ↩️ 取消海外预约 | 按账号和作品取消 YouTube、TikTok、Instagram、Facebook 预约 |

```mermaid
flowchart LR
    A[选择账号组] --> B[选择平台与内容]
    B --> C[检查登录状态]
    C --> D{是否需要登录}
    D -- 是 --> E[扫码或浏览器授权]
    E --> C
    D -- 否 --> F[立即发布或预约发布]
    F --> G[查看各平台结果]
```

## 🌏 支持平台

| 平台 | 内容 | 登录方式 | 预约发布 | 取消预约 |
| --- | --- | --- | :---: | :---: |
| 🎵 抖音 | 视频 | 扫码 | ✅ | — |
| 📺 B站 | 视频 | 扫码 | ✅ | — |
| ⚡ 快手 | 视频 | 扫码 | ✅ | — |
| 💬 视频号 | 视频 | 微信扫码 | ✅ | — |
| 📰 头条 | 视频、文章 | 扫码 | ✅ | — |
| ✍️ 微头条 | 正文、配图 | 共用头条登录 | — | — |
| ▶️ YouTube | 视频 | Google 官方授权 | ✅ | ✅ |
| 🎶 TikTok | 视频 | Zernio 授权 | ✅ | ✅ |
| 📸 Instagram | 视频 | Zernio 授权 | ✅ | ✅ |
| 🌐 Facebook | 视频 | Zernio 授权 | ✅ | ✅ |

## 🚀 快速开始

### ① 安装

准备 **Node.js 20 以上**和 **Python 3.10 以上**，然后执行：

```sh
git clone --recurse-submodules https://github.com/xdh5/media-publisher.git
cd media-publisher
npm install
npm run build:dir
python -m pip install ./python
```

### ② 创建账号组

新建 `data/accounts.json`，例如分别管理日常账号和品牌账号：

```json
{
  "groups": [
    {"code": "daily", "name": "daily"},
    {"code": "brand", "name": "brand"}
  ],
  "members": []
}
```

账号组名称使用小写字母开头的字母、数字或下划线。后续命令通过 `--phone` 选择账号组；新增组时保留原有组配置。

### ③ 扫码登录

以日常账号组的抖音为例，二维码会保存为 `login.png`：

```sh
npx electron . -- cli login -p dy --phone daily --save-qr-png ./login.png
```

换一个平台，只需替换 `-p`；换一组账号，只需替换 `--phone`。

| 平台 | 抖音 | B站 | 快手 | 视频号 | 头条 |
| --- | --- | --- | --- | --- | --- |
| `-p` | `dy` | `blbl` | `ks` | `sph` | `tt` |

登录后，检查本次要使用的平台：

```sh
npx electron . -- cli accounts --phone daily --platforms dy,blbl --json
```

### ④ 发布第一条视频

```sh
npx electron . -- cli publish -p dy --phone daily --file ./video.mp4 --title "今天的视频" --tags "生活 分享"
```

封面、描述、视频号短标题、B站分区、原创声明等参数，见 [CLI 使用手册](docs/cli.md)。

## 🗓️ 预约与批量发布

把 `--publish-at` 加到发布命令中，即可设置预约时间：

```sh
npx electron . -- cli publish -p dy --phone daily --file ./video.mp4 --title "明天见" --publish-at "2026-12-10 18:00:00"
```

通过 MCP 的 `start_publish`，可以把同一份内容发到多个平台。下面的请求将一条视频发布到抖音、B站和视频号：

```json
{
  "account_group": "daily",
  "platforms": ["douyin", "bilibili", "wechat_channels"],
  "publish_mode": "immediate",
  "publish_at": "now",
  "items": [
    {
      "file": "D:/素材/视频.mp4",
      "title": "今天的视频",
      "description": "这次想和你分享的内容",
      "tags": "生活 分享"
    }
  ]
}
```

返回任务后，使用 `poll_task` 查看进度和各平台结果。多条内容放入 `items`；不同类型内容混合发布使用 `targets`，详见 [MCP 使用手册](docs/mcp.md)。

## 📝 头条文章与微头条

一个头条账号，三个发布目标：

| 发布目标 | `platform` | 主要内容参数 |
| --- | --- | --- |
| 🎬 头条视频 | `toutiao` | `file`、`title`、`description` |
| 📰 头条文章 | `toutiao_article` | `article_path` |
| ✍️ 微头条 | `toutiao_micro` | `text`、`image_path` |

三个目标共用同一组头条登录，各自检查对应的发布页。文章支持段落和插图，微头条支持正文与单张配图。

完整内容格式和发布示例见 [头条发布参数](docs/cli.md)。

## 🌐 海外平台登录

### YouTube

先按 [Google OAuth 配置指南](python/platform_api/youtube/google-oauth-client.md)准备客户端 JSON，再打开浏览器完成授权：

```sh
npx electron . -- cli login -p youtube --phone daily --client-secret ./data/google-oauth-client.json
```

### TikTok · Instagram · Facebook

使用自己的 **Zernio API Key** 登录目标平台：

```sh
npx electron . -- cli login -p tiktok --phone daily --api-key "你的Zernio密钥"
npx electron . -- cli login -p instagram --phone daily --api-key "你的Zernio密钥"
npx electron . -- cli login -p facebook --phone daily --api-key "你的Zernio密钥"
```

发布及取消预约参数见 [CLI 使用手册](docs/cli.md)。YouTube 取消预约后保留私密视频；TikTok、Instagram、Facebook 删除对应的 Zernio 预约帖子。

## 🤖 MCP 接入

在仓库根目录构建 MCP：

```sh
npm --prefix mcp install
npm --prefix mcp run build
```

在支持 MCP 的客户端中添加以下配置，将路径替换为自己的 Publisher 安装目录：

```json
{
  "mcpServers": {
    "media-publisher": {
      "command": "node",
      "args": ["D:/tools/media-publisher/mcp/dist/index.js"],
      "env": {
        "MEDIA_PUBLISHER_DIR": "D:/tools/media-publisher",
        "MEDIA_PUBLISHER_PYTHON": "python"
      }
    }
  }
}
```

连接后，AI 助手可以使用这些工具：

| 工具 | 用途 |
| --- | --- |
| `configure_accounts` | 保存账号组和账号配置 |
| `list_accounts` | 查询账号组及平台账号 |
| `login` / `login_status` | 获取登录二维码或授权入口，查询登录结果 |
| `start_account_check` | 检查指定账号和发布页是否可用 |
| `start_publish` | 发起立即发布或预约任务 |
| `start_cancel` | 取消指定海外作品的预约 |
| `poll_task` | 查询预检、发布、取消任务的进度与结果 |

## ❓ 常见问题

<details>
<summary><b>账号登录后，下次还要重新扫码吗？</b></summary>

登录状态保存在 `data/<账号组>` 下。下次使用同一账号组时会继续使用已有会话；登录失效后重新扫码或授权即可。

</details>

<details>
<summary><b>头条文章和微头条需要分别登录吗？</b></summary>

不需要。它们和头条视频共用同一个头条登录，只需选择对应的发布目标。

</details>

<details>
<summary><b>Linux 或 Docker 中怎么运行？</b></summary>

浏览器发布需要显示环境，可使用 Xvfb。容器以 root 运行源码 CLI 时使用 `npx electron --no-sandbox . -- cli ...`。使用持久化目录挂载 `data/` 保存账号配置和登录会话。

</details>

## 📖 使用文档

| 文档 | 内容 |
| --- | --- |
| [CLI 使用手册](docs/cli.md) | 登录、预检、视频、文章、微头条和预约参数 |
| [MCP 使用手册](docs/mcp.md) | 客户端配置、工具参数和任务查询 |
| [Google OAuth 配置](python/platform_api/youtube/google-oauth-client.md) | 创建 YouTube 登录所需的客户端 JSON |
| [Python YouTube 接口](docs/python-youtube-api.md) | 在 Python 项目中集成 YouTube 发布 |

---

<div align="center">

基于 [MatrixMedia](https://github.com/hanliang97/MatrixMedia) · [GPL-2.0 开源协议](LICENSE)

**如果 Publisher 帮你省下了重复发布的时间，欢迎点亮 ⭐ Star。**

</div>

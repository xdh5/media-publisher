<div align="center">

# 🚀 Media Publisher

### 一份内容，多平台发布。

视频 · 头条文章 · 微头条 ｜ 多账号组 ｜ 预约发布 ｜ CLI & MCP

[![回归检查](https://github.com/xdh5/media-publisher/actions/workflows/account-group-regression.yml/badge.svg)](https://github.com/xdh5/media-publisher/actions/workflows/account-group-regression.yml)
[![Node.js](https://img.shields.io/badge/Node.js-20%2B-339933?logo=nodedotjs&logoColor=white)](https://nodejs.org/)
[![Python](https://img.shields.io/badge/Python-3.10%2B-3776AB?logo=python&logoColor=white)](https://www.python.org/)
[![开源协议](https://img.shields.io/badge/License-GPL--2.0-blue)](LICENSE)

**[✨ 核心能力](#-核心能力) · [🌏 支持平台](#-支持平台) · [🚀 安装](#-安装) · [📖 使用指南](#-使用指南)**

</div>

---

## ✨ 核心能力

| 你要做的事 | Publisher 帮你完成 |
| --- | --- |
| 🎬 多平台分发 | 一次提交多条内容，按目标平台分别发布 |
| 🗓️ 提前安排内容 | 立即发布、平台预约、查询任务进度 |
| 👥 管理多个账号 | 按账号组组织账号，分别保存登录会话和授权 |
| 📱 登录与预检 | 扫码或浏览器授权，发布前核实账号与发布页 |
| 📝 发布头条图文 | 视频、文章和微头条各有独立入口 |
| 🤖 接入 AI 助手 | 通过 MCP 完成账号管理、登录、预检和发布 |
| ↩️ 调整海外排期 | 取消指定账号、指定作品的预约 |

```mermaid
flowchart LR
    A[选择账号组] --> B[选择平台与内容]
    B --> C[检查登录状态]
    C --> D{需要登录？}
    D -- 是 --> E[扫码或浏览器授权]
    E --> C
    D -- 否 --> F[立即发布或预约]
    F --> G[查看各平台结果]
```

## 🌏 支持平台

| 平台 | 内容 | 登录方式 | 预约发布 | 取消预约 |
| --- | --- | --- | :---: | :---: |
| <img src="docs/assets/platforms/douyin.png" width="24" height="24" alt="抖音"> 抖音 | 视频 | 扫码 | ✅ | — |
| <img src="docs/assets/platforms/bilibili.png" width="24" height="24" alt="B站"> B站 | 视频 | 扫码 | ✅ | — |
| <img src="docs/assets/platforms/kuaishou.png" width="24" height="24" alt="快手"> 快手 | 视频 | 扫码 | ✅ | — |
| <img src="docs/assets/platforms/wechat_channels.png" width="24" height="24" alt="视频号"> 视频号 | 视频 | 微信扫码 | ✅ | — |
| <img src="docs/assets/platforms/toutiao.png" width="24" height="24" alt="头条"> 头条 | 视频、文章 | 扫码 | ✅ | — |
| <img src="docs/assets/platforms/toutiao.png" width="24" height="24" alt="微头条"> 微头条 | 正文、配图 | 共用头条登录 | — | — |
| <img src="docs/assets/platforms/youtube.png" width="24" height="24" alt="YouTube"> YouTube | 视频 | Google 官方授权 | ✅ | ✅ |
| <img src="docs/assets/platforms/tiktok.png" width="24" height="24" alt="TikTok"> TikTok | 视频 | Zernio 授权 | ✅ | ✅ |
| <img src="docs/assets/platforms/instagram.webp" width="24" height="24" alt="Instagram"> Instagram | 视频 | Zernio 授权 | ✅ | ✅ |
| <img src="docs/assets/platforms/facebook.png" width="24" height="24" alt="Facebook"> Facebook | 视频 | Zernio 授权 | ✅ | ✅ |
| 📕 小红书 | 视频 | 当前浏览器登录，使用油猴脚本 | ✅ | — |

## 📕 小红书视频发布

[安装油猴脚本](https://raw.githubusercontent.com/xdh5/media-publisher/main/userscripts/xiaohongshu-publish.user.js)后，在本机浏览器登录小红书，打开[创作服务平台](https://creator.xiaohongshu.com/publish/publish?source=official)。脚本使用当前网页账号，无需配置账号组。粘贴视频任务数组即可依次上传，也支持接收本机任务。省略话题时自动选择 4 个网页推荐话题，填写预约时间可使用官方定时发布。详见[使用说明和 JSON 示例](docs/xiaohongshu-userscript.md)。

此前使用其他自动发布方式时遇到过封号。这个脚本处理得慢一些，每条都会等待上传完成，核对标题、话题和预约时间，收到成功提示后再继续。遇到验证码、平台限制或提交结果不明时会停止。这样能减少误发和重复提交，但无法保证账号不受限制或封禁。

## 🚀 安装

准备 **Node.js 20 以上**和 **Python 3.10 以上**，执行：

```sh
git clone --recurse-submodules https://github.com/xdh5/media-publisher.git
cd media-publisher
npm install
npm run build:dir
python -m pip install ./src/publishing_backend
```

安装完成后，按 [账号与登录指南](docs/accounts.md)创建账号组并登录，再选择自己的使用方式：

| 使用方式 | 从这里开始 |
| --- | --- |
| 💻 在终端发布 | [CLI 参数与发布示例](docs/cli.md) |
| 🌐 在当前浏览器发布小红书 | [独立油猴脚本](docs/xiaohongshu-userscript.md) |
| 🤖 让 AI 助手操作 | [MCP 接入与工具手册](docs/mcp.md) |
| 🧩 集成到 Python 项目 | [YouTube 公开接口](docs/python-youtube-api.md) |

## 📖 使用指南

| 文档 | 你能找到什么 |
| --- | --- |
| [👥 账号与登录](docs/accounts.md) | 创建和切换账号组、扫码、海外授权、登录预检、凭据配置 |
| [💻 CLI 手册](docs/cli.md) | 视频参数、封面、预约、批量、头条文章与微头条 |
| [🤖 MCP 手册](docs/mcp.md) | 客户端配置、工具参数、后台任务、取消预约 |
| [🔑 Google OAuth 配置](src/publishing_backend/platform_api/youtube/google-oauth-client.md) | 准备 YouTube 客户端 JSON |
| [🧩 YouTube 接口](docs/python-youtube-api.md) | 在自己的 Python 项目中调用上传与查询 |
| [🧪 测试指南](docs/testing.md) | 运行回归测试、查看覆盖范围 |

---

<div align="center">

基于 [MatrixMedia](https://github.com/hanliang97/MatrixMedia) · [GPL-2.0 开源协议](LICENSE)

**如果 Publisher 帮你省下了重复发布的时间，欢迎点亮 ⭐ Star。**

</div>

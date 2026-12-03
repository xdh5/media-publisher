# media-publisher

独立的发布 CLI 和 MCP。

## 职责划分

| 目录 | 职责 |
| --- | --- |
| `src/main/cli` | 解析命令、登录和账号查询入口 |
| `src/main/services` | 浏览器会话、代理和发布执行 |
| `src/shared` | 浏览器平台别名、参数规范及校验 |
| `python/publishing` | 账号路由、预约、批次编排与公开发布接口 |
| `python/platform_api` | 官方平台账号查询及上传适配器 |
| `python/platform_api/zernio` | TikTok、Instagram、Facebook 共用的请求和帖子处理 |
| `mcp/src` | MCP 参数声明、进程调用和后台任务 |

CLI 与 MCP 共用 Python 官方发布派发入口；账号查询和授权核验共用官方账号服务。Publisher 不依赖调用方的业务模块或数据库。

## 安装

需要 Node.js 20、Python 3.10 以上。在 Publisher 根目录执行：

```powershell
npm install
npm run build:dir
python -m pip install ./python
```

源码运行时，`media-publisher cli ...` 对应 `npx electron . -- cli ...`。Linux 容器需要显示环境（如 Xvfb）；以 root 运行源码 CLI 时，使用 `npx electron --no-sandbox . -- cli ...`。

YouTube 首次登录先完成 [Google OAuth 客户端配置](python/platform_api/youtube/google-oauth-client.md)。

## CLI 命令

| 命令 | 功能 |
| --- | --- |
| `media-publisher cli login` | 登录 |
| `media-publisher cli accounts` | 账号预检 |
| `media-publisher cli publish` | 视频发布，支持目录批量 |
| `media-publisher cli publish-toutiao-video` | 头条视频 |
| `media-publisher cli publish-toutiao-article` | 头条文章 |
| `media-publisher cli publish-toutiao-micro` | 微头条 |
| `python -m publishing configure-accounts` | 保存账号配置，JSON 从标准输入读取 |
| `python -m publishing groups` | 列出账号组 |
| `python -m publishing accounts` | 查询组内账号 |
| `python -m publishing platform <平台>` | 查询平台能力 |
| `python -m publishing publish` | JSON 批次发布，从标准输入读取 |
| `python -m publishing cancel` | JSON 批次取消预约，从标准输入读取 |
| `python -m platform_api.cli accounts --group <组>` | 查询官方接口账号 |
| `python -m platform_api.cli publish` | 官方接口发布 |
| `python -m platform_api.oauth` | YouTube 授权辅助 |

完整参数及请求 JSON 见 [CLI 手册](docs/cli.md)。

## 使用

```powershell
media-publisher cli login -p dy --phone demo --save-qr-png ./login.png
media-publisher cli accounts --phone demo --platforms dy,ks,sph --json
media-publisher cli publish -p dy --phone demo --file D:/video.mp4 --title "标题" --ai-chapters
media-publisher cli publish-toutiao-article --phone demo --file D:/article-request.json
Get-Content -Raw -Encoding utf8 ./accounts.json | python -m publishing configure-accounts
```

平台码：抖音 `dy`、快手 `ks`、视频号 `sph`、B站 `blbl`、头条 `tt`、YouTube `youtube`、TikTok `tiktok`、Instagram `instagram`、Facebook `facebook`。

| 可选功能 | 参数 |
| --- | --- |
| 抖音智能章节 | `--ai-chapters` |
| 视频号原创 | `--declare-original` |
| 封面 | `--cover`、`--portrait-cover`、`--widescreen-cover` |
| B站分区 | `--category` |
| 创作声明 | `--creative-statement` |
| 预约 | `--publish-at` |
| 草稿 | `--draft` |

## 账号文件

账号组配置：`data/accounts.json`。官方凭据：`data/credentials.json` 或 `data/<账号组>/.env`。浏览器会话：`data/<账号组>/Partitions/`。

抖音、快手、头条、B站、视频号在登录确认、预检和上传前均执行双重检查：监听客户端自身身份请求的响应内容，并检查真实发布页上传控件或编辑器。两项都通过才允许上传；不主动重发身份接口，不使用 LLM 判断。视频号页面检查覆盖无界 Shadow DOM 和内容 iframe。

国内目标发布成功统一以客户端正式提交接口的成功响应为准：抖音 `status_code=0`、快手 `result=1`、B站 `code=0`、头条视频 `status=0` 且 `data.Code=0`、头条文章及微头条 `code=0`、视频号 `errCode=0`。仅 HTTP 成功、页面跳转、成功提示、预览或自动保存均不能替代正式提交回执。收到成功回执后结束发布，不等待审核或作品公开状态。

运行日志：`logs/`。超时截图和诊断：`logs/publish-stalls/`。

## MCP

```powershell
cd mcp
npm install
npm run build
node dist/index.js
```

工具：`configure_accounts`、`list_accounts`、`login`、`login_status`、`start_account_check`、`start_publish`、`start_cancel`、`poll_task`。宿主设置 `MEDIA_PUBLISHER_DIR` 和 `MEDIA_PUBLISHER_PYTHON`。

## 许可

YouTube Python 集成见 [公开接口](docs/python-youtube-api.md)。

独立安装及发布参数检查见 [发布参数验收](docs/publish-parameter-verification.md)。

账号组配置、切换、隔离和 MCP 主流程的自动化测试见 [账号组回归测试](docs/account-group-verification.md)。

感谢 [MatrixMedia](https://github.com/hanliang97/MatrixMedia)。许可证：[GPL-2.0-only](LICENSE)。

### 头条的三个独立发布目标

| 发布目标 platform | 内容参数 | 官方预约 |
| --- | --- | --- |
| `toutiao` | 视频：`file`、`title`、`description`、`tags` 等 | 支持 |
| `toutiao_article` | 文章：`article_path`、`output_dir`、`quote_ai`、`first_publish`、`sync_micro` | 支持 |
| `toutiao_micro` | 微头条：`text`、`image_path`、`output_dir`、`quote_ai` | 不支持 |

三个目标共用头条会话分区，各自检查真实发布页。参数按目标独立校验，文章和微头条不接收视频参数；无需 `content_type` 或 `request_path`。

MCP `start_account_check` 传 `account_group` 和上述任一 `platform`，再用 `poll_task` 查询。`all_accounts_ready` 为真才表示本次账号全部通过。

```bash
media-publisher cli accounts --phone demo --platform toutiao --json
media-publisher cli accounts --phone demo --platform toutiao_article --json
media-publisher cli accounts --phone demo --platform toutiao_micro --json
```

文章检查标题框和正文编辑器；微头条检查正文编辑器。两者均要求监听到正常的客户端身份响应。预检不填写、不上传、不提交，实际发布执行同样检查。

`start_publish` 同类批次使用 `platforms` 加 `items`；不同目标混合发布使用 `targets`，每项带自己的 `platform` 和对应参数。两种形式二选一。

```json
{
  "account_group": "demo",
  "publish_mode": "immediate",
  "publish_at": "now",
  "targets": [
    {"platform": "toutiao", "file": "C:/素材/视频.mp4", "title": "视频标题"},
    {"platform": "toutiao_article", "article_path": "C:/素材/文章.json", "output_dir": "C:/回执/文章", "quote_ai": true, "first_publish": true, "sync_micro": false},
    {"platform": "toutiao_micro", "text": "微头条正文 #话题#", "image_path": "C:/素材/配图.png", "output_dir": "C:/回执/微头条", "quote_ai": true}
  ]
}
```

文章文件包含完整标题和段落，段落图片路径相对于该文件；文章不使用封面，正文插图可选。微头条正文包含所需话题，执行器只上传指定的一张图片。

```json
{"title": "文章标题", "paragraphs": [{"text": "第一段正文", "image": "插图.png"}, {"text": "第二段正文"}]}
```

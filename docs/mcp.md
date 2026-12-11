<div align="center">

# 🤖 MCP 接入与工具手册

**让 AI 助手操作账号、登录、预检和发布。**

[🏠 安装](../README.md#-安装) · [👥 账号指南](accounts.md) · [💻 内容参数](cli.md)

</div>

---

## 🔌 接入客户端

在仓库根目录构建：

```sh
npm --prefix mcp install
npm --prefix mcp run build
```

在支持 MCP 的客户端中添加配置，将路径替换为自己的安装位置：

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

`MEDIA_PUBLISHER_PYTHON` 使用已安装发布后端的解释器；虚拟环境填对应的 Python 绝对路径。重新加载客户端的 MCP 配置后，确认连接并查看可用工具。

## 🧰 工具导航

| 工具 | 用途 |
| --- | --- |
| `configure_accounts` | 完整保存账号组与成员 |
| `list_accounts` | 查看组及平台账号 |
| `login` / `login_status` | 登录并查询扫码或授权状态 |
| `start_account_check` | 发起只读登录预检 |
| `start_publish` | 发起发布任务 |
| `start_cancel` | 发起海外预约取消任务 |
| `poll_task` | 查询后台任务 |

## 👥 配置与查询账号

### configure_accounts

| 参数 | 必填 | 说明 |
| --- | :---: | --- |
| `groups` | ✅ | 完整账号组数组 |
| `members` | ✅ | 完整成员数组，浏览器账号可为空 |

字段格式见 [账号配置](accounts.md#-创建账号组)。这是完整替换保存，新增时同时传入需要保留的原有组和成员。返回保存的 `groups` 和 `members` 数量。

### list_accounts

| 参数 | 必填 | 说明 |
| --- | :---: | --- |
| `account_group` | — | 只查询指定组，省略时列出全部启用组 |
| `platform` | — | 按平台过滤 |

结果中的 `account_groups` 包含组名、账号及官方授权错误信息。浏览器账号列表只表示已发现会话，真实登录状态使用下一步预检。

## 📱 登录与预检

### login / login_status

| `login` 参数 | 必填 | 说明 |
| --- | :---: | --- |
| `platform` | ✅ | 国内用 `douyin`、`kuaishou`、`bilibili`、`wechat_channels`、`toutiao`；海外用 `youtube`、`tiktok`、`instagram`、`facebook` |
| `account_group` | ✅ | 已配置并启用的账号组 |
| `timeoutSec` | — | 最长等待秒数，默认 900 |
| `force` | — | 强制刷新旧会话，默认关闭 |

```mermaid
flowchart LR
    A[login] --> B{返回状态}
    B --> C[waiting_scan：展示二维码]
    B --> D[waiting_authorization：浏览器授权]
    C --> E[login_status]
    D --> E
    E --> F[success]
    F --> G[start_account_check]
```

`waiting_scan` 包含二维码图片、`qr_path` 和 `login_id`，助手将二维码展示给用户。`waiting_authorization` 提示用户完成浏览器授权。之后给 `login_status` 传入 `login_id`，直到返回 `success`；返回等待状态时继续查询。

已有有效会话时，`login` 可以直接返回 `success`，此时不必再调用 `login_status`。成功后的登录任务会被清理，失效或超时返回错误。

同一登录任务仍在等待扫码时，再次调用 `login` 会直接复用浏览器。二维码过期时先调用 `login_status` 读取后台自动更新的图片，按 `qr_updated_at` 区分图片版本；`force` 用于清除失效会话，不用于普通换码。首次取码返回 `timings_ms`，分别给出参数核对、浏览器与取码、总耗时。B站按 XPath 读取二维码图片，强制登录直接打开扫码页，扫码成功后仍验证身份接口和真实投稿页。视频号按二维码元素就绪情况首次取图。

### start_account_check

```json
{"account_group": "daily", "platform": "wechat_channels"}
```

| 参数 | 必填 | 说明 |
| --- | :---: | --- |
| `account_group` | ✅ | 要检查的组 |
| `platform` | ✅ | `douyin`、`kuaishou`、`bilibili`、`wechat_channels`、`toutiao`、`toutiao_article`、`toutiao_micro` |

仅打开对应发布页并检查登录，不填写、上传或提交内容。返回后台任务，用 `poll_task` 读取：

| 结果字段 | 用途 |
| --- | --- |
| `all_accounts_ready` | 为 `true` 才表示本次账号全部通过 |
| `accounts` | 各账号状态、身份检查、发布页检查和失败原因 |

具体状态含义见 [预检结果](accounts.md#-发布前预检)。

## 🚀 发布内容

### start_publish

| 参数 | 说明 |
| --- | --- |
| `account_group` | 必填，选择已配置的账号组 |
| `platforms` + `items` | 将同一批内容分发到多个平台 |
| `targets` | 混合发布，逐项指定平台和对应内容；与上面的形式二选一 |
| `publish_mode` | `immediate` 或 `scheduled` |
| `publish_at` | 立即发布用 `now`，预约用带时区的未来 ISO 8601 时间 |
| `publish_at_by_platform` | 单独覆盖某个平台的发布时间 |

内容字段、YouTube 必填选项、文章和微头条格式统一见 [JSON 发布参数](cli.md#-json-批次发布)。

**多平台发布一条视频：**

```json
{
  "account_group": "daily",
  "platforms": ["douyin", "bilibili", "wechat_channels"],
  "publish_mode": "immediate",
  "publish_at": "now",
  "items": [{"file": "D:/素材/视频.mp4", "title": "今天的视频", "description": "分享内容", "tags": "生活 分享"}]
}
```

**按平台分别安排时间：**

```json
{
  "account_group": "daily",
  "platforms": ["douyin", "bilibili"],
  "items": [{"file": "D:/素材/视频.mp4", "title": "预约视频"}],
  "publish_at_by_platform": {
    "douyin": "2030-01-10T18:00:00+08:00",
    "bilibili": "now"
  }
}
```

将日期换成平台允许预约范围内的未来时间。微头条仅支持立即发布。

## ↩️ 取消预约

### start_cancel

```json
{
  "account_group": "daily",
  "items": [{"platform": "youtube", "external_id": "abcdefghijk", "publish_date": "2030-01-10"}]
}
```

| 参数 | 必填 | 说明 |
| --- | :---: | --- |
| `account_group` | ✅ | 预约所属账号组 |
| `items` | ✅ | 至少一条待取消作品 |
| `items[].platform` | ✅ | `youtube`、`tiktok`、`instagram`、`facebook` |
| `items[].external_id` | ✅ | 发布回执里的 YouTube `video_id` 或 Zernio `post_id` |
| `items[].account_key` | 按需 | 同平台多个账号时指定 |
| `items[].publish_date` | — | 按北京时间核对实际预约日期，不一致时不取消 |

YouTube 取消定时公开并保留私密视频；Zernio 删除预约帖子。操作前核实账号归属，包含未选账号的合并帖子不会被删除，已经公开的作品不能作为预约取消。

## 📊 查询任务

### poll_task

将预检、发布或取消工具返回的 `task_path` 传入：

```json
{"task_path": "工具返回的任务路径"}
```

| 字段 | 怎么看 |
| --- | --- |
| `done` | `false` 时继续查询，`true` 时任务结束 |
| `status` | 后台任务状态；`failed` 时查看 `error` |
| `progress` | 当前执行进度 |
| `result` | 工具的业务结果 |

任务成功执行后还需看业务结果：预检看 `all_accounts_ready`；发布和取消看 `result.status`（`success` / `partial` / `failed`）。部分失败时，按 `failed` 中的条目处理；成功条目分别保存在 `published` 或 `cancelled`。

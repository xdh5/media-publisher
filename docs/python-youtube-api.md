<div align="center">

# 🧩 YouTube 公开接口

**把上传、预约与作品查询接入自己的 Python 项目。**

[🏠 安装](../README.md#-安装) · [👥 账号配置](accounts.md) · [🔑 Google OAuth](../src/publishing_backend/platform_api/youtube/google-oauth-client.md)

</div>

---

## 🚀 上传视频

安装后从 `publishing.youtube` 导入，账号使用 [官方账号配置](accounts.md#-手动配置官方账号)中的成员记录：

```python
import json
from pathlib import Path
from publishing.youtube import publish_video, verify_youtube_account

catalog = json.loads(Path("data/accounts.json").read_text(encoding="utf-8"))
account = next(row for row in catalog["members"] if row["account_key"] == "daily_youtube")
verify_youtube_account(account)
result = publish_video(
    account,
    "video.mp4",
    "今天的视频",
    description="这次想分享的内容",
    privacy_status="private",
    publication_id="daily-video-001",
)
print(result)
```

## 🧰 接口速查

| 接口 | 返回与用途 |
| --- | --- |
| `verify_youtube_account(account)` | 核实频道并返回账号信息与 OAuth `scopes` |
| `publish_video(account, video_path, title, ...)` | 上传并返回作品编号、链接、频道、隐私与预约结果 |
| `create_upload_marker(video_path, publication_id)` | 为文件和产物生成稳定上传标记 |
| `find_uploaded_video(account, title, upload_marker)` | 返回已上传作品及原始状态，未找到时为 `None` |
| `open_youtube_account(account)` | 提供已授权 API 客户端的上下文管理器，退出时关闭连接 |

## 🎛️ 上传选项

| 可选参数 | 默认值与用途 |
| --- | --- |
| `description`、`tags` | 空描述、无标签；标签使用字符串列表 |
| `category_id`、`language` | `24`、`zh` |
| `privacy_status` | `private`，也支持 `unlisted`、`public` |
| `made_for_kids` | `False` |
| `thumbnail_path`、`caption_path` | 可选封面和字幕文件 |
| `publish_at` | 可选，带时区的未来 ISO 8601 预约时间 |
| `publication_id` | 产物标识，与文件内容共同用于上传去重 |
| `on_progress` | 可选上传进度回调 |

## 🔎 查询已上传作品

```python
from publishing.youtube import create_upload_marker, find_uploaded_video

marker = create_upload_marker("video.mp4", "daily-video-001")
existing = find_uploaded_video(account, "今天的视频", marker)
if existing:
    print(existing["video_id"], existing["status"])
```

发布回执持久化、播放列表编排和内容规则由调用方管理。

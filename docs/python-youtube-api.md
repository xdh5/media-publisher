# YouTube Python 公开接口

独立安装 `python -m pip install ./python` 后，从 `publishing.youtube` 导入。调用方无需安装或克隆 Media Factory。

账号参数使用 Publisher 账号记录，包含 `account_key`、`platform=youtube`、`connector_account_id`、`platform_account_id`、`credential_ref`。凭据引用通过 `PUBLISHING_CREDENTIALS_JSON`、`PUBLISHING_CREDENTIALS_FILE` 或 Publisher 的 `data/credentials.json` 解析。不得把凭据正文写入业务清单。

| 接口 | 用途 |
| --- | --- |
| `verify_youtube_account(account)` | 查询真实频道并返回 OAuth 权限 `scopes` |
| `publish_video(account, video_path, title, ...)` | 上传视频，支持描述、标签、封面、字幕、隐私、语言、预约、进度回调及产物标识 |
| `create_upload_marker(video_path, publication_id)` | 为同一文件和产物生成稳定标记，可在上传前持久化 |
| `find_uploaded_video(account, title, upload_marker)` | 查询已上传作品；未找到返回 `None`，找到时返回 `video_id` 和原始 `status` |
| `open_youtube_account(account)` | 上下文管理器，提供已授权的 YouTube API 客户端，退出时关闭连接 |

`publish_video` 返回作品编号、链接、频道、隐私及预约结果。接口内部负责账号凭据和通用上传，调用方负责业务规则、生产清单、回执持久化、处理完成判定和播放列表编排。

这些公开函数是调用边界。调用方不导入 `platform_api.youtube` 的私有函数或传输实现。接口不读取调用方数据库，不导入调用方模块，不包含动漫等内容业务规则。

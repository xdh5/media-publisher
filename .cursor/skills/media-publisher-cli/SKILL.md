---
name: media-publisher-cli
description: 使用 Publisher CLI 登录、检查账号和发布视频、头条文章或微头条。
---

# Publisher CLI

1. 先读取 [CLI 手册](../../../docs/cli.md)，按实际参数调用；安装流程见 [README](../../../README.md)。不使用 GUI 或已移除的历史查询命令。
2. 在 Publisher 根目录运行，源码命令使用 `npx electron . cli`。账号组由 `--phone` 指定，不要求真实手机号。
3. 抖音、B站、快手、头条和视频号支持扫码。YouTube 使用 Google OAuth，TikTok、Instagram、Facebook 使用 Zernio 授权。
4. 发布前只检查本次目标账号的实际登录状态或授权。需要登录时展示二维码或授权入口；全部通过后才上传。
5. 必须提供真实素材和发布参数。预约使用平台官方定时，不创建应用内等待队列。
6. 检查退出码和 JSON 回执。上传成功不等同于预约已确认；失败或需人工处理时如实报告，不重复提交状态不明的任务。

MCP 接入见 [MCP 手册](../../../docs/mcp.md)，YouTube 初次配置见 [OAuth 文档](../../../src/publishing_backend/platform_api/youtube/google-oauth-client.md)。

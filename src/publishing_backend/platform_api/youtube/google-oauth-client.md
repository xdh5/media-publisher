<div align="center">

# 🔑 Google OAuth 客户端配置

**准备 YouTube 官方授权所需的桌面客户端 JSON。**

[🏠 安装](../../../../README.md#-安装) · [👥 完成账号授权](../../../../docs/accounts.md#-海外平台授权)

</div>

---

## ① 创建客户端

1. 打开 [Google Cloud 控制台](https://console.cloud.google.com/)，创建或选择项目。
2. 在「API 和服务 → 库」启用 **YouTube Data API v3**。
3. 在「Google Auth Platform」填写应用名称、支持邮箱和联系邮箱。仅自己使用且控制台提供 Personal 模式时可选 Personal；需要其他 Google 账号授权时选 External，测试阶段在 Audience 中添加对应测试用户。
4. 在「Clients → 创建客户端」选择 **Desktop app（桌面应用）**，填写名称并创建。不要选择服务账号或 Web 应用。
5. 下载客户端 JSON，保存到 Publisher 的 `data/google-oauth-client.json`。文件应包含 `installed.client_id` 和 `installed.client_secret`；无需手工编写。

## ② 完成授权

客户端 JSON 保存后，按 [账号授权步骤](../../../../docs/accounts.md#youtube)登录并绑定目标频道。

授权回调使用本机 `http://127.0.0.1:18765/`，桌面客户端无需手工登记该地址；浏览器与 Publisher 在同一台电脑运行。

当前请求的权限为：

```text
https://www.googleapis.com/auth/youtube.upload
https://www.googleapis.com/auth/youtube.readonly
https://www.googleapis.com/auth/youtube.force-ssl
```

## ❓ 常见问题

| 提示或现象 | 处理 |
| --- | --- |
| `access_denied` | 核实测试用户邮箱和允许的应用受众，重新授权 |
| `redirect_uri_mismatch` | 确认下载的是桌面应用客户端 JSON |
| 未返回 `refresh_token` | 在 Google 账号中撤销该应用授权，再重新登录 |
| 测试授权约七天失效 | External 的 Testing 模式有七天授权限制；按实际用途配置 Personal 或生产模式，后者可能需要验证 |

客户端 JSON 和令牌只保存在本地，不提交到 Git。`data/` 已被仓库忽略。

官方说明：[YouTube 项目设置](https://developers.google.com/youtube/data/guides/authentication)、[桌面 OAuth](https://developers.google.com/identity/protocols/oauth2/native-app)、[受众与测试期限](https://support.google.com/cloud/answer/15549945)。

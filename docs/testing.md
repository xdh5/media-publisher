<div align="center">

# 🧪 测试指南

**账号组、登录编排与发布参数，一次回归。**

[🏠 项目首页](../README.md) · [💻 CLI](cli.md) · [🤖 MCP](mcp.md)

</div>

---

## ▶️ 运行测试

按 [安装指南](../README.md#-安装)完成依赖安装，并安装 MCP 依赖：

```sh
npm --prefix mcp ci
```

在仓库根目录执行：

```sh
python -m unittest discover -s src/publishing_backend/tests -v
npm run test:accounts
npm --prefix mcp run test:accounts
```

使用虚拟环境时先激活它；MCP 测试也可通过 `MEDIA_PUBLISHER_TEST_PYTHON` 指定解释器的绝对路径。

## 🧭 覆盖范围

| 层级 | 覆盖内容 |
| --- | --- |
| 👥 后端账号组 | 空环境、新增、切换、新进程读取、完整保存、停用恢复、移除重加、非法配置拒绝 |
| 🔑 账号和凭据 | 多平台分区、头条共享会话、单成员停用、多账号路由、缺少凭据、嵌套及并发隔离、授权身份不匹配 |
| 💻 原生入口 | 会话目录隔离、非法组名、跨组分区、登录参数、锁等待与超时 |
| 🤖 MCP | 实际 stdio 与后端配置调用、切换、预检、合成身份、扫码图片传递、登录轮询、超时清理、强制重登参数、服务重启 |
| 🎬 发布参数 | 国内外视频参数、平台专属字段、预约确认、多账号选择、真实 CLI 参数解析、错误及部分失败 |

<details>
<summary><b>测试文件位置</b></summary>

- `src/publishing_backend/tests/test_account_groups.py`
- `src/publishing_backend/tests/test_publish_parameters.py`
- `tests/account-groups.test.cjs`
- `mcp/tests/account-groups.test.mjs`

</details>

## 🔄 持续集成

[GitHub Actions](https://github.com/xdh5/media-publisher/actions/workflows/account-group-regression.yml) 在 Linux 和 Windows 上执行上述检查，支持提交到 main、Pull Request 和手动触发。

## 📱 真实平台验收

自动化使用临时目录和合成凭据，平台接口、浏览器客户端与应用锁使用替身，不读取现有账号，不上传或取消作品。

真实验收另行检查：扫码登录、不同账号的身份隔离、Cookie 失效与重登、页面可用性、Google/Zernio 授权、实际进程锁、容器会话持久化，以及发布和取消后的平台回执。

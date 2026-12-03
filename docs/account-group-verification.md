# 账号组回归测试

## 运行

需要 Node.js 20 以上和 Python 3.10 以上。在独立 Publisher 仓库根目录执行：

```sh
npm ci
npm --prefix mcp ci
python -m pip install ./python
python -m unittest discover -s python/tests -v
npm run test:accounts
npm --prefix mcp run test:accounts
```

如果 Python 位于虚拟环境，先激活虚拟环境。也可以用 `MEDIA_PUBLISHER_TEST_PYTHON` 指定 MCP 测试的 Python 可执行文件。

测试使用独立临时目录，移除继承的发布凭据环境变量，不读取现有账号组、Cookie、Google 或 Zernio 密钥，不发布或取消任何作品。无需启动 Electron、登录账号或配置 Factory。原生测试复用现有构建依赖，不新增测试框架。

## 覆盖范围

| 层级 | 文件 | 覆盖内容 |
| --- | --- | --- |
| Python | `python/tests/test_account_groups.py` | 空环境、新增、切换、新进程读取、完整覆盖保存、停用与恢复、移除与重新加入、错误配置保留原文件、凭据正文剔除、五个平台分区发现、头条三个入口、单成员停用、多账号路由、缺少凭据、凭据嵌套与并发隔离、授权账号 ID 不匹配 |
| 原生入口 | `tests/account-groups.test.cjs` | 新环境记录隔离、会话及运行目录隔离、非法组名、停用与移除、跨组分区拒绝、扫码与官方登录参数、锁等待与超时 |
| MCP | `mcp/tests/account-groups.test.mjs` | 实际 stdio 服务及 Python 配置调用、新增与查询、错误配置、组切换任务、两个合成身份、停用与移除、恢复、登录回执、空账号、客户端错误、服务重启 |
| 发布参数 | `python/tests/test_publish_parameters.py` | 国内外视频参数、预约回执要求、非法参数、多账号选择、部分失败及真实 CLI 参数解析 |

## 自动化与真实平台验收的边界

Python 的账号身份接口、原生锁对象和 MCP 浏览器客户端采用替身，检查的是路由、隔离与错误处理。分区目录存在不会被测试判定为已登录。

本套测试不能证明当前平台二维码可扫、Cookie 仍有效、平台页面选择器未变化，也不能替代以下真实验收：

- 两组分别扫码登录不同账号，核对身份响应和真实发布页，再切换和重启。
- 各国内平台的实际登录失效、强制重登和验证码处理。
- Google、Zernio 的实际授权、撤销及过期。
- Electron 的真实进程锁、进程中断，以及 Docker 重建后的会话挂载与恢复。
- 向指定账号真实发布、预约及取消后的平台回读确认。

GitHub Actions 会在 Linux 和 Windows 执行自动化测试；真实平台验收需使用本轮明确授权的账号单独执行。

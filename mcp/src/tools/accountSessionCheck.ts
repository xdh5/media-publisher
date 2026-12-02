import type { Tool } from "@modelcontextprotocol/sdk/types.js";
import { runBrowserCli } from "../runner.js";
import { submitTask } from "../tasks.js";

const PLATFORMS = ["douyin", "kuaishou", "toutiao", "toutiao_article", "toutiao_micro", "wechat_channels", "bilibili"];

export const startAccountCheckTool: Tool = {
  name: "start_account_check",
  description: "只读检查指定账号组及平台的真实登录状态。监听客户端身份响应并检查对应发布页，不填写、上传或提交。头条支持视频、文章、微头条独立预检，返回任务路径，用 poll_task 查询。",
  inputSchema: {
    type: "object", additionalProperties: false,
    properties: {
      account_group: { type: "string", description: "Publisher 中的账号组" },
      platform: { type: "string", enum: PLATFORMS },
    },
    required: ["account_group", "platform"],
  },
};

export async function handleStartAccountCheck(args: Record<string, unknown>): Promise<string> {
  const group = String(args.account_group || "").trim();
  const platform = String(args.platform || "");
  if ("content_type" in args) throw new Error("请用 toutiao、toutiao_article 或 toutiao_micro 指定发布目标");
  if (!group || !PLATFORMS.includes(platform)) throw new Error("须提供账号组和有效的浏览器平台");
  return JSON.stringify(submitTask(`check:${group}:${platform}`, "account_check", async progress => {
    progress("监听身份响应并检查真实发布页");
    const result = await runBrowserCli(["accounts", "--phone", group, "--platform", platform, "--json"]);
    if (result.exitCode !== 0 || !Array.isArray(result.lastJson)) throw new Error(result.stderr || "账号预检未返回有效结果");
    const accounts = result.lastJson as { loggedIn?: boolean }[];
    return {
      account_group: group, platform,
      all_accounts_ready: accounts.length > 0 && accounts.every(account => account.loggedIn === true),
      accounts,
    };
  }));
}

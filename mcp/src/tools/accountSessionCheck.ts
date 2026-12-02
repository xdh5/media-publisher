import type { Tool } from "@modelcontextprotocol/sdk/types.js";
import { runBrowserCli } from "../runner.js";
import { submitTask } from "../tasks.js";

const PLATFORMS = ["douyin", "kuaishou", "toutiao", "wechat_channels", "bilibili"];
const CONTENT_TYPES = ["video", "article", "micro"];

export const startAccountCheckTool: Tool = {
  name: "start_account_check",
  description: "只读检查指定账号组及平台的真实登录状态。监听客户端身份响应并检查对应发布页，不填写、上传或提交。头条支持视频、文章、微头条独立预检，返回任务路径，用 poll_task 查询。",
  inputSchema: {
    type: "object",
    properties: {
      account_group: { type: "string", description: "Publisher 中的账号组" },
      platform: { type: "string", enum: PLATFORMS },
      content_type: { type: "string", enum: CONTENT_TYPES, default: "video", description: "article、micro 仅用于头条" },
    },
    required: ["account_group", "platform"],
  },
};

export async function handleStartAccountCheck(args: Record<string, unknown>): Promise<string> {
  const group = String(args.account_group || "").trim();
  const platform = String(args.platform || "");
  const contentType = String(args.content_type ?? "video");
  if (!group || !PLATFORMS.includes(platform)) throw new Error("须提供账号组和有效的浏览器平台");
  if (!CONTENT_TYPES.includes(contentType) || (contentType !== "video" && platform !== "toutiao")) {
    throw new Error("content_type 必须为 video、article 或 micro；文章与微头条仅支持头条");
  }
  return JSON.stringify(submitTask(`check:${group}:${platform}:${contentType}`, "account_check", async progress => {
    progress("监听身份响应并检查真实发布页");
    const result = await runBrowserCli(["accounts", "--phone", group, "--platform", platform, "--content-type", contentType, "--json"]);
    if (result.exitCode !== 0 || !Array.isArray(result.lastJson)) throw new Error(result.stderr || "账号预检未返回有效结果");
    const accounts = result.lastJson as { loggedIn?: boolean }[];
    return {
      account_group: group, platform, content_type: contentType,
      all_accounts_ready: accounts.length > 0 && accounts.every(account => account.loggedIn === true),
      accounts,
    };
  }));
}

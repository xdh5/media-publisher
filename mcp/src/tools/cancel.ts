import type { Tool } from "@modelcontextprotocol/sdk/types.js";
import { runMatrixPublish } from "../runner.js";
import { submitTask } from "../tasks.js";

export const startCancelTool: Tool = {
  name: "start_cancel",
  description: "取消指定账号组的 YouTube、TikTok、Instagram、Facebook 预约，返回任务路径，用 poll_task 查询。" +
    "必须提供平台真实作品 ID。YouTube 保留私密视频，Zernio 删除预约帖子；核实账号归属并回读确认，不清理调用方数据库。",
  inputSchema: {
    type: "object",
    properties: {
      account_group: { type: "string", description: "Publisher 中的账号组" },
      items: {
        type: "array", minItems: 1,
        items: {
          type: "object",
          properties: {
            platform: { type: "string", enum: ["youtube", "tiktok", "instagram", "facebook"] },
            external_id: { type: "string", description: "YouTube video_id 或 Zernio post_id，使用发布回执中的真实 ID" },
            account_key: { type: "string", description: "同平台多账号时必填" },
            publish_date: { type: "string", description: "可选，北京时间 YYYY-MM-DD；平台实际预约日期不一致时拒绝取消" },
          },
          required: ["platform", "external_id"],
        },
      },
    },
    required: ["account_group", "items"],
  },
};

export async function handleStartCancel(args: Record<string, unknown>): Promise<string> {
  const group = String(args.account_group || "").trim();
  if (!group || !Array.isArray(args.items) || args.items.length === 0) {
    throw new Error("取消预约须提供 account_group 和非空 items");
  }
  return JSON.stringify(submitTask(`cancel:${group}`, "cancel", async progress => {
    const result = await runMatrixPublish(["cancel"], { stdin: JSON.stringify(args), onProgress: progress });
    if (result.exitCode !== 0) throw new Error(JSON.stringify(result.lastJson) || result.stderr);
    return result.lastJson;
  }));
}

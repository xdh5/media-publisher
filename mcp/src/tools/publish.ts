import type { Tool } from "@modelcontextprotocol/sdk/types.js";
import { runMatrixPublish } from "../runner.js";
import { submitTask, pollTask } from "../tasks.js";

const videoItemSchema = {
  type: "object",
  additionalProperties: false,
  properties: {
    thumbnail_path: { type: "string" },
    portrait_thumbnail_path: { type: "string" },
    widescreen_thumbnail_path: { type: "string" },
    ai_chapters: { type: "boolean", description: "抖音智能章节" },
    declare_original: { type: "boolean" },
    generate_image_text: { type: "boolean", description: "仅头条视频：是否生成图文" },
    system_cover_index: { type: "integer", minimum: 0, description: "仅头条视频：未提供自定义封面时使用的系统封面索引" },
    category: { type: "string" },
    youtube_options: { type: "object", properties: {
      privacy_status: { type: "string", enum: ["private", "unlisted", "public"] },
      category_id: { type: "string" }, language: { type: "string" }, made_for_kids: { type: "boolean" },
    }, required: ["privacy_status", "category_id", "language", "made_for_kids"] },
    account_key: { type: "string", description: "同平台有多个账号时指定 Publisher 账号标识" },
    client_ref: { type: "string", description: "调用方条目标识" },
    file: { type: "string", description: "本地视频绝对路径。视频浏览器目标和 YouTube 必填" },
    video_url: { type: "string", description: "公网视频地址。TikTok、Instagram、Facebook 必填" },
    title: { type: "string", description: "视频标题" },
    description: { type: "string", description: "作品描述。不传时海外平台回退为标题" },
    tags: { type: "string", description: "标签。抖音、快手、视频号会自动补 #" },
    bt2: { type: "string", description: "短标题。视频号填写时须为 6～16 字" },
    publication_id: { type: "string", description: "YouTube 去重用的产物标识，可选" },
    creative_statement: { type: "string", description: "创作声明。未指定时不声明" },
    draft: { type: "boolean", description: "浏览器平台保存草稿。不能和预约同时使用" },
    sph_product_id: { type: "string", description: "仅视频号商品编号" },
  },
  required: ["title"],
} as const;

const textCommonProperties = {
  account_key: { type: "string", description: "同平台多账号时指定账号" },
  client_ref: { type: "string", description: "调用方条目标识" },
  output_dir: { type: "string", description: "发布回执与执行请求的本地目录" },
  quote_ai: { type: "boolean", description: "是否勾选引用 AI，必须明确指定" },
} as const;

const articleItemSchema = {
  type: "object", additionalProperties: false,
  properties: {
    ...textCommonProperties,
    article_path: { type: "string", description: "文章 JSON 文件绝对路径，包含 title、paragraphs；每段包含 text，可选 image 为相对文章文件的图片路径" },
    first_publish: { type: "boolean", description: "头条首发" },
    sync_micro: { type: "boolean", description: "同时发布微头条" },
  },
  required: ["article_path", "output_dir", "quote_ai", "first_publish", "sync_micro"],
} as const;

const microItemSchema = {
  type: "object", additionalProperties: false,
  properties: {
    ...textCommonProperties,
    text: { type: "string", description: "完整微头条正文，包含需要的话题，不另外拼接文案" },
    image_path: { type: "string", description: "一张本地配图的绝对路径" },
  },
  required: ["text", "image_path", "output_dir", "quote_ai"],
} as const;

const VIDEO_PLATFORMS = ["douyin", "kuaishou", "toutiao", "wechat_channels", "bilibili", "youtube", "tiktok", "instagram", "facebook"];
const publicationSchemas = [
  { platforms: VIDEO_PLATFORMS, item: videoItemSchema },
  { platforms: ["toutiao_article"], item: articleItemSchema },
  { platforms: ["toutiao_micro"], item: microItemSchema },
];
const targetSchemas = publicationSchemas.map(({ platforms, item }) => ({
  ...item,
  properties: { ...item.properties, platform: { type: "string", enum: platforms } },
  required: ["platform", ...item.required],
}));

export const startPublishTool: Tool = {
  name: "start_publish",
  description:
    "按账号组向独立发布目标提交内容，并立即返回任务路径。" +
    "独立调用 Publisher 的发布执行器，支持视频、头条文章和微头条。" +
    "立即发布用 publish_at=now；预约用带时区的 ISO 8601。各平台时间不同时传 publish_at_by_platform。" +
    "完成后用 poll_task 读取同一 task_path。",
  inputSchema: {
    type: "object",
    properties: {
      account_group: {
        type: "string",
        description: "Publisher 本地配置中的账号组",
      },
      platforms: {
        type: "array", minItems: 1,
        items: { type: "string", enum: [...VIDEO_PLATFORMS, "toutiao_article", "toutiao_micro"] },
        description: "同类内容的发布目标。文章选 toutiao_article，微头条选 toutiao_micro，头条视频选 toutiao。混合发布使用 targets。",
      },
      items: {
        type: "array", minItems: 1,
        items: { oneOf: [videoItemSchema, articleItemSchema, microItemSchema] },
        description: "参数由发布目标决定；视频、文章、微头条使用不同结构。",
      },
      targets: {
        type: "array", minItems: 1, items: { oneOf: targetSchemas },
        description: "混合发布时，每项独立指定 platform 及对应参数，与 platforms/items 二选一。",
      },
      publish_mode: {
        type: "string",
        enum: ["immediate", "scheduled"],
        description: "未在 publish_at_by_platform 单独指定的平台使用这个模式",
      },
      publish_at: {
        type: "string",
        description: "immediate 时必须是 now；scheduled 时必须是带时区的未来 ISO 8601",
      },
      publish_at_by_platform: {
        type: "object",
        additionalProperties: { type: "string" },
        description: "按平台覆盖时间。值为 now 或带时区的 ISO 8601",
      },
    },
    required: ["account_group"],
    oneOf: [
      { required: ["targets"], not: { anyOf: [{ required: ["platforms"] }, { required: ["items"] }] } },
      ...publicationSchemas.map(({ platforms, item }) => ({
        required: ["platforms", "items"], not: { required: ["targets"] },
        properties: {
          platforms: { items: { enum: platforms } },
          items: { items: item },
        },
      })),
    ],
  },
};

export const pollTaskTool: Tool = {
  name: "poll_task",
  description: "轮询 start_publish、start_cancel 或 start_account_check 返回的任务。done=true 后看 status、result 或 error。",
  inputSchema: {
    type: "object",
    properties: {
      task_path: { type: "string", description: "start_publish 返回的 task_path" },
    },
    required: ["task_path"],
  },
};

function publishError(result: { exitCode: number; lastJson: unknown; stderr: string }): string {
  const payload = result.lastJson;
  if (payload && typeof payload === "object" && "error" in payload) {
    return String((payload as { error?: unknown }).error || "").trim();
  }
  return result.stderr.trim().slice(0, 500) || `publishing 退出码 ${result.exitCode}`;
}

export async function handleStartPublish(args: Record<string, unknown>): Promise<string> {
  const accountGroup = String(args.account_group || "").trim();
  if (!accountGroup) throw new Error("account_group 不能为空");
  const started = submitTask(`publish:${accountGroup}`, "publish", async (progress) => {
    const result = await runMatrixPublish(["publish"], {
      stdin: JSON.stringify(args),
      onProgress: progress,
    });
    if (result.exitCode !== 0) {
      throw new Error(publishError(result));
    }
    const payload = result.lastJson;
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
      throw new Error("publishing 没有返回发布结果");
    }
    if ("error" in payload && (payload as { error?: unknown }).error) {
      throw new Error(String((payload as { error?: unknown }).error));
    }
    return payload;
  });
  return JSON.stringify(started);
}

export function handlePollTask(args: Record<string, unknown>): string {
  return JSON.stringify(pollTask(String(args.task_path || "")));
}

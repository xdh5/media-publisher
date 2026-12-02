"use strict";

import { PLATFORM_ALIASES, VIDEO_PUBLISH_CANONICAL } from "./publishPlatforms.js";

const VIDEO_CODES = { 抖音: "douyin", 快手: "kuaishou", 头条: "toutiao", 视频号: "wechat_channels", 哔哩哔哩: "bilibili" };
const TEXT_TARGETS = {
  toutiao_article: { code: "toutiao_article", platform: "头条", pageType: "article" },
  toutiao_micro: { code: "toutiao_micro", platform: "头条", pageType: "micro" },
};

/** 发布目标独立，会话分区仍使用实际平台。 */
export function resolveBrowserPublishTarget(value) {
  const raw = String(value || "").trim();
  const name = { 头条文章: "toutiao_article", 微头条: "toutiao_micro", 头条视频: "toutiao" }[raw] || raw;
  if (TEXT_TARGETS[name]) return TEXT_TARGETS[name];
  const platform = PLATFORM_ALIASES[name] || name;
  if (!VIDEO_PUBLISH_CANONICAL.includes(platform)) throw new Error(`未知浏览器发布目标：${value}`);
  return { code: VIDEO_CODES[platform], platform, pageType: "video" };
}

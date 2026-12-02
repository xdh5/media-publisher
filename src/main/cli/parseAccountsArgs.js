"use strict";

import {
  PLATFORM_ALIASES,
  VIDEO_PUBLISH_CANONICAL as CANONICAL,
} from "../../shared/publishPlatforms.js";

export function parseAccountsArgs(subArgv) {
  const args = Array.isArray(subArgv) ? subArgv : [];
  if (args.includes("--help") || args.includes("-h")) {
    return { ok: true, value: { help: true } };
  }

  const out = {
    platform: null,
    platforms: null,
    phone: null,
    json: false,
    official: false,
    contentType: "video",
    onlyLoggedIn: false,
    onlyLoggedOut: false,
  };

  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--platform" || a === "-p") {
      out.platform = args[++i];
    } else if (a === "--platforms") {
      out.platforms = String(args[++i] || "").split(",").filter(Boolean);
    } else if (a === "--phone") {
      out.phone = args[++i];
    } else if (a === "--json") {
      out.json = true;
    } else if (a === "--official") {
      out.official = true;
    } else if (a === "--content-type") {
      out.contentType = args[++i];
    } else if (a === "--logged-in") {
      out.onlyLoggedIn = true;
    } else if (a === "--logged-out") {
      out.onlyLoggedOut = true;
    } else {
      return { ok: false, error: `未知参数: ${a}` };
    }
  }

  if (out.onlyLoggedIn && out.onlyLoggedOut) {
    return { ok: false, error: "--logged-in 与 --logged-out 互斥" };
  }

  if (out.platforms) {
    out.platforms = out.platforms.map((value) => PLATFORM_ALIASES[value] || value);
    if (!out.platforms.length || out.platforms.some((value) => !CANONICAL.includes(value))) {
      return { ok: false, error: "--platforms 必须是有效的平台列表" };
    }
    if (out.platform || out.official) return { ok: false, error: "--platforms 不能与 --platform、--official 同时使用" };
  }

  if (out.platform && !out.official) {
    const raw = String(out.platform).trim();
    const pt = PLATFORM_ALIASES[raw] || PLATFORM_ALIASES[raw.toLowerCase()] || raw;
    if (!CANONICAL.includes(pt)) {
      return { ok: false, error: `未知平台: ${out.platform}` };
    }
    out.platform = pt;
  }

  if (!["video", "article", "micro"].includes(out.contentType)) return { ok: false, error: "--content-type 必须为 video、article 或 micro" };
  if (out.contentType !== "video" && (out.official || (out.platforms || [out.platform]).some(pt => pt !== "头条"))) {
    return { ok: false, error: "文章或微头条预检必须单独指定 --platform tt 或 --platforms tt" };
  }
  return { ok: true, value: out };
}

export function accountsHelpText() {
  return `
用法: <应用> cli accounts [选项]

使用账号的会话分区打开真实发布页，区分已验证、需要登录及检测失败；不上传或发布作品。
数据来源：data/<账号组>/Partitions 会话及已有账号记录。

选项:
  -p, --platform <id>   仅列某个平台：dy|抖音、tt|头条、ks|快手、blbl|哔哩哔哩、sph|视频号
      --phone <id>      仅列某个手机号（支持前缀匹配完整 phone 字段）
      --platforms <列表>  仅检查指定平台，用逗号分隔，例如 dy,ks,sph
      --content-type <类型>  头条预检类型：video（默认）、article、micro
      --logged-in       仅显示已登录账号
      --logged-out      仅显示未登录/已失效账号
      --json            以 JSON 输出（便于脚本消费）
  -h, --help            显示本帮助

退出码: 0 正常输出, 1 异常, 2 参数错误

示例:
  media-publisher cli accounts
  media-publisher cli accounts -p dy --json
  media-publisher cli accounts --phone 13800138000 --logged-out
`.trim();
}

"use strict";

import { VIDEO_LINK_TYPES, normalizeVideoLinkValue, validateVideoLinkValue } from "./videoLink.js";

export function validateVideoProductId(value) {
  const normalized = normalizeVideoLinkValue(value);
  // 空编号表示未配置商品；真正启用商品时由 validateVideoLinkValue 强制非空。
  if (!normalized) return { ok: true, productId: "" };
  const checked = validateVideoLinkValue(
    "视频号",
    VIDEO_LINK_TYPES.PRODUCT,
    normalized
  );
  return checked.ok
    ? { ok: true, productId: checked.value }
    : { ok: false, productId: checked.value, error: checked.error };
}

"use strict";

export const VIDEO_LINK_TYPES = {
  NONE: "none",
  PRODUCT: "product",
};

/**
 * 平台链接能力表。
 * platformAvailable 表示平台页面存在该能力；automationSupported 表示工具已完成并验证自动化。
 */
const VIDEO_LINK_CAPABILITIES = {
  视频号: {
    platformKey: "sph",
    maxItems: 1,
    types: [
      {
        type: VIDEO_LINK_TYPES.NONE,
        label: "无",
        inputKind: "none",
        placeholder: "",
        maxLength: 0,
        platformAvailable: true,
        automationSupported: true,
        selectionMode: "none",
      },
      {
        type: VIDEO_LINK_TYPES.PRODUCT,
        label: "商品",
        inputKind: "entity_id",
        placeholder: "输入视频号商品 ID",
        maxLength: 32,
        platformAvailable: true,
        automationSupported: true,
        selectionMode: "product_id",
      },
    ],
  },
};

export function getVideoLinkCapability(platform) {
  const name = String(platform || "");
  const key = Object.keys(VIDEO_LINK_CAPABILITIES).find((fragment) =>
    name.includes(fragment)
  );
  return key ? VIDEO_LINK_CAPABILITIES[key] : null;
}

export function getVideoLinkTypeCapability(platform, type) {
  const capability = getVideoLinkCapability(platform);
  if (!capability) return null;
  return (
    capability.types.find((item) => item.type === String(type || "")) || null
  );
}

/** 平台支持的链接类型。 */
export function getDisplayableVideoLinkTypes(platform) {
  const capability = getVideoLinkCapability(platform);
  if (!capability) return [];
  return capability.types.filter((item) => item.platformAvailable);
}

/** 已支持自动化的链接类型。 */
export function getSupportedVideoLinkTypes(platform) {
  return getDisplayableVideoLinkTypes(platform).filter(
    (item) => item.automationSupported
  );
}

export function normalizeVideoLinkValue(value) {
  return String(value == null ? "" : value).trim();
}

export function validateVideoLinkValue(platform, type, value) {
  const normalized = normalizeVideoLinkValue(value);
  const resolvedType = String(type || VIDEO_LINK_TYPES.NONE);
  const typeCapability = getVideoLinkTypeCapability(platform, resolvedType);
  if (resolvedType === VIDEO_LINK_TYPES.NONE) return { ok: true, value: "" };
  if (!typeCapability) {
    return { ok: false, value: normalized, error: "当前链接类型尚未开放" };
  }
  if (!typeCapability.automationSupported) {
    return { ok: false, value: normalized, error: "当前链接类型尚未开放" };
  }
  if (!normalized) {
    return {
      ok: false,
      value: "",
      error:
        resolvedType === VIDEO_LINK_TYPES.PRODUCT
          ? "请选择或填写商品编号"
          : "请填写链接内容",
    };
  }
  if (resolvedType === VIDEO_LINK_TYPES.PRODUCT && !/^\d+$/.test(normalized)) {
    return { ok: false, value: normalized, error: "商品编码只能包含数字" };
  }
  return { ok: true, value: normalized };
}

export function buildVideoLinkOption(platform, type, value) {
  const supportedTypes = getSupportedVideoLinkTypes(platform);
  const resolvedType = String(type || (supportedTypes[0] || {}).type || "");
  const typeCapability = getVideoLinkTypeCapability(platform, resolvedType);
  const checked = validateVideoLinkValue(platform, resolvedType, value);
  if (!checked.ok) return checked;
  const enabled = Boolean(
    resolvedType !== VIDEO_LINK_TYPES.NONE &&
      checked.value &&
      typeCapability &&
      typeCapability.automationSupported
  );
  return {
    ok: true,
    value: {
      enabled,
      type: resolvedType,
      inputKind: (typeCapability && typeCapability.inputKind) || "text",
      value: enabled ? checked.value : "",
      selectionMode:
        (typeCapability && typeCapability.selectionMode) || "direct_input",
      failurePolicy: "save_draft",
    },
  };
}

/** 读取通用链接结构；未配置时使用“无”。 */
export function resolveVideoLinkOption(platform, publishOptions = {}) {
  const options = publishOptions || {};
  const link = options.link;
  if (link && typeof link === "object") {
    const resolvedType = String(link.type || VIDEO_LINK_TYPES.NONE);
    const typeCapability = getVideoLinkTypeCapability(platform, resolvedType);
    return {
      enabled: resolvedType !== VIDEO_LINK_TYPES.NONE && link.enabled === true,
      type: resolvedType,
      inputKind:
        link.inputKind ||
        (typeCapability && typeCapability.inputKind) ||
        "text",
      value: normalizeVideoLinkValue(link.value),
      selectionMode:
        link.selectionMode ||
        (typeCapability && typeCapability.selectionMode) ||
        "direct_input",
      failurePolicy: link.failurePolicy || "save_draft",
    };
  }
  return buildVideoLinkOption(platform, VIDEO_LINK_TYPES.NONE, "").value;
}

"use strict";

import { isPlatformLoginUrl, KUAISHOU_VIDEO_UPLOAD_SELECTOR } from "../../shared/platformPageState.js";

import { readBrowserAccountProfile } from "./browserAccountProfile.js";
import { getToutiaoPublishPage } from "./toutiaoPublishPage.js";

const READY_SELECTORS = {哔哩哔哩: ['.bcc-upload-wrapper input[type="file"], .bcc-upload input[type="file"]'],
抖音: ['input[name="upload-btn"]'],
快手: [KUAISHOU_VIDEO_UPLOAD_SELECTOR],
头条: getToutiaoPublishPage().selectors[0],
视频号: ['wujie-app.wujie_iframe >>> input[type="file"]']};

const LOGIN_SELECTORS = {哔哩哔哩: ['img[alt="Scan me!"]'],
抖音: [
    "#animate_qrcode_container",
    'iframe[src*="passport"]',
    '[class*="login"] [class*="qrcode"]',
  ],
快手: [
    'iframe[src*="passport"]',
    '[class*="login"] [class*="qrcode"]',
  ],
头条: [
    'iframe[src*="passport"]',
    '[class*="login"] [class*="qrcode"]',
  ],
视频号: [
    'iframe[src*="login"]',
    'img.qrcode',
    '[class*="login"] [class*="qrcode"]',
  ]};

export function needsRealPublishSessionProbe(platform) {
  return Object.prototype.hasOwnProperty.call(READY_SELECTORS, platform);
}

async function hasAnySelector(page, selectors, visibleOnly = false) {
  for (const selector of selectors) {
    try {
      if (selector.includes(" >>> ")) {
        const [host, child] = selector.split(" >>> ");
        const ready = await page.evaluate(({ host, child }) => {
          const element = document.querySelector(host)?.shadowRoot?.querySelector(child);
          return Boolean(element && !element.disabled);
        }, { host, child });
        if (ready) return true;
        const frame = page.frames().find(item => item.url().startsWith("https://channels.weixin.qq.com/micro/content/"));
        if (frame && await frame.$(child).then(async element => {
          if (!element) return false;
          const enabled = await element.evaluate(node => !node.disabled);
          await element.dispose();
          return enabled;
        })) return true;
        continue;
      }
      const handle = await page.$(selector);
      if (handle) {
        const enabled = await handle.evaluate(node => !node.disabled);
        const visible = !visibleOnly || await handle.evaluate((node) => {
          const rect = node.getBoundingClientRect();
          const style = getComputedStyle(node);
          return rect.width > 0 && rect.height > 0 && style.visibility !== "hidden" && style.display !== "none";
        });
        await handle.dispose().catch(() => {});
        if (visible && enabled) return true;
      }
    } catch (_) {
      // 页面跳转或 Shadow DOM 尚未挂载时继续轮询。
    }
  }
  return false;
}

/**
 * 身份接口和真实发布页必须同时通过；不调用生成模型。
 * 身份有效但发布页异常时，保留异常分类，不要求用户重复登录。
 */
export async function probeRealPublishSession(page, platform, timeoutMs = 30000, contentType = "video") {
  if (!needsRealPublishSessionProbe(platform)) {
    return { ok: false, loginRequired: false, reason: "当前平台未提供双重登录检查" };
  }
  // 分别读取发布页状态和导航时监听到的身份响应，两项结果都保留。
  const pageResult = await probePublishPage(page, platform, timeoutMs, contentType);
  let profile;
  try {
    profile = await readBrowserAccountProfile(page, platform);
  } catch (error) {
    profile = { ok: false, loginRequired: false, reason: `${platform}身份接口请求失败：${error.message}` };
  }
  const checks = { identity: profile, publishPage: pageResult };
  if (profile.ok && pageResult.ok) {
    return { ...pageResult, ...profile, ok: true, checks, reason: `${platform}身份接口和真实发布页均验证通过` };
  }
  // 身份已确认时，页面失败归为发布页异常，不要求用户重复登录。
  const loginRequired = !profile.ok && (profile.loginRequired === true || pageResult.loginRequired === true);
  return { ok: false, loginRequired, checks, currentUrl: page.url(), displayName: profile.displayName,
    platformAccountId: profile.platformAccountId,
    reason: [!profile.ok && profile.reason, !pageResult.ok && pageResult.reason].filter(Boolean).join("；") };
}

async function probePublishPage(page, platform, timeoutMs, contentType) {
  if (timeoutMs === 0) return inspectPublishSession(page, platform, 0, contentType);
  let timer;
  try {
    return await Promise.race([
      inspectPublishSession(page, platform, timeoutMs, contentType),
      new Promise((resolve) => {
        timer = setTimeout(() => resolve({
          ok: false,
          loginRequired: false,
          reason: `${platform}发布页检测超时，页面加载异常或浏览器无响应`,
          currentUrl: typeof page.url === "function" ? page.url() : "",
        }), timeoutMs);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

async function inspectPublishSession(page, platform, timeoutMs, contentType) {
  if (!needsRealPublishSessionProbe(platform)) {
    return { ok: true, reason: "当前平台无需真实发布页探测" };
  }
  const deadline = Date.now() + timeoutMs;
  const targetPage = platform === "头条" ? getToutiaoPublishPage(contentType) : null;
  const selectorGroups = targetPage ? targetPage.selectors : [READY_SELECTORS[platform]];
  const loginSelectors = LOGIN_SELECTORS[platform] || [];

  do {
    if (page.isClosed()) break;
    const currentUrl = typeof page.url === "function" ? page.url() : "";
    if (isPlatformLoginUrl(platform, currentUrl)) {
      return {
        ok: false,
        loginRequired: true,
        reason: `${platform}已跳转到登录页`,
        currentUrl,
      };
    }
    if (await hasAnySelector(page, loginSelectors, true)) {
      return {
        ok: false,
        loginRequired: true,
        reason: `${platform}发布页出现登录界面`,
        currentUrl,
      };
    }
    let ready = !targetPage || new URL(currentUrl).pathname === new URL(targetPage.url).pathname;
    for (const selectors of selectorGroups) {
      if (!ready || !await hasAnySelector(page, selectors, Boolean(targetPage && contentType !== "video"))) { ready = false; break; }
    }
    if (ready) {
      return { ok: true, contentType, reason: `${platform} ${contentType} 真实发布页可用`, currentUrl };
    }
    if (timeoutMs === 0) break;
    await page.waitForTimeout(500);
  } while (Date.now() < deadline);

  return {
    ok: false,
    loginRequired: false,
    reason: `${platform} ${contentType} 发布页在 ${Math.round(timeoutMs / 1000)} 秒内未就绪，页面加载异常或编辑控件不可用，尚不能确认登录失效`,
    currentUrl: typeof page.url === "function" ? page.url() : "",
  };
}

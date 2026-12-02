"use strict";

const PROFILE_ENDPOINTS = {
  抖音: "https://creator.douyin.com/aweme/v1/creator/pc/user/info",
  哔哩哔哩: "https://api.bilibili.com/x/web-interface/nav",
  快手: "https://cp.kuaishou.com/rest/v2/creator/pc/authority/account/current",
  头条: "https://mp.toutiao.com/user/profile/auth/info/v2",
  视频号: "https://channels.weixin.qq.com/cgi-bin/mmfinderassistant-bin/auth/auth_data",
};

const observedProfiles = new WeakMap();

/** 只解释客户端身份响应中的业务状态和身份字段，不以 HTTP 200 判定成功。 */
function interpretProfile(data, platform, httpStatus) {
  let valid = false;
  let loginRequired = false;
  let platformAccountId;
  let displayName = "";
  const message = data.status_msg || data.err_message || data.errMsg || data.message || "";
  const businessCode = data.status_code ?? data.code ?? data.result ?? data.err_no ?? data.errCode;
  if (platform === "抖音") {
    platformAccountId = data.uid;
    valid = data.status_code === 0 && Boolean(data.uid) && String(data.uid) !== "0";
  } else if (platform === "哔哩哔哩") {
    platformAccountId = data.data?.mid;
    displayName = data.data?.uname || "";
    valid = data.code === 0 && data.data?.isLogin === true && Boolean(platformAccountId);
    loginRequired = data.code === -101 || data.data?.isLogin === false;
  } else if (platform === "快手") {
    platformAccountId = data.data?.userId;
    displayName = data.data?.userName || "";
    valid = data.result === 1 && data.data?.logined === true && Boolean(platformAccountId);
    loginRequired = data.data?.logined === false;
  } else if (platform === "头条") {
    displayName = data.data?.user_name || "";
    valid = data.err_no === 0 && data.data?.guest === false && Boolean(displayName);
    loginRequired = data.data?.guest === true;
  } else if (platform === "视频号") {
    platformAccountId = data.data?.finderUser?.username;
    displayName = data.data?.finderUser?.nickname || "";
    valid = data.errCode === 0 && Boolean(platformAccountId || displayName);
  }
  loginRequired ||= /未登录|未登陆|登录.*(失效|过期)|登陆.*(失效|过期)|not.?login|login.?expired/i.test(message);
  return { ok: valid, loginRequired: valid ? false : loginRequired, httpStatus, businessCode,
    platformAccountId: platformAccountId == null ? undefined : String(platformAccountId), displayName,
    reason: valid ? `${platform}客户端身份响应验证通过` : loginRequired ? `${platform}身份接口确认未登录`
      : `${platform}身份响应未包含有效身份：HTTP ${httpStatus}，业务码 ${businessCode ?? "缺失"}` };
}

/** 必须在页面导航前挂载；只监听客户端原生请求，不重发接口或保存授权数据。 */
export function prepareBrowserAccountProfile(page, platform) {
  const previous = observedProfiles.get(page);
  if (previous) page.off("response", previous.listener);
  let complete;
  const state = { platform, result: null, promise: new Promise(resolve => { complete = resolve; }) };
  state.listener = async response => {
    if (response.url().split("?")[0].replace(/\/$/, "") !== PROFILE_ENDPOINTS[platform]) return;
    if (!["GET", "POST"].includes(response.request().method())) return;
    try {
      const data = await response.json();
      state.result = interpretProfile(data, platform, response.status());
    } catch {
      state.result = { ok: false, loginRequired: false, httpStatus: response.status(),
        reason: `${platform}客户端身份响应无法解析，尚不能确认登录状态` };
    }
    complete(state.result);
  };
  observedProfiles.set(page, state);
  page.on("response", state.listener);
}

/** 等待已经监听到的响应，超时归为检查异常，不主动调用接口。 */
export async function readBrowserAccountProfile(page, platform, timeoutMs = 15000) {
  const state = observedProfiles.get(page);
  if (!state || state.platform !== platform) {
    return { ok: false, loginRequired: false, reason: `${platform}身份响应监听未在导航前初始化` };
  }
  let timer;
  try {
    const result = state.result || await Promise.race([state.promise, new Promise(resolve => {
      timer = setTimeout(() => resolve({ ok: false, loginRequired: false,
        reason: `${platform}尚未监听到可识别的身份响应` }), timeoutMs);
    })]);
    return { ...result, currentUrl: page.url() };
  } finally {
    clearTimeout(timer);
  }
}

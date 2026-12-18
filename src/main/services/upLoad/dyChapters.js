import { setPublishStage } from "../publishStage.js";

const chapterIdleLimitMs = 180000;

// 在章节弹窗内读取状态并执行操作，不能误点发布页或弹窗底部的取消按钮。
function chapterEditor(action, expectedCount) {
  const visible = node => node.getBoundingClientRect().width > 0 && getComputedStyle(node).visibility !== "hidden";
  const dialog = [...document.querySelectorAll('[role="dialog"], .dy-creator-content-modal-content')]
    .find(node => visible(node) && node.innerText.includes("章节要点") && node.innerText.includes("智能生成"));
  if (action === "closed") return !dialog;
  if (!dialog) return null;
  const text = dialog.innerText.replace(/\s+/g, "");
  const buttons = [...dialog.querySelectorAll("button")].filter(visible);
  const button = name => buttons.find(node => node.innerText.trim() === name &&
    !node.disabled && node.getAttribute("aria-disabled") !== "true");
  const count = Number(text.match(/章节数[：:]?(\d+)/)?.[1] || 0);
  const progress = text.match(/章节要点(\d+)%/)?.[1];
  const failed = text.includes("自动生成章节失败");
  const canSave = count > 0 && !failed && !!button("保存");
  const generating = !!button("取消生成");
  const canStart = !failed && !generating && !count && !!button("智能生成");
  if (action === "ready") return canStart || canSave || generating || failed;
  if (action === "resetDone") return canStart || canSave;
  if (action === "generate" && canStart) button("智能生成").click();
  if (action === "save") {
    if (!canSave || count !== expectedCount) throw new Error("保存时抖音章节状态发生变化，停止发布");
    button("保存").click();
  }
  if (action === "reset" && !count) {
    if (failed) {
      const cancel = buttons.find(node => {
        if (node.innerText.trim() !== "取消") return false;
        let parent = node.parentElement;
        while (parent && parent !== dialog && !parent.innerText.includes("保存")) {
          if (parent.innerText.includes("自动生成章节失败")) return true;
          parent = parent.parentElement;
        }
        return false;
      });
      if (!cancel) throw new Error("无法定位章节失败提示内的取消按钮，停止发布");
      cancel.click();
    } else if (generating) {
      button("取消生成").click();
    }
  }
  return { count, progress, failed, canSave, canStart };
}

// 推荐接口返回后，页面可能只缓存结果，仍需点一次智能生成才能填入章节。
async function generateOnce(page) {
  let recommended = 0;
  let readyAt = 0;
  let applied = false;
  let error = "";
  const onResponse = async response => {
    if (response.request().method() === "OPTIONS") return;
    const path = new URL(response.url()).pathname;
    if (!/^\/aweme\/v1\/chapter\/recommend\/(post|get)\/?$/.test(path)) return;
    if (!response.ok()) {
      error = `抖音章节接口返回 HTTP ${response.status()}`;
      return;
    }
    const body = await response.json().catch(() => null);
    if (!body) return;
    if (body.status_code !== 0) {
      error = `抖音章节接口失败：${body.status_msg || body.status_code}`;
    } else if (path.includes("/get") && body.chapter_list?.length && !recommended) {
      recommended = body.chapter_list.length;
      readyAt ||= Date.now();
      console.log(`[抖音智能章节] 接口返回 ${recommended} 章`);
    }
  };
  page.on("response", onResponse);
  try {
    await page.evaluate(chapterEditor, "generate");
    let lastProgress = Date.now();
    let percent;
    while (true) {
      const state = await page.evaluate(chapterEditor);
      if (!state) throw new Error("抖音章节弹窗意外关闭");
      if (state.failed) return { failure: "抖音提示自动生成章节失败" };
      if (error) throw new Error(error);
      if (state.canSave && (!recommended || state.count === recommended)) {
        return { count: state.count, recommended };
      }
      if (state.progress !== undefined && percent !== state.progress) {
        percent = state.progress;
        lastProgress = Date.now();
        console.log(`[抖音智能章节] 生成进度 ${percent}%`);
        if (percent === "100") readyAt ||= Date.now();
      }
      if (readyAt && !applied && state.canStart && Date.now() - readyAt >= 4000) {
        applied = (await page.evaluate(chapterEditor, "generate"))?.canStart;
        if (applied) console.log("[抖音智能章节] 应用已生成的推荐章节");
      }
      if (Date.now() - Math.max(lastProgress, readyAt) >= chapterIdleLimitMs) {
        if (state.count) throw new Error(`抖音章节无法保存，编辑器 ${state.count} 章，接口推荐 ${recommended} 章`);
        return { failure: `智能章节连续三分钟无进展，最后进度 ${percent === undefined ? "未知" : percent + "%"}` };
      }
      await page.waitForTimeout(500);
    }
  } finally {
    page.off("response", onResponse);
  }
}

export async function generateDyChapters(page) {
  setPublishStage(page, "打开抖音智能章节编辑器");
  await page.waitForFunction(() => {
    const entry = [...document.querySelectorAll("p")].find(node =>
      node.innerText.replace(/\s+/g, "") === "为进度条增加章节信息，让视频结构更清晰" && node.getBoundingClientRect().width > 0);
    if (!entry) return false;
    entry.click();
    return true;
  }, { timeout: 15000 });
  let result;
  for (let attempt = 1; attempt <= 2; attempt++) {
    setPublishStage(page, `等待抖音智能章节生成（第${attempt}次）`);
    await page.waitForFunction(chapterEditor, { timeout: 15000 }, attempt === 1 ? "ready" : "resetDone");
    result = await generateOnce(page);
    if (!result.failure) break;
    if (attempt === 2) throw new Error(`${result.failure}，已在当前页面重试一次，停止发布`);
    console.warn(`[抖音智能章节] ${result.failure}，在当前编辑器重试一次`);
    await page.evaluate(chapterEditor, "reset");
  }
  setPublishStage(page, "保存抖音智能章节并等待编辑器关闭");
  const saved = await page.evaluate(chapterEditor, "save", result.count);
  if (!saved) throw new Error("保存前抖音章节弹窗已关闭");
  await page.waitForFunction(chapterEditor, { timeout: 15000 }, "closed");
  console.log(`[抖音智能章节] 已保存 ${saved.count} 章`);
  return result.recommended
    ? { count: saved.count, requestPath: "/aweme/v1/chapter/recommend/get", statusCode: 0 }
    : { count: saved.count, source: "editor" };
}

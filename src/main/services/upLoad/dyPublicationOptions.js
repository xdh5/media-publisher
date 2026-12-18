import { setPublishStage } from "../publishStage.js";
import path from "path";
import { openDyCoverSlot, waitForDyCoverPreview, verifyDyCoverPreviews } from "./dyCoverSlot.js";
import fs from "fs";
import os from "os";
import crypto from "crypto";
import { pollPageUntil } from "./publishPageWait.js";
import { runWithDyResponse, requireDySuccess } from "./dyApiResponses.js";

async function prepareCover(page, filename, portrait) {
  const source = fs.readFileSync(path.resolve(filename));
  const key = crypto.createHash("sha256").update(source).update(String(portrait)).digest("hex");
  const directory = path.join(os.tmpdir(), "media-publisher-douyin-covers");
  fs.mkdirSync(directory, { recursive: true });
  const output = path.join(directory, `${key}.png`);
  const encoded = await page.evaluate(async (data, vertical) => {
    const image = new Image();
    image.src = data;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = vertical ? 1080 : 1440;
    canvas.height = vertical ? 1440 : 1080;
    const context = canvas.getContext("2d");
    context.fillStyle = "#202020";
    context.fillRect(0, 0, canvas.width, canvas.height);
    const scale = Math.min(canvas.width / image.width, canvas.height / image.height);
    const width = image.width * scale, height = image.height * scale;
    context.drawImage(image, (canvas.width - width) / 2, (canvas.height - height) / 2, width, height);
    return canvas.toDataURL("image/png").split(",")[1];
  }, `data:image/png;base64,${source.toString("base64")}`, portrait);
  fs.writeFileSync(output, Buffer.from(encoded, "base64"));
  return output;
}

async function clickText(page, text, selector = "button") {
  const clicked = await page.evaluate((value, elements) => {
    const node = [...document.querySelectorAll(elements)].find(element =>
      element.textContent.replace(/\s+/g, "") === value &&
      element.getBoundingClientRect().width > 0 && !element.disabled);
    if (!node) return false;
    node.click();
    return true;
  }, text, selector);
  if (!clicked) throw new Error(`未找到抖音「${text}」可用按钮`);
}

export async function generateDyChapters(page) {
  setPublishStage(page, "打开抖音智能章节编辑器");
  await clickText(page, "为进度条增加章节信息，让视频结构更清晰", "p");
  await page.waitForFunction(() => [...document.querySelectorAll("button")]
    .some(node => node.textContent.replace(/\s+/g, "") === "智能生成"), { timeout: 0, polling: 100 });
  const completed = await runWithDyResponse(page, "智能章节推荐结果", async response => {
    if (new URL(response.url()).pathname !== "/aweme/v1/chapter/recommend/get") return false;
    if (!response.ok()) return true;
    const result = await response.json();
    return result.status_code !== 0 || (Array.isArray(result.chapter_list) && result.chapter_list.length > 0);
  }, async () => {
    const started = await runWithDyResponse(page, "启动智能章节生成", response =>
      new URL(response.url()).pathname === "/aweme/v1/chapter/recommend/post" && response.request().method() === "POST",
    () => clickText(page, "智能生成"));
    requireDySuccess(started, "启动智能章节生成");
    setPublishStage(page, "等待抖音智能章节推荐接口返回");
  });
  const body = requireDySuccess(completed, "智能章节推荐结果");
  console.log(`[dy] 推荐接口已返回${body.chapter_list.length}章，等待页面允许保存`);
  setPublishStage(page, "将抖音智能章节推荐结果填入编辑器");
  // 接口结果写入推荐缓存后，编辑器可能仍保留空列表；再次触发智能生成应用已有结果。
  await page.waitForTimeout(4000);
  const ready = await page.evaluate(() => [...document.querySelectorAll("button")].some(node =>
    node.textContent.trim() === "保存" && !node.disabled && node.getBoundingClientRect().width > 0));
  if (!ready) {
    await clickText(page, "智能生成");
    console.log("[dy] 已再次触发智能生成，等待推荐章节填入编辑器");
  }
  await pollPageUntil(page, () => {
    const dialog = [...document.querySelectorAll('[role="dialog"]')].find(node =>
      node.getBoundingClientRect().width > 0 && node.textContent.includes("章节要点"));
    return !!dialog && /章节数[：:]?\s*[1-9]\d*/.test(dialog.innerText) &&
      [...dialog.querySelectorAll("button")].some(node => node.textContent.trim() === "保存" && !node.disabled);
  }, undefined, 250);
  console.log("[抖音章节编辑器就绪]", JSON.stringify(await page.evaluate(() => ({
    chapterCount: Number(document.body.innerText.match(/章节数[：:]?\s*(\d+)/)?.[1] || 0),
    saveEnabled: [...document.querySelectorAll("button")].some(node => node.textContent.trim() === "保存" &&
      !node.disabled && node.getBoundingClientRect().width > 0),
  }))));
  await clickText(page, "保存");
  setPublishStage(page, "保存抖音智能章节并等待编辑器关闭");
  console.log("[dy] 已点击章节保存，等待编辑器关闭");
  await page.waitForFunction(() => ![...document.querySelectorAll("button")].some(node =>
    node.textContent.replace(/\s+/g, "") === "智能生成" && node.getBoundingClientRect().width > 0), { timeout: 0, polling: 100 });
  console.log(`[dy] 智能章节已生成并保存：${body.chapter_list.length}章`);
  return { count: body.chapter_list.length, requestPath: "/aweme/v1/chapter/recommend/get", statusCode: body.status_code };

}

export { clickText };

async function uploadCoverImage(page, editor, filename) {
  await editor.evaluate(modal => {
    const panel = [...modal.querySelectorAll("button,span,div")].find(node =>
      node.getBoundingClientRect().width > 0 && /^上传封面$/.test(node.innerText.replace(/\s|[+＋]/g, "")));
    if (!panel) throw new Error("当前抖音封面弹窗缺少上传封面入口");
    panel.click();
  });
  const input = await page.waitForFunction(modal => {
    const zones = [...modal.querySelectorAll(".semi-upload")].filter(zone =>
      zone.querySelector(".semi-upload-drag-area-main-text")?.getBoundingClientRect().width > 0);
    if (zones.length !== 1) return false;
    return zones[0].querySelector("input.semi-upload-hidden-input[type=file]");
  }, { timeout: 10000 }, editor);
  const receipt = await runWithDyResponse(page, "封面图片上传确认", response => {
    const url = new URL(response.url());
    return ["imagex.bytedanceapi.com", "open.bytedanceapi.com"].includes(url.hostname) &&
      url.searchParams.get("Action") === "CommitImageUpload" && response.request().method() === "POST";
  }, () => input.asElement().uploadFile(path.resolve(filename)));
  const error = receipt.body.ResponseMetadata.Error;
  if (error) throw new Error(`封面图片上传失败：${error.Code}，${error.Message}`);
  const uploaded = receipt.body.Result.Results;
  console.log("[抖音封面上传回执]", JSON.stringify(uploaded.map(item => ({ uri: item.Uri, statusCode: item.UriStatus }))));
  if (!uploaded.length || uploaded.some(item => !item.Uri || ![200, 2000].includes(item.UriStatus))) {
    throw new Error("封面上传确认接口未返回成功的图片URI");
  }
  return { requestPath: receipt.requestPath, httpStatus: receipt.httpStatus,
    images: uploaded.map(item => ({ uri: item.Uri, statusCode: item.UriStatus })) };
}

async function saveDyCover(page, editor) {
  // 上传接口先返回，等待编辑器应用图片后再点当前弹窗的完成按钮。
  await page.waitForTimeout(4000);
  await page.waitForFunction(modal => {
    const done = [...modal.querySelectorAll("button")].find(button =>
      button.innerText.trim() === "完成" && button.getBoundingClientRect().width > 0 &&
      !button.disabled && button.getAttribute("aria-disabled") !== "true" &&
      !button.classList.contains("semi-button-disabled"));
    if (!done) return false;
    done.click();
    return true;
  }, { polling: 250, timeout: 20000 }, editor);
  await page.waitForFunction(modal => !modal.isConnected || !modal.getBoundingClientRect().width,
    { timeout: 15000 }, editor);
  await editor.dispose();
  await page.waitForTimeout(1500);
  await page.waitForFunction(() => {
    const guide = [...document.querySelectorAll("button,[role=button],span")].find(node =>
      node.innerText.trim() === "暂不设置" && node.getBoundingClientRect().width > 0);
    if (!guide) return true;
    guide.click();
    return false;
  }, { polling: 500, timeout: 10000 });
}

export async function uploadDyCovers(page, landscape, portrait) {
  const covers = [
    { source: portrait, orientation: "portrait", ratio: "3:4", label: "竖" },
    { source: landscape, orientation: "landscape", ratio: "4:3", label: "横" },
  ];
  const receipts = [];
  const previews = new Map();
  let portraitCenter = null;
  for (const { source, orientation, ratio, label } of covers) {
    if (!source) continue;
    setPublishStage(page, `定位抖音${label}封面并核对${ratio}预览区`);
    const file = await prepareCover(page, source, orientation === "portrait");
    const { slot, editor } = await openDyCoverSlot(page, ratio, portraitCenter);
    if (orientation === "portrait") portraitCenter = { x: slot.x, y: slot.y };
    console.log("[抖音封面文件]", JSON.stringify({ ratio, file, x: slot.x, y: slot.y }));
    setPublishStage(page, `上传抖音${label}封面图片`);
    const receipt = await uploadCoverImage(page, editor, file);
    setPublishStage(page, `保存并校验抖音${label}封面`);
    await saveDyCover(page, editor);
    const src = await waitForDyCoverPreview(page, ratio, slot.src);
    previews.set(ratio, src);
    receipts.push({ orientation, ...receipt });
  }
  setPublishStage(page, "等待抖音封面同步并复核预览");
  await verifyDyCoverPreviews(page, previews);
  console.log("[抖音封面] 已核对保存后的封面预览", [...previews.keys()]);
  return receipts;
}

export async function configureDyPublication(page, data) {
  const options = data.publishOptions || {};
  if (options.dyAiChapters) data.dyChapters = await generateDyChapters(page);
  if (options.coverPath || options.portraitCoverPath) data.dyCovers = await uploadDyCovers(page, options.coverPath, options.portraitCoverPath);
}

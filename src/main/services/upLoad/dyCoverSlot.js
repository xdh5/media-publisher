// 在抖音发布页执行。只检查封面区内带独立比例标签的卡片，排除推荐图和发文助手。
function findCoverSlot({ ratio, exclude, previous }) {
  const portrait = ratio === "3:4";
  const other = portrait ? "4:3" : "3:4";
  const slots = [];
  for (const box of document.querySelectorAll('[class*="coverControl-"] [class^="cover-"]:not([class^="cover-tip-"])')) {
    const rect = box.getBoundingClientRect();
    const shape = rect.width / rect.height;
    if (rect.width < 45 || rect.height < 45 || getComputedStyle(box).visibility === "hidden") continue;
    if (portrait ? shape < 0.45 || shape > 0.92 : shape < 1.08 || shape > 2.2) continue;
    const x = rect.left + rect.width / 2;
    const y = rect.top + rect.height / 2;
    if (exclude && Math.hypot(x - exclude.x, y - exclude.y) < 35) continue;
    let card = box;
    while (card) {
      const label = card.textContent.replace(/\s+/g, "").replace(/：/g, ":");
      if (label.includes(other) || /发文助手|智能推荐/.test(label)) break;
      if (label.includes(ratio)) {
        const img = [...card.querySelectorAll("img")].find(node => {
          const bounds = node.getBoundingClientRect();
          return bounds.width >= rect.width * 0.7 && bounds.height >= rect.height * 0.7 &&
            bounds.left <= x && bounds.right >= x && bounds.top <= y && bounds.bottom >= y;
        });
        const src = img?.currentSrc || img?.src || "";
        if (!slots.some(slot => Math.hypot(x - slot.x, y - slot.y) < 35)) {
          slots.push({ x, y, src: src.split("?")[0], loaded: Boolean(img?.complete && img.naturalWidth) });
        }
        break;
      }
      if (card.matches('[class*="coverControl-"]')) break;
      card = card.parentElement;
    }
  }
  if (slots.length !== 1) return false;
  const slot = slots[0];
  if (previous !== undefined && (!slot.loaded || !slot.src.startsWith("https://") || slot.src === previous)) return false;
  return slot;
}

async function waitForSlot(page, options) {
  const handle = await page.waitForFunction(findCoverSlot, { polling: 250, timeout: 20000 }, options)
    .catch(error => {
      if (error.name !== "TimeoutError") throw error;
      const reason = options.previous === undefined ? "未定位到唯一入口" : "预览图未更新";
      throw new Error(`抖音 ${options.ratio} 封面${reason}`);
    });
  const slot = await handle.jsonValue();
  await handle.dispose();
  return slot;
}

export async function openDyCoverSlot(page, ratio, exclude) {
  const area = await page.waitForSelector('[class*="coverControl-"]', { visible: true, timeout: 15000 });
  await area.evaluate(node => node.scrollIntoView({ block: "center", behavior: "instant" }));
  const slot = await waitForSlot(page, { ratio, exclude });
  await page.mouse.move(slot.x, slot.y);
  await page.waitForTimeout(250);
  await page.mouse.click(slot.x, slot.y);
  const editor = await page.waitForFunction(expected => {
    const modals = [...document.querySelectorAll(".dy-creator-content-modal")].filter(node =>
      node.getBoundingClientRect().width > 0 && getComputedStyle(node).visibility !== "hidden");
    if (modals.length !== 1) return false;
    const text = modals[0].innerText.replace(/\s+/g, "").replace(/：/g, ":");
    const label = expected === "3:4" ? "竖封面" : "横封面";
    // 横版弹窗也会显示「设置竖封面」，以预览区的方向和比例为准。
    const preview = text.replace(/[（(]/g, "").includes(label + "预览" + expected);
    return preview && text.includes("上传封面") && modals[0];
  }, { timeout: 15000 }, ratio);
  return { slot, editor: editor.asElement() };
}

export async function waitForDyCoverPreview(page, ratio, previous) {
  return (await waitForSlot(page, { ratio, previous })).src;
}

export async function verifyDyCoverPreviews(page, previews) {
  // 等抖音异步写入编辑状态，再检查后一次保存有没有覆盖前一张。
  await page.waitForTimeout(25000);
  for (const [ratio, src] of previews) {
    const slot = await page.evaluate(findCoverSlot, { ratio });
    if (!slot.loaded || slot.src !== src) throw new Error(`抖音 ${ratio} 封面保存后预览发生变化，停止发布`);
  }
}

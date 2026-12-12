// ==UserScript==
// @name         小红书本地发布
// @namespace    https://github.com/xdh5/media-publisher
// @version      1.0.0
// @description  在当前已登录的小红书创作页面选择本地素材、填写笔记并自动发布。
// @match        https://creator.xiaohongshu.com/*
// @run-at       document-start
// @sandbox      raw
// @grant        none
// @noframes
// @license      GPL-2.0-only
// ==/UserScript==

(() => {
  'use strict';

  const capturedRoots = new Set();
  const attachShadow = Element.prototype.attachShadow;
  Element.prototype.attachShadow = function (options) {
    const root = attachShadow.call(this, options);
    capturedRoots.add(root);
    return root;
  };

  let panel;
  let running = false;
  let controller;
  let submitted = false;

  function pageElements(selector) {
    const roots = [document, ...capturedRoots].filter(root => root === document || root.host.isConnected);
    const visited = new Set();
    const result = new Set();
    for (let index = 0; index < roots.length; index += 1) {
      const root = roots[index];
      if (visited.has(root)) continue;
      visited.add(root);
      for (const element of root.querySelectorAll(selector)) {
        if (!panel?.contains(element)) result.add(element);
      }
      for (const element of root.querySelectorAll('*')) {
        if (element.shadowRoot) roots.push(element.shadowRoot);
      }
    }
    return [...result];
  }

  function visible(element) {
    const bounds = element.getBoundingClientRect();
    return bounds.width > 8 && bounds.height > 8 && getComputedStyle(element).visibility !== 'hidden';
  }

  function status(message) {
    panel.querySelector('[data-status]').textContent = message;
  }

  function interruption() {
    const message = pageElements('[role="dialog"], .captcha, [class*="captcha"], .login-container')
      .filter(visible).map(element => element.textContent).join(' ');
    if (/验证码|安全验证|扫码登录|登录后|手机号登录|滑块/.test(message) || /\/login(?:[/?]|$)/.test(location.pathname)) {
      throw new Error('页面需要登录或安全验证，请在网页完成后重新开始。');
    }
    const platformError = pageElements('[role="alert"], .d-message, .el-message, .ant-message-notice')
      .find(element => visible(element) && /发布失败|上传失败|操作频繁|账号异常|限制发布/.test(element.textContent));
    if (platformError) throw new Error(`平台提示：${platformError.textContent.trim()}`);
  }

  async function waitFor(find, description, timeout = 60000) {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) {
      controller.signal.throwIfAborted();
      interruption();
      const result = find();
      if (result) return result;
      await new Promise(resolve => setTimeout(resolve, 500));
    }
    throw new Error(`${description}超时，请检查网页提示。`);
  }

  function titleInput() {
    return pageElements('input[placeholder*="标题"], textarea[placeholder*="标题"]')
      .find(visible);
  }

  function contentEditor() {
    return pageElements('.ql-editor[contenteditable="true"], .tiptap[contenteditable="true"], [contenteditable="true"][role="textbox"]')
      .find(visible);
  }

  function publishButton() {
    return pageElements('button, [role="button"]')
      .find(element => visible(element) && /^发布$/.test(element.textContent.trim()));
  }

  function enabled(element) {
    return element && !element.disabled && element.getAttribute('aria-disabled') !== 'true'
      && !element.classList.contains('disabled');
  }

  function fillTitle(element, text) {
    const prototype = element.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(prototype, 'value').set.call(element, text);
    element.dispatchEvent(new Event('input', { bubbles: true }));
    element.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function fillContent(element, text) {
    element.focus();
    const selection = window.getSelection();
    const range = document.createRange();
    range.selectNodeContents(element);
    selection.removeAllRanges();
    selection.addRange(range);
    if (!document.execCommand('insertText', false, text)) {
      throw new Error('正文编辑器未接受输入，请检查网页编辑器。');
    }
    element.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
    element.blur();
  }

  async function publish() {
    const files = [...panel.querySelector('[data-files]').files];
    const title = panel.querySelector('[data-title]').value.trim();
    const content = panel.querySelector('[data-content]').value.trim();
    const mode = panel.querySelector('[data-mode]').value;
    if (!location.pathname.startsWith('/publish/publish')) throw new Error('请先打开小红书创作中心的发布页面。');
    if (submitted) throw new Error('本页已点击过发布。请先核实平台结果，发布下一篇时重新打开发布页。');
    if (!title || !content || !files.length) throw new Error('请填写标题、正文并选择素材。');
    if ([...title].length > 20) throw new Error('标题最多填写 20 个字符。');
    const requiredType = mode === 'video' ? 'video/' : 'image/';
    if (files.some(file => !file.type.startsWith(requiredType)) || (mode === 'video' && files.length !== 1)) {
      throw new Error(mode === 'video' ? '视频模式请选择一个视频。' : '图文模式请选择图片。');
    }
    if (titleInput() || contentEditor()) throw new Error('当前页面已有编辑内容，请重新打开空白发布页后开始。');
    status('正在检查当前发布页和登录状态……');
    const tabText = mode === 'video' ? '上传视频' : '上传图文';
    const tab = await waitFor(() => pageElements('.creator-tab, [role="tab"], .tab-item')
      .find(element => visible(element) && element.textContent.trim() === tabText), '查找发布类型');
    tab.click();
    const upload = await waitFor(() => pageElements('input[type="file"]')
      .find(element => {
        const accept = (element.accept || '').toLowerCase();
        return !element.disabled && (mode === 'video' ? /video|mp4|mov/.test(accept) : /image|jpg|jpeg|png|webp/.test(accept));
      }), '查找素材上传入口');
    // 文件来自用户主动选择，交给当前页面原有上传控件处理。
    status('当前发布页可用。正在上传素材，请保持页面打开……');
    const transfer = new DataTransfer();
    files.forEach(file => transfer.items.add(file));
    upload.files = transfer.files;
    upload.dispatchEvent(new Event('change', { bubbles: true }));
    await waitFor(() => titleInput() && contentEditor(), '等待素材处理和编辑器', 15 * 60 * 1000);
    status('正在填写标题和正文……');
    fillTitle(titleInput(), title);
    fillContent(contentEditor(), content);
    const normalize = text => text.replace(/\s+/g, ' ').trim();
    if (titleInput().value !== title || normalize(contentEditor().innerText) !== normalize(content)) {
      throw new Error('页面内容与填写内容不一致，已停止，请检查标题和正文。');
    }
    status('正在等待上传完成和发布按钮可用……');
    const button = await waitFor(() => {
      const candidate = publishButton();
      const uploading = pageElements('[role="progressbar"], .upload-progress, .uploading').some(visible);
      return enabled(candidate) && !uploading ? candidate : null;
    }, '等待发布就绪', 15 * 60 * 1000);
    controller.signal.throwIfAborted();
    interruption();
    if (titleInput()?.value !== title || normalize(contentEditor()?.innerText || '') !== normalize(content)) {
      throw new Error('上传处理后页面内容发生变化，已停止，请检查标题和正文。');
    }
    submitted = true;
    button.click();
    status('已提交发布，正在等待平台成功提示；请勿重复点击……');
    await waitFor(() => pageElements('[role="alert"], .d-message, .el-message, .publish-success, .success-title, h1, h2, h3, p, div')
      .find(element => visible(element) && element.childElementCount === 0
        && /^(发布成功|笔记发布成功|发布成功，.*|发布成功！.*)$/.test(element.textContent.trim())), '等待平台发布成功提示', 120000);
    status('平台已显示发布成功。');
  }

  function mount() {
    panel = document.createElement('section');
    panel.id = 'media-publisher-xiaohongshu';
    panel.style.cssText = 'position:fixed;right:20px;top:80px;width:300px;z-index:2147483647;background:white;color:#222;border:1px solid #ddd;border-radius:12px;padding:16px;box-shadow:0 4px 24px #0003;font:14px/1.6 sans-serif;max-height:80vh;overflow:auto';
    panel.innerHTML = `
      <strong>小红书本地发布</strong>
      <details open><summary>使用当前网页登录的账号</summary>
        <p>选择素材并填写内容，点击开始后会自动提交发布。</p>
        <a href="/publish/publish?source=official" target="_self">打开空白发布页</a>
        <label style="display:block">类型 <select data-mode><option value="video">视频</option><option value="image">图文</option></select></label>
        <label style="display:block">素材 <input data-files type="file" accept="video/*"></label>
        <label style="display:block">标题 <input data-title type="text" style="box-sizing:border-box;width:100%"></label>
        <label style="display:block">正文 <textarea data-content rows="6" style="box-sizing:border-box;width:100%" placeholder="填写正文，可包含 #话题文字"></textarea></label>
        <button data-start type="button">开始自动发布</button>
        <button data-stop type="button" disabled>停止</button>
      </details>
      <p data-status role="status" style="white-space:pre-wrap;margin-bottom:0">请先在网页登录，再打开空白发布页。</p>`;
    document.body.append(panel);
    const start = panel.querySelector('[data-start]');
    const stop = panel.querySelector('[data-stop]');
    const mode = panel.querySelector('[data-mode]');
    const files = panel.querySelector('[data-files]');
    mode.addEventListener('change', () => {
      files.value = '';
      files.multiple = mode.value === 'image';
      files.accept = mode.value === 'video' ? 'video/*' : 'image/*';
    });
    stop.addEventListener('click', () => controller?.abort());
    start.addEventListener('click', async () => {
      if (running) return;
      running = true;
      controller = new AbortController();
      start.disabled = true;
      stop.disabled = false;
      for (const field of panel.querySelectorAll('input, textarea, select')) field.disabled = true;
      try {
        await publish();
      } catch (error) {
        status(`${error.name === 'AbortError' ? '已停止自动操作。' : error.message}${submitted ? '\n已点击过发布，请到平台核实结果；脚本不会重复提交。' : ''}`);
      } finally {
        running = false;
        start.disabled = submitted;
        stop.disabled = true;
        for (const field of panel.querySelectorAll('input, textarea, select')) field.disabled = false;
      }
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount, { once: true });
  else mount();
})();

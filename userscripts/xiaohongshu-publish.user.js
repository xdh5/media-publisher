// ==UserScript==
// @name         小红书本地发布
// @namespace    https://github.com/xdh5/media-publisher
// @version      1.2.0
// @description  使用当前网页账号发布图文或批量视频，支持官方定时发布、操作停顿和分批休息。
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
  let pacing;
  const completedFiles = new Set();

  function readPacing() {
    const values = {};
    for (const input of panel.querySelectorAll('[data-pace]')) {
      const value = Number(input.value);
      if (input.value === '' || !Number.isInteger(value) || value < 0) throw new Error('停顿和休息参数需填写非负整数。');
      values[input.dataset.pace] = value;
    }
    if (values.actionMin > values.actionMax || values.videoMin > values.videoMax) {
      throw new Error('停顿时间下限不能大于上限。');
    }
    return values;
  }

  async function pause(seconds, description) {
    const deadline = Date.now() + seconds * 1000;
    while (Date.now() < deadline) {
      controller.signal.throwIfAborted();
      interruption();
      status(`${description}，剩余 ${Math.ceil((deadline - Date.now()) / 1000)} 秒。可点击停止。`);
      await new Promise(resolve => setTimeout(resolve, Math.min(500, deadline - Date.now())));
    }
    controller.signal.throwIfAborted();
  }

  async function randomPause(minimum, maximum, description) {
    await pause(minimum + Math.random() * (maximum - minimum), description);
  }

  async function actionPause(description) {
    await randomPause(pacing.actionMin, pacing.actionMax, description);
  }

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

  function publishButton(scheduled) {
    const names = scheduled ? /^(定时发布|预约发布|确认定时发布|发布)$/ : /^(发布|立即发布)$/;
    return pageElements('button, [role="button"]')
      .find(element => visible(element) && names.test(element.textContent.trim()));
  }

  function scheduleSwitch() {
    const wrapper = pageElements('.custom-switch-wrapper')
      .find(element => visible(element) && element.textContent.includes('定时发布'));
    return wrapper?.querySelector('.d-switch, [role="switch"]')
      || pageElements('.post-time-wrapper .d-switch, .post-time-wrapper [role="switch"]').find(visible);
  }

  function scheduleEnabled() {
    const element = scheduleSwitch();
    return Boolean(element && (element.getAttribute('aria-checked') === 'true'
      || element.querySelector('input')?.checked
      || /(?:^|[\s_-])(checked|active|on)(?:$|[\s_-])/.test(element.className)));
  }

  function scheduleInput() {
    return pageElements('.date-picker-container input, .d-datepicker-input-filter input')
      .find(visible);
  }

  function validateSchedule(value) {
    const timestamp = Date.parse(`${value}:00+08:00`);
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value) || !Number.isFinite(timestamp) || timestamp <= Date.now()) {
      throw new Error('请选择未来的预约时间，按北京时间填写。');
    }
  }

  function scheduleReady(value) {
    const input = scheduleInput();
    const expected = value.replace('T', ' ');
    const actual = input?.value.trim().replace('T', ' ');
    const submit = pageElements('xhs-publish-btn').find(visible);
    return scheduleEnabled() && input && !input.disabled
      && (!submit || /定时发布|预约发布/.test(submit.getAttribute('submit-text') || ''))
      && (actual === expected || actual === `${expected}:00`);
  }

  async function configureSchedule(value) {
    if (!value) {
      if (scheduleEnabled()) {
        await actionPause('关闭定时发布前停顿');
        scheduleSwitch().click();
        await waitFor(() => !scheduleEnabled(), '关闭定时发布', 10000);
      }
      return;
    }
    validateSchedule(value);
    status('正在设置平台官方定时发布……');
    const toggle = await waitFor(scheduleSwitch, '查找官方定时发布开关', 15000);
    if (!scheduleEnabled()) {
      await actionPause('开启定时发布前停顿');
      toggle.click();
    }
    await waitFor(scheduleEnabled, '开启官方定时发布', 10000);
    const input = await waitFor(scheduleInput, '查找预约时间输入框', 10000);
    if (input.readOnly || input.disabled) throw new Error('平台预约时间控件不可直接填写，已停止，请在网页检查。');
    await actionPause('填写预约时间前停顿');
    input.focus();
    fillTitle(input, input.type === 'datetime-local' ? value : value.replace('T', ' '));
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true }));
    input.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', code: 'Enter', bubbles: true }));
    input.blur();
    titleInput().focus();
    await waitFor(() => scheduleReady(value), '确认平台预约时间', 10000);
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

  function validateJob(job) {
    const { files, title, content, mode, scheduleAt } = job;
    if (scheduleAt) validateSchedule(scheduleAt);
    if (!title || !content || !files.length) throw new Error('请填写每篇笔记的标题、正文并选择素材。');
    if ([...title].length > 20) throw new Error(`标题超过 20 个字符：${title}`);
    const requiredType = mode === 'video' ? 'video/' : 'image/';
    if (files.some(file => !file.type.startsWith(requiredType)) || (mode === 'video' && files.length !== 1)) {
      throw new Error(mode === 'video' ? '每篇视频笔记需要一个视频。' : '图文模式请选择图片。');
    }
  }

  async function publish(job) {
    const { files, title, content, mode, scheduleAt } = job;
    const scheduled = Boolean(scheduleAt);
    validateJob(job);
    if (!location.pathname.startsWith('/publish/publish')) throw new Error('请先打开小红书创作中心的发布页面。');
    if (submitted) throw new Error('本页已点击过发布。请先核实平台结果，发布下一篇时重新打开发布页。');
    if (titleInput() || contentEditor()) throw new Error('当前页面已有编辑内容，请重新打开空白发布页后开始。');
    status('正在检查当前发布页和登录状态……');
    const tabText = mode === 'video' ? '上传视频' : '上传图文';
    const tab = await waitFor(() => pageElements('.creator-tab, [role="tab"], .tab-item')
      .find(element => visible(element) && element.textContent.trim() === tabText), '查找发布类型');
    await actionPause('切换发布类型前停顿');
    tab.click();
    const upload = await waitFor(() => pageElements('input[type="file"]')
      .find(element => {
        const accept = (element.accept || '').toLowerCase();
        return !element.disabled && (mode === 'video' ? /video|mp4|mov/.test(accept) : /image|jpg|jpeg|png|webp/.test(accept));
      }), '查找素材上传入口');
    // 文件来自用户主动选择，交给当前页面原有上传控件处理。
    await actionPause('上传素材前停顿');
    status('当前发布页可用。正在上传素材，请保持页面打开……');
    const transfer = new DataTransfer();
    files.forEach(file => transfer.items.add(file));
    upload.files = transfer.files;
    upload.dispatchEvent(new Event('change', { bubbles: true }));
    await waitFor(() => titleInput() && contentEditor(), '等待素材处理和编辑器', 15 * 60 * 1000);
    status('正在填写标题和正文……');
    await actionPause('填写标题前停顿');
    fillTitle(titleInput(), title);
    await actionPause('填写正文前停顿');
    fillContent(contentEditor(), content);
    const normalize = text => text.replace(/\s+/g, ' ').trim();
    if (titleInput().value !== title || normalize(contentEditor().innerText) !== normalize(content)) {
      throw new Error('页面内容与填写内容不一致，已停止，请检查标题和正文。');
    }
    status('正在等待素材上传完成……');
    await waitFor(() => {
      const candidate = publishButton(false) || publishButton(true);
      const uploading = pageElements('[role="progressbar"], .upload-progress, .uploading').some(visible);
      return enabled(candidate) && !uploading ? candidate : null;
    }, '等待发布就绪', 15 * 60 * 1000);
    await configureSchedule(scheduleAt);
    await waitFor(() => {
      const candidate = publishButton(scheduled);
      return enabled(candidate) ? candidate : null;
    }, '等待发布按钮可用');
    await actionPause('提交发布前停顿');
    controller.signal.throwIfAborted();
    interruption();
    if (titleInput()?.value !== title || normalize(contentEditor()?.innerText || '') !== normalize(content)) {
      throw new Error('上传处理后页面内容发生变化，已停止，请检查标题和正文。');
    }
    if (scheduled) {
      validateSchedule(scheduleAt);
      if (!scheduleReady(scheduleAt)) throw new Error('平台定时开关或预约时间未生效，已停止提交。');
    } else if (scheduleEnabled()) {
      throw new Error('平台仍处于定时发布模式，已停止提交。');
    }
    const button = publishButton(scheduled);
    if (!enabled(button)) throw new Error('发布按钮状态发生变化，已停止提交。');
    submitted = true;
    button.click();
    status(`已提交${scheduled ? '官方定时发布' : '发布'}，正在等待平台成功提示；请勿重复点击……`);
    await waitFor(() => location.pathname === '/publish/success'
      || pageElements('[role="alert"], .d-message, .el-message, .publish-success, .success-title, h1, h2, h3, p, div')
      .find(element => visible(element) && element.childElementCount === 0
        && /^(发布成功|笔记发布成功|发布成功，.*|发布成功！.*|定时发布设置成功|定时发布成功|预约成功|预约发布成功)$/.test(element.textContent.trim())), '等待平台发布成功提示', 120000);
    status(scheduled ? `平台已显示提交成功，预约时间：${scheduleAt.replace('T', ' ')}（北京时间）。请到内容管理核实定时笔记。` : '平台已显示发布成功。');
  }

  function renderQueue() {
    const container = panel.querySelector('[data-queue]');
    container.replaceChildren();
    const files = [...panel.querySelector('[data-files]').files];
    if (panel.querySelector('[data-mode]').value !== 'video' || files.length < 2) return;
    files.forEach((file, index) => {
      const row = document.createElement('fieldset');
      row.dataset.queueIndex = index;
      row.style.cssText = 'margin:8px 0;min-width:0';
      row.innerHTML = `<legend></legend>
        <label>标题<input data-job-title style="box-sizing:border-box;width:100%"></label>
        <label>正文<textarea data-job-content rows="3" style="box-sizing:border-box;width:100%" placeholder="留空沿用上方正文"></textarea></label>
        <label>预约时间（北京时间，仅定时发布使用，留空沿用上方时间）<input data-job-schedule type="datetime-local" step="60" style="width:100%"></label>
        <span data-job-result>待发布</span>`;
      row.querySelector('legend').textContent = `${index + 1}. ${file.name}`;
      row.querySelector('[data-job-title]').value = [...file.name.replace(/\.[^.]+$/, '')].slice(0, 20).join('');
      container.append(row);
    });
  }

  function readJobs() {
    const files = [...panel.querySelector('[data-files]').files];
    const mode = panel.querySelector('[data-mode]').value;
    const content = panel.querySelector('[data-content]').value.trim();
    const scheduled = panel.querySelector('[data-publish-mode]').value === 'scheduled';
    const scheduleAt = scheduled ? panel.querySelector('[data-schedule-at]').value : '';
    const rows = [...panel.querySelectorAll('[data-queue-index]')];
    const jobs = rows.length ? rows.map((row, index) => ({
      files: [files[index]], mode,
      title: row.querySelector('[data-job-title]').value.trim(),
      content: row.querySelector('[data-job-content]').value.trim() || content,
      scheduleAt: scheduled ? row.querySelector('[data-job-schedule]').value || scheduleAt : '',
      result: row.querySelector('[data-job-result]'),
    })) : [{ files, mode, content, scheduleAt, title: panel.querySelector('[data-title]').value.trim() }];
    jobs.forEach(job => {
      if (scheduled) validateSchedule(job.scheduleAt);
      validateJob(job);
    });
    return jobs.filter(job => !job.files.every(file => completedFiles.has(file)));
  }

  async function runQueue(jobs) {
    for (let index = 0; index < jobs.length; index += 1) {
      const job = jobs[index];
      panel.querySelector('[data-progress]').textContent = `当前 ${index + 1} / ${jobs.length}：${job.title}`;
      if (job.result) job.result.textContent = '处理中';
      try {
        await publish(job);
      } catch (error) {
        if (job.result) job.result.textContent = submitted ? '已提交，需核实结果' : '已停止';
        throw error;
      }
      job.files.forEach(file => completedFiles.add(file));
      if (job.result) job.result.textContent = job.scheduleAt ? '官方预约已提交' : '平台提示发布成功';
      if (index === jobs.length - 1) break;
      await randomPause(pacing.videoMin, pacing.videoMax, '两条视频之间休息');
      if (pacing.restEvery > 0 && (index + 1) % pacing.restEvery === 0) {
        await pause(pacing.restSeconds, '连续发布后的长休息');
      }
      status('正在等待平台返回空白发布页……');
      const blankPage = () => location.pathname.startsWith('/publish/publish') && !titleInput() && !contentEditor();
      const next = await waitFor(() => blankPage() ? true : pageElements('a, button, [role="button"]')
        .find(element => visible(element) && /^(再发一篇|继续发布|发布下一篇)$/.test(element.textContent.trim())),
      '查找下一篇发布入口', 60000);
      if (next !== true) {
        await actionPause('打开下一篇发布页前停顿');
        next.click();
      }
      await waitFor(blankPage, '返回空白发布页', 60000);
      submitted = false;
    }
    status(`本次 ${jobs.length} 篇笔记均已收到平台成功提示。预约笔记请到内容管理核实排期。`);
  }

  function mount() {
    panel = document.createElement('section');
    panel.id = 'media-publisher-xiaohongshu';
    panel.style.cssText = 'position:fixed;right:20px;top:80px;width:320px;z-index:2147483647;background:white;color:#222;border:1px solid #ddd;border-radius:12px;padding:16px;box-shadow:0 4px 24px #0003;font:14px/1.6 sans-serif;max-height:80vh;overflow:auto';
    panel.innerHTML = `
      <strong>小红书本地发布</strong>
      <details open><summary>使用当前网页登录的账号</summary>
        <p>视频可多选并逐条编辑；多张图片合成一篇图文。点击开始后自动依次提交。</p>
        <a href="/publish/publish?source=official" target="_self">打开空白发布页</a>
        <label style="display:block">类型 <select data-mode><option value="video">视频</option><option value="image">图文</option></select></label>
        <label style="display:block">素材 <input data-files type="file" accept="video/*" multiple></label>
        <label style="display:block">标题（批量视频在下方逐条填写）<input data-title type="text" style="box-sizing:border-box;width:100%"></label>
        <label style="display:block">正文（批量视频可逐条覆盖）<textarea data-content rows="6" style="box-sizing:border-box;width:100%" placeholder="填写正文，可包含 #话题文字"></textarea></label>
        <label style="display:block">发布方式 <select data-publish-mode><option value="immediate">立即发布</option><option value="scheduled">官方定时发布</option></select></label>
        <label data-schedule-label hidden>预约时间（北京时间）<input data-schedule-at type="datetime-local" step="60" style="box-sizing:border-box;width:100%"></label>
        <div data-queue></div>
        <details><summary>停顿和休息设置（秒）</summary>
          <label>操作间停顿下限 <input data-pace="actionMin" type="number" min="0" step="1" value="2" style="width:70px"></label><br>
          <label>操作间停顿上限 <input data-pace="actionMax" type="number" min="0" step="1" value="5" style="width:70px"></label><br>
          <label>视频间休息下限 <input data-pace="videoMin" type="number" min="0" step="1" value="60" style="width:70px"></label><br>
          <label>视频间休息上限 <input data-pace="videoMax" type="number" min="0" step="1" value="120" style="width:70px"></label><br>
          <label>每发几条长休息（0 关闭）<input data-pace="restEvery" type="number" min="0" step="1" value="5" style="width:60px"></label><br>
          <label>长休息时长 <input data-pace="restSeconds" type="number" min="0" step="1" value="300" style="width:70px"></label>
        </details>
        <p data-progress role="status"></p>
        <button data-start type="button">开始自动发布</button>
        <button data-stop type="button" disabled>停止</button>
      </details>
      <p data-status role="status" style="white-space:pre-wrap;margin-bottom:0">请先在网页登录，再打开空白发布页。</p>`;
    document.body.append(panel);
    const start = panel.querySelector('[data-start]');
    const stop = panel.querySelector('[data-stop]');
    const mode = panel.querySelector('[data-mode]');
    const files = panel.querySelector('[data-files]');
    files.addEventListener('change', renderQueue);
    panel.querySelector('[data-publish-mode]').addEventListener('change', event => {
      panel.querySelector('[data-schedule-label]').hidden = event.target.value !== 'scheduled';
    });
    mode.addEventListener('change', () => {
      files.value = '';
      files.accept = mode.value === 'video' ? 'video/*' : 'image/*';
      renderQueue();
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
        pacing = readPacing();
        const jobs = readJobs();
        if (!jobs.length) throw new Error('没有待发布的笔记。');
        await runQueue(jobs);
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

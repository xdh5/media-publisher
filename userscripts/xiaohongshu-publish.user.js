// ==UserScript==
// @name         小红书本地发布
// @namespace    https://github.com/xdh5/media-publisher
// @version      1.4.0
// @description  使用当前网页账号发布批量视频，支持话题标签、可选官方预约、操作停顿和分批休息。
// @match        https://creator.xiaohongshu.com/*
// @run-at       document-start
// @sandbox      raw
// @grant        GM_xmlhttpRequest
// @connect      127.0.0.1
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
  const clientId = crypto.randomUUID();
  let bridge;
  let bridgeJobs = [];

  function bridgeRequest(method, path, body, responseType = 'json') {
    const signal = responseType === 'blob' ? controller?.signal : null;
    let abort;
    const pending = new Promise((resolve, reject) => {
      const request = GM_xmlhttpRequest({
        method, url: `${bridge.base}${path}`, responseType, timeout: responseType === 'blob' ? 900000 : 15000,
        headers: { 'X-Publisher-Token': bridge.token, 'X-Publisher-Client': clientId, 'Content-Type': 'application/json' },
        data: body ? JSON.stringify(body) : undefined,
        onload: response => response.status >= 200 && response.status < 300
          ? resolve(response.response)
          : reject(new Error(responseType === 'json' ? response.response?.error || `本机连接错误 ${response.status}` : `视频传输失败 ${response.status}`)),
        onerror: () => reject(new Error('无法连接本机任务服务，请检查 CLI 是否仍在运行以及扩展连接权限。')),
        ontimeout: () => reject(new Error('本机任务连接超时。')),
        onabort: () => reject(new DOMException('已停止视频传输', 'AbortError')),
      });
      abort = () => { request.abort(); reject(new DOMException('已停止视频传输', 'AbortError')); };
      signal?.addEventListener('abort', abort, { once: true });
      if (signal?.aborted) abort();
    });
    return pending.finally(() => signal?.removeEventListener('abort', abort));
  }

  async function connectBridge() {
    const address = new URL(panel.querySelector('[data-bridge-url]').value.trim());
    if (address.protocol !== 'http:' || address.hostname !== '127.0.0.1' || !address.port || !address.hash.slice(1)) {
      throw new Error('请填写 CLI 生成的本机任务连接地址。');
    }
    bridgeJobs = [];
    panel.querySelector('[data-files]').value = '';
    renderQueue();
    bridge = { base: address.origin, token: address.hash.slice(1) };
    const session = await bridgeRequest('GET', '/session');
    if (session.jobs.some(job => !['queued', 'observed_success'].includes(job.status))) {
      throw new Error('会话存在执行中、已停止或结果不明的任务，请先核实平台结果，再准备新的待发清单。');
    }
    await bridgeRequest('POST', '/claim', {});
    bridgeJobs = session.jobs.filter(job => job.status === 'queued');
    panel.querySelector('[data-files]').value = '';
    renderQueue();
    status(`已连接本机任务，待发 ${bridgeJobs.length} 条。点击开始后由本油猴脚本执行。`);
  }

  async function reportBridge(job, state, message = '') {
    if (!job.remote) return;
    await bridgeRequest('POST', '/events', { id: job.remote.id, status: state, message,
      title: job.title, schedule_at: job.scheduleAt });
  }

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

  function aiDeclarationControl() {
    return pageElements('.d-select-wrapper').find(element => {
      if (!visible(element)) return false;
      const label = element.querySelector('.d-select-content') || element;
      return /^(添加内容类型声明|内容来源声明|笔记含AI合成内容|虚构演绎，仅供娱乐|内容包含营销广告)$/.test(label.textContent.replace(/\s/g, ''));
    });
  }

  function aiDeclarationSelected() {
    const control = aiDeclarationControl();
    return control && (control.querySelector('.d-select-content') || control).textContent.replace(/\s/g, '') === '笔记含AI合成内容';
  }

  async function configureAiDeclaration() {
    const control = await waitFor(aiDeclarationControl, '查找 AI 内容声明', 15000);
    if (aiDeclarationSelected()) return;
    await actionPause('设置 AI 内容声明前停顿');
    (control.querySelector('.d-select-content') || control).click();
    const option = await waitFor(() => pageElements('.declaration-drop-down .d-option-content')
      .find(element => visible(element) && element.textContent.replace(/\s/g, '') === '笔记含AI合成内容'), '查找 AI 声明选项', 10000);
    await actionPause('选择 AI 声明前停顿');
    option.click();
    await waitFor(() => aiDeclarationSelected() && !pageElements('.declaration-drop-down').some(visible), '确认 AI 内容声明', 10000);
  }

  function fillTitle(element, text) {
    const prototype = element.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(prototype, 'value').set.call(element, text);
    element.dispatchEvent(new Event('input', { bubbles: true }));
    element.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function insertEditorText(element, text) {
    element.focus();
    const selection = window.getSelection();
    const range = document.createRange();
    range.selectNodeContents(element);
    range.collapse(false);
    selection.removeAllRanges();
    selection.addRange(range);
    if (!document.execCommand('insertText', false, text)) {
      throw new Error('话题编辑器未接受输入，请检查网页编辑器。');
    }
    element.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
  }

  function parseHashtags(value) {
    const tags = [...new Set(value.split(/[\s#,，;；]+/).filter(Boolean))];
    if (tags.length > 10) throw new Error('每条视频最多填写 10 个 hashtag。');
    return tags;
  }

  function insertedHashtags() {
    return [...contentEditor().querySelectorAll('a[data-topic]')]
      .map(element => JSON.parse(element.getAttribute('data-topic')).name.replace(/^#/, ''));
  }

  function hashtagsMatch(tags) {
    const actual = insertedHashtags();
    return actual.length === tags.length && actual.every((tag, index) => tag === tags[index]);
  }

  function topicCandidate(tag) {
    return pageElements('#creator-editor-topic-container .item')
      .find(element => visible(element)
        && element.querySelector('.name')?.textContent.trim().replace(/^#/, '') === tag);
  }

  async function fillHashtags(tags) {
    if (contentEditor().innerText.trim()) throw new Error('话题编辑区已有内容，请检查空白发布页。');
    for (let index = 0; index < tags.length; index += 1) {
      const tag = tags[index];
      await actionPause(`添加话题 #${tag} 前停顿`);
      insertEditorText(contentEditor(), '#');
      await pause(0.25, '等待话题联想');
      insertEditorText(contentEditor(), tag);
      await waitFor(() => topicCandidate(tag), `查找同名话题 #${tag}`, 15000);
      await actionPause(`选择话题 #${tag} 前停顿`);
      const candidate = topicCandidate(tag);
      if (!candidate) throw new Error(`话题候选已变化：#${tag}，已停止。`);
      candidate.click();
      await waitFor(() => hashtagsMatch(tags.slice(0, index + 1)), `确认话题 #${tag}`, 10000);
      insertEditorText(contentEditor(), ' ');
    }
    contentEditor().blur();
  }

  function validateJob(job) {
    const { video, title, scheduleAt } = job;
    if (scheduleAt) validateSchedule(scheduleAt);
    if (!title || (!video && !job.remote)) throw new Error('请选择视频并填写每条视频的标题。');
    if ([...title].length > 20) throw new Error(`标题超过 20 个字符：${title}`);
    if (video && !video.type.startsWith('video/')) throw new Error(`请选择视频文件：${video.name}`);
  }

  async function publish(job) {
    const { video, title, tags, scheduleAt } = job;
    const scheduled = Boolean(scheduleAt);
    validateJob(job);
    if (!location.pathname.startsWith('/publish/publish')) throw new Error('请先打开小红书创作中心的发布页面。');
    if (submitted) throw new Error('本页已点击过发布。请先核实平台结果，发布下一篇时重新打开发布页。');
    if (titleInput() || contentEditor()) throw new Error('当前页面已有编辑内容，请重新打开空白发布页后开始。');
    status('正在检查当前发布页和登录状态……');
    const tab = await waitFor(() => pageElements('.creator-tab, [role="tab"], .tab-item')
      .find(element => visible(element) && element.textContent.trim() === '上传视频'), '查找视频发布入口');
    await actionPause('切换发布类型前停顿');
    tab.click();
    const upload = await waitFor(() => pageElements('input[type="file"]')
      .find(element => {
        const accept = (element.accept || '').toLowerCase();
        return !element.disabled && /video|mp4|mov/.test(accept);
      }), '查找素材上传入口');
    // 文件来自用户主动选择，交给当前页面原有上传控件处理。
    await actionPause('上传素材前停顿');
    status('当前发布页可用。正在上传素材，请保持页面打开……');
    const transfer = new DataTransfer();
    transfer.items.add(video);
    upload.files = transfer.files;
    upload.dispatchEvent(new Event('change', { bubbles: true }));
    await waitFor(() => titleInput() && contentEditor(), '等待素材处理和编辑器', 15 * 60 * 1000);
    status('正在填写标题和 hashtag……');
    await actionPause('填写标题前停顿');
    fillTitle(titleInput(), title);
    await fillHashtags(tags);
    if (titleInput().value !== title || !hashtagsMatch(tags)) {
      throw new Error('页面内容与填写内容不一致，已停止，请检查标题和 hashtag。');
    }
    status('正在等待素材上传完成……');
    await waitFor(() => {
      const candidate = publishButton(false) || publishButton(true);
      const uploading = pageElements('[role="progressbar"], .upload-progress, .uploading').some(visible);
      return enabled(candidate) && !uploading ? candidate : null;
    }, '等待发布就绪', 15 * 60 * 1000);
    if (job.remote?.ai_generated) await configureAiDeclaration();
    await configureSchedule(scheduleAt);
    await waitFor(() => {
      const candidate = publishButton(scheduled);
      return enabled(candidate) ? candidate : null;
    }, '等待发布按钮可用');
    await actionPause('提交发布前停顿');
    await reportBridge(job, 'submitting');
    controller.signal.throwIfAborted();
    interruption();
    if (titleInput()?.value !== title || !contentEditor() || !hashtagsMatch(tags)) {
      throw new Error('上传处理后页面内容发生变化，已停止，请检查标题和 hashtag。');
    }
    if (scheduled) {
      validateSchedule(scheduleAt);
      if (!scheduleReady(scheduleAt)) throw new Error('平台定时开关或预约时间未生效，已停止提交。');
    } else if (scheduleEnabled()) {
      throw new Error('平台仍处于定时发布模式，已停止提交。');
    }
    if (job.remote?.ai_generated && !aiDeclarationSelected()) throw new Error('AI 内容声明未保持选中，已停止提交。');
    const button = publishButton(scheduled);
    if (!enabled(button)) throw new Error('发布按钮状态发生变化，已停止提交。');
    submitted = true;
    button.click();
    await reportBridge(job, 'submitted');
    status(`已提交${scheduled ? '官方定时发布' : '发布'}，正在等待平台成功提示；请勿重复点击……`);
    await waitFor(() => location.pathname === '/publish/success'
      || pageElements('[role="alert"], .d-message, .el-message, .publish-success, .success-title, h1, h2, h3, p, div')
      .find(element => visible(element) && element.childElementCount === 0
        && /^(发布成功|笔记发布成功|发布成功，.*|发布成功！.*|定时发布设置成功|定时发布成功|预约成功|预约发布成功)$/.test(element.textContent.trim())), '等待平台发布成功提示', 120000);
    await reportBridge(job, 'observed_success', '平台显示成功或跳转官方成功页，作品状态仍需在内容管理核实。');
    status(scheduled ? `平台已显示提交成功，预约时间：${scheduleAt.replace('T', ' ')}（北京时间）。请到内容管理核实定时笔记。` : '平台已显示发布成功。');
  }

  function renderQueue() {
    const container = panel.querySelector('[data-queue]');
    container.replaceChildren();
    const files = bridgeJobs.length ? bridgeJobs : [...panel.querySelector('[data-files]').files];
    files.forEach((file, index) => {
      const row = document.createElement('fieldset');
      row.dataset.queueIndex = index;
      row.style.cssText = 'margin:8px 0;min-width:0';
      row.innerHTML = `<legend></legend>
        <label>标题<input data-job-title style="box-sizing:border-box;width:100%"></label>
        <label>Hashtag（可选）<input data-job-hashtags style="box-sizing:border-box;width:100%" placeholder="#旅行 #生活"></label>
        <label>预约时间（北京时间，可选，留空立即发布）<input data-job-schedule type="datetime-local" step="60" style="width:100%"></label>
        <span data-job-result>待发布</span>`;
      row.querySelector('legend').textContent = `${index + 1}. ${file.file_name || file.name}`;
      row.querySelector('[data-job-title]').value = file.title || [...file.name.replace(/\.[^.]+$/, '')].slice(0, 20).join('');
      if (bridgeJobs.length) {
        row.querySelector('[data-job-hashtags]').value = Array.isArray(file.hashtags) ? file.hashtags.join(' ') : file.hashtags || '';
        row.querySelector('[data-job-schedule]').value = file.schedule_at || '';
      }
      container.append(row);
    });
  }

  function readJobs() {
    const files = [...panel.querySelector('[data-files]').files];
    const rows = [...panel.querySelectorAll('[data-queue-index]')];
    const jobs = rows.map((row, index) => ({
      video: bridgeJobs.length ? null : files[index],
      remote: bridgeJobs[index],
      title: row.querySelector('[data-job-title]').value.trim(),
      tags: parseHashtags(row.querySelector('[data-job-hashtags]').value),
      scheduleAt: row.querySelector('[data-job-schedule]').value,
      result: row.querySelector('[data-job-result]'),
    }));
    jobs.forEach(validateJob);
    return jobs.filter(job => !completedFiles.has(job.remote?.id || job.video));
  }

  async function runQueue(jobs) {
    for (let index = 0; index < jobs.length; index += 1) {
      const job = jobs[index];
      panel.querySelector('[data-progress]').textContent = `当前 ${index + 1} / ${jobs.length}：${job.title}`;
      if (job.result) job.result.textContent = '处理中';
      try {
        interruption();
        await reportBridge(job, 'running');
        if (job.remote) {
          status(`正在从本机 CLI 接收视频：${job.remote.file_name}……`);
          const data = await bridgeRequest('GET', `/videos/${encodeURIComponent(job.remote.id)}`, undefined, 'blob');
          controller.signal.throwIfAborted();
          job.video = new File([data], job.remote.file_name, { type: data.type });
        }
        await publish(job);
      } catch (error) {
        if (job.result) job.result.textContent = submitted ? '已提交，需核实结果' : '已停止';
        if (job.remote) {
          // 事件写入失败时，保留服务端最后状态，禁止自动重试任务。
          try { await reportBridge(job, submitted ? 'uncertain' : 'blocked', error.message); }
          catch (saveError) { error.message += `；执行状态未更新：${saveError.message}`; }
        }
        throw error;
      }
      completedFiles.add(job.remote?.id || job.video);
      if (job.remote) job.video = null;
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
        <p>视频可多选，每条填写标题、hashtag 和可选预约时间。点击开始后自动依次提交。</p>
        <a href="/publish/publish?source=official" target="_self">打开空白发布页</a>
        <details><summary>连接本机 CLI 任务</summary>
          <input data-bridge-url type="password" style="box-sizing:border-box;width:100%" placeholder="粘贴本机任务连接地址">
          <button data-connect type="button">连接本机任务</button>
        </details>
        <label style="display:block">视频 <input data-files type="file" accept="video/*" multiple></label>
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
    const files = panel.querySelector('[data-files]');
    files.addEventListener('change', () => { bridgeJobs = []; renderQueue(); });
    const connect = panel.querySelector('[data-connect]');
    connect.addEventListener('click', async () => {
      if (running) return;
      connect.disabled = true;
      start.disabled = true;
      files.disabled = true;
      try { await connectBridge(); }
      catch (error) { status(error.message); }
      finally { connect.disabled = false; start.disabled = submitted; files.disabled = false; }
    });
    stop.addEventListener('click', () => controller?.abort());
    start.addEventListener('click', async () => {
      if (running) return;
      running = true;
      controller = new AbortController();
      start.disabled = true;
      stop.disabled = false;
      connect.disabled = true;
      for (const field of panel.querySelectorAll('input')) field.disabled = true;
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
        connect.disabled = false;
        for (const field of panel.querySelectorAll('input')) field.disabled = false;
      }
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount, { once: true });
  else mount();
})();

// ==UserScript==
// @name         小红书本地发布
// @namespace    https://github.com/xdh5/media-publisher
// @version      1.8.0
// @description  粘贴含视频直链的 JSON 数组即可逐条发布，支持本机任务和官方预约。
// @match        https://creator.xiaohongshu.com/*
// @run-at       document-start
// @sandbox      raw
// @grant        GM_xmlhttpRequest
// @grant        GM_getValue
// @grant        GM_setValue
// @connect      127.0.0.1
// @connect      *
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
  const pacing = { actionMin: 2, actionMax: 3, videoMin: 60, videoMax: 120, restEvery: 5, restSeconds: 300 };
  const completedFiles = new Set();
  const clientId = crypto.randomUUID();
  const bridge = { base: 'http://127.0.0.1:43871', token: '' };
  let claimed = false;
  let discovering = false;

  async function sign(key, message) {
    const encode = value => new TextEncoder().encode(value);
    const signer = await crypto.subtle.importKey('raw', encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const signature = await crypto.subtle.sign('HMAC', signer, encode(message));
    return Array.from(new Uint8Array(signature), byte => byte.toString(16).padStart(2, '0')).join('');
  }

  async function discover() {
    const nonce = crypto.randomUUID();
    const saved = GM_getValue('publisherKey', '');
    const pairing = saved ? await sign(saved, nonce) : 'first';
    const offer = await new Promise((resolve, reject) => {
      GM_xmlhttpRequest({
        method: 'POST', url: bridge.base + '/discover', responseType: 'json',
        anonymous: true, redirect: 'error', timeout: 3000,
        headers: { 'X-Publisher-Nonce': nonce, 'X-Publisher-Pair': pairing },
        onload: response => response.status === 403
          ? reject(new Error('本机配对未通过，请查看 Publisher 配对说明。'))
          : resolve(response.status === 200 ? response.response : null),
        onerror: () => resolve(null), ontimeout: () => resolve(null), onabort: () => resolve(null),
      });
    });
    if (!offer?.available) return null;
    const key = saved || offer.key;
    if (!/^[a-f0-9]{64}$/.test(key) || !/^[A-Za-z0-9_-]{43}$/.test(offer.token)) return null;
    const proof = await sign(key, nonce + ':' + offer.token);
    if (proof !== offer.proof) throw new Error('本机服务配对信息不匹配，未领取任务。');
    if (!saved) GM_setValue('publisherKey', key);
    return offer.token;
  }

  function bridgeRequest(method, path, body, responseType = 'json') {
    const signal = responseType === 'blob' ? controller?.signal : null;
    let abort;
    const pending = new Promise((resolve, reject) => {
      const request = GM_xmlhttpRequest({
        method, anonymous: true, redirect: 'error', url: `${bridge.base}${path}`, responseType, timeout: responseType === 'blob' ? 900000 : 15000,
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

  function videoLink(value) {
    let url;
    try { url = new URL(typeof value === 'string' ? value : ''); }
    catch { throw new Error('请在 video 中填写完整的 HTTPS 视频直链。'); }
    if (url.protocol !== 'https:' || url.username || url.password || !url.hostname.includes('.')
      || url.hostname.endsWith('.local') || /^(?:\d+\.){3}\d+$/.test(url.hostname)) {
      throw new Error('仅支持使用域名的 HTTPS 视频直链。');
    }
    url.hash = '';
    return url.href;
  }

  async function downloadVideo(url, index) {
    const signal = controller.signal;
    signal.throwIfAborted();
    let abort;
    // 外部视频请求与本机任务通道分离，不携带配对令牌或网页登录信息。
    const blob = await new Promise((resolve, reject) => {
      const request = GM_xmlhttpRequest({
        method: 'GET', url, anonymous: true, redirect: 'error', responseType: 'blob', timeout: 900000,
        onload: response => {
          if (response.status === 200 && response.response?.size) resolve(response.response);
          else reject(new Error('视频下载失败（HTTP ' + response.status + '），请检查直链是否有效。'));
        },
        onerror: () => reject(new Error('视频下载失败，请检查直链和油猴的域名权限。')),
        ontimeout: () => reject(new Error('视频下载超时。')),
        onabort: () => reject(new DOMException('已停止下载', 'AbortError')),
      });
      abort = () => { request.abort(); reject(new DOMException('已停止下载', 'AbortError')); };
      signal.addEventListener('abort', abort, { once: true });
    }).finally(() => signal.removeEventListener('abort', abort));
    signal.throwIfAborted();
    let type = blob.type.split(';')[0].toLowerCase();
    if (!type || type === 'application/octet-stream' || type === 'binary/octet-stream') {
      const header = await blob.slice(4, 12).text();
      if (header.startsWith('ftyp')) type = header.endsWith('qt  ') ? 'video/quicktime' : 'video/mp4';
    }
    if (!type.startsWith('video/')) throw new Error('链接未返回视频，请使用视频文件直链。');
    const extension = { 'video/mp4': 'mp4', 'video/quicktime': 'mov', 'video/webm': 'webm',
      'video/x-msvideo': 'avi', 'video/x-matroska': 'mkv', 'video/x-m4v': 'm4v' }[type]
      || new URL(url).pathname.match(/\.(mp4|mov|m4v|webm|avi|mkv|flv)$/i)?.[1];
    if (!extension) throw new Error('无法确定视频文件格式，请使用 MP4 或 MOV 直链。');
    return new File([blob], 'video-' + (index + 1) + '.' + extension, { type });
  }

  async function reportBridge(job, state, message = '') {
    if (!job.remote) return;
    await bridgeRequest('POST', '/events', { id: job.remote.id, status: state, message,
      title: job.title, schedule_at: job.scheduleAt });
  }

  async function pause(seconds) {
    const deadline = Date.now() + seconds * 1000;
    while (Date.now() < deadline) {
      controller.signal.throwIfAborted();
      interruption();
      await new Promise(resolve => setTimeout(resolve, Math.min(500, deadline - Date.now())));
    }
    controller.signal.throwIfAborted();
  }

  async function randomPause(minimum, maximum) {
    await pause(minimum + Math.random() * (maximum - minimum));
  }

  async function actionPause() {
    await randomPause(pacing.actionMin, pacing.actionMax);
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

  function scheduleCalendar() {
    return pageElements('.d-datepicker-body').find(body => visible(body)
      && body.querySelectorAll('.d-timepicker-timebar').length >= 2);
  }

  function calendarMonth(calendar) {
    const header = calendar?.querySelector('.d-datepicker-header')?.textContent || '';
    const match = header.match(/(\d{4})\s*年\s*(\d{1,2})\s*月/);
    return match ? Number(match[1]) * 12 + Number(match[2]) : null;
  }

  async function selectScheduleDate(date) {
    const [year, month, day] = date.split('-').map(Number);
    const target = year * 12 + month;
    const current = await waitFor(() => calendarMonth(scheduleCalendar()), '读取预约日历的年月', 5000);
    const step = Math.sign(target - current);
    for (let cursor = current; cursor !== target; cursor += step) {
      await actionPause();
      const calendar = scheduleCalendar();
      const arrows = calendar?.querySelectorAll('.d-datepicker-header > div .d-icon');
      if (calendarMonth(calendar) !== cursor || arrows?.length !== 4) {
        throw new Error('无法确定预约日历的月份切换按钮。');
      }
      arrows[step > 0 ? 2 : 1].click();
      await waitFor(() => calendarMonth(scheduleCalendar()) === cursor + step, '切换预约月份', 5000);
    }

    await actionPause();
    const calendar = scheduleCalendar();
    if (calendarMonth(calendar) !== target) throw new Error('预约日历月份发生变化，已停止。');
    const cells = [...calendar.querySelectorAll('.d-datepicker-cell:not(.--color-text-placeholder)')]
      .filter(cell => visible(cell) && enabled(cell) && Number(cell.textContent.trim()) === day);
    if (cells.length !== 1) throw new Error(`无法唯一选中预约日期 ${date}，请检查平台可选日期。`);
    cells[0].click();
  }

  async function selectScheduleTime(time) {
    for (const [index, part] of time.split(':').entries()) {
      const unit = index === 0 ? '时' : '分';
      await actionPause();
      const option = await waitFor(() => {
        const bar = scheduleCalendar()?.querySelectorAll('.d-timepicker-timebar')[index];
        if (!bar) return null;
        return [...bar.querySelectorAll('.d-timepicker-time')].find(item => {
          const text = item.textContent.replace(/\s/g, '');
          return visible(item) && enabled(item) && (text === part || text === part + unit);
        });
      }, `查找可选的 ${part}${unit}`, 5000);
      if (!option.classList.contains('active')) option.click();
    }
  }

  function scheduleMismatch(value) {
    const expected = value.replace('T', ' ');
    const input = scheduleInput();
    if (!scheduleEnabled() || !input || input.disabled) return '定时开关或时间框不可用';
    if (scheduleCalendar()) return '预约日历尚未关闭';
    const scope = input.closest('.date-picker-container, .post-time-wrapper') || input.closest('.d-datepicker-wrapper');
    const shadow = scope?.querySelector('.d-datepicker-input-filter-shadow');
    const matches = text => [expected, expected + ':00'].includes(text.trim().replace('T', ' '));
    if (!matches(input.value) || (shadow && !matches(shadow.textContent))) {
      return `目标 ${expected}，输入框 ${input.value || '空'}，控件显示 ${shadow?.textContent.trim() || '未读取到'}`;
    }
    const submit = pageElements('xhs-publish-btn').find(visible);
    if (submit && !/定时发布|预约发布/.test(submit.getAttribute('submit-text') || '')) return '发布按钮未切换为定时发布';
    return '';
  }

  async function confirmSchedule(value) {
    const deadline = Date.now() + 10000;
    let stableSince = 0;
    let reason;
    do {
      controller.signal.throwIfAborted();
      interruption();
      reason = scheduleMismatch(value);
      if (reason) stableSince = 0;
      else {
        stableSince ||= Date.now();
        if (Date.now() - stableSince >= 1500) return;
      }
      await new Promise(resolve => setTimeout(resolve, 300));
    } while (Date.now() < deadline);
    throw new Error(`预约未生效：${reason || '控件时间未稳定'}，已停止提交。`);
  }

  async function configureSchedule(value) {
    if (!value) {
      if (scheduleEnabled()) {
        await actionPause();
        scheduleSwitch().click();
        await waitFor(() => !scheduleEnabled(), '关闭定时发布', 10000);
      }
      return;
    }
    validateSchedule(value);
    const toggle = await waitFor(scheduleSwitch, '查找官方定时发布开关', 15000);
    if (!scheduleEnabled()) {
      await actionPause();
      toggle.click();
    }
    await waitFor(scheduleEnabled, '开启官方定时发布', 10000);
    await actionPause();
    const input = await waitFor(scheduleInput, '查找预约时间输入框', 10000);
    if (input.disabled) throw new Error('平台预约时间控件不可用。');
    if (input.type === 'datetime-local') {
      fillTitle(input, value);
    } else {
      // 定时组件由弹层维护选中值，直接改输入框会在失焦后回退。
      if (!scheduleCalendar()) {
        const wrapper = input.closest('.d-datepicker-wrapper');
        if (wrapper) wrapper.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
        else input.focus();
      }
      await waitFor(scheduleCalendar, '打开预约日历和时间列表', 10000);
      const [date, time] = value.split('T');
      if (!input.value.startsWith(date + ' ')) await selectScheduleDate(date);
      await selectScheduleTime(time);
    }
    scheduleInput()?.blur();
    if (scheduleCalendar()) document.body.click();
    await confirmSchedule(value);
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

  function nextRecommendation(tags) {
    for (const element of pageElements('.recommend-topic-wrapper .tag')) {
      if (!visible(element) || element.matches('[disabled], [aria-disabled="true"], .disabled')) continue;
      const name = element.textContent.trim().replace(/^#/, '').trim();
      if (name && !tags.includes(name)) return { element, name };
    }
  }

  async function fillRecommendedHashtags() {
    const tags = [];
    while (tags.length < 4) {
      await actionPause();
      const { element, name } = await waitFor(() => nextRecommendation(tags),
        '等待第 ' + (tags.length + 1) + ' 个不同的推荐话题', 15000);
      element.click();
      tags.push(name);
      await waitFor(() => hashtagsMatch(tags), '确认推荐话题 #' + name, 10000);
    }
    return tags;
  }

  async function fillHashtags(tags) {
    if (contentEditor().innerText.trim()) throw new Error('话题编辑区已有内容，请检查空白发布页。');
    if (tags === undefined) return fillRecommendedHashtags();
    for (let index = 0; index < tags.length; index += 1) {
      const tag = tags[index];
      await actionPause();
      insertEditorText(contentEditor(), '#');
      await pause(0.25);
      insertEditorText(contentEditor(), tag);
      await waitFor(() => topicCandidate(tag), `查找同名话题 #${tag}`, 15000);
      await actionPause();
      const candidate = topicCandidate(tag);
      if (!candidate) throw new Error(`话题候选已变化：#${tag}，已停止。`);
      candidate.click();
      await waitFor(() => hashtagsMatch(tags.slice(0, index + 1)), `确认话题 #${tag}`, 10000);
      insertEditorText(contentEditor(), ' ');
    }
    return tags;
  }

  function validateJob(job) {
    const { video, title, scheduleAt } = job;
    if (scheduleAt) validateSchedule(scheduleAt);
    if (!title) throw new Error('请提供非空标题。');
    if (!video && !job.remote && !job.url) throw new Error('请提供视频。');
    if ([...title].length > 20) throw new Error(`标题超过 20 个字符：${title}`);
    if (video && !video.type.startsWith('video/')) throw new Error(`请选择视频文件：${video.name}`);
  }

  async function publish(job) {
    const { video, title, scheduleAt } = job;
    const scheduled = Boolean(scheduleAt);
    validateJob(job);
    if (!location.pathname.startsWith('/publish/publish')) throw new Error('请先打开小红书创作中心的发布页面。');
    if (submitted) throw new Error('本页已点击过发布。请先核实平台结果，发布下一篇时重新打开发布页。');
    if (titleInput() || contentEditor()) throw new Error('当前页面已有编辑内容，已停止，避免覆盖草稿。');
    const tab = await waitFor(() => pageElements('.creator-tab, [role="tab"], .tab-item')
      .find(element => visible(element) && element.textContent.trim() === '上传视频'), '查找视频发布入口');
    await actionPause();
    tab.click();
    const upload = await waitFor(() => pageElements('input[type="file"]')
      .find(element => {
        const accept = (element.accept || '').toLowerCase();
        return !element.disabled && /video|mp4|mov/.test(accept);
      }), '查找素材上传入口');
    // 文件来自用户主动选择，交给当前页面原有上传控件处理。
    await actionPause();
    const transfer = new DataTransfer();
    transfer.items.add(video);
    upload.files = transfer.files;
    upload.dispatchEvent(new Event('change', { bubbles: true }));
    await waitFor(() => titleInput() && contentEditor(), '等待素材处理和编辑器', 15 * 60 * 1000);
    await actionPause();
    fillTitle(titleInput(), title);
    const tags = await fillHashtags(job.tags);
    contentEditor().blur();
    if (titleInput().value !== title || !hashtagsMatch(tags)) {
      throw new Error('页面内容与填写内容不一致，已停止，请检查标题和 hashtag。');
    }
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
    await actionPause();
    await reportBridge(job, 'submitting');
    controller.signal.throwIfAborted();
    interruption();
    if (titleInput()?.value !== title || !contentEditor() || !hashtagsMatch(tags)) {
      throw new Error('上传处理后页面内容发生变化，已停止，请检查标题和 hashtag。');
    }
    if (scheduled) {
      validateSchedule(scheduleAt);
      const mismatch = scheduleMismatch(scheduleAt);
      if (mismatch) throw new Error(`提交前预约复核失败：${mismatch}，已停止提交。`);
    } else if (scheduleEnabled()) {
      throw new Error('平台仍处于定时发布模式，已停止提交。');
    }
    const button = publishButton(scheduled);
    if (!enabled(button)) throw new Error('发布按钮状态发生变化，已停止提交。');
    submitted = true;
    button.click();
    await reportBridge(job, 'submitted');
    await waitFor(() => location.pathname === '/publish/success'
      || pageElements('[role="alert"], .d-message, .el-message, .publish-success, .success-title, h1, h2, h3, p, div')
      .find(element => visible(element) && element.childElementCount === 0
        && /^(发布成功|笔记发布成功|发布成功，.*|发布成功！.*|定时发布设置成功|定时发布成功|预约成功|预约发布成功)$/.test(element.textContent.trim())), '等待平台发布成功提示', 120000);
    await reportBridge(job, 'observed_success', '平台显示成功或跳转官方成功页，作品状态仍需在内容管理核实。');
  }

  function buildJobs(entries, fromBridge = false) {
    if (!entries.length) throw new Error('请至少填写一条视频任务。');
    return entries.map((entry, index) => {
      try {
        if (!entry || typeof entry !== 'object' || Array.isArray(entry)) throw new Error('请填写 JSON 对象。');
        if (!fromBridge) {
          const extra = Object.keys(entry).find(key => !['title', 'hashtags', 'schedule_at', 'video'].includes(key));
          if (extra !== undefined) throw new Error('未知字段：' + extra);
        }
        const url = fromBridge ? null : videoLink(entry.video);
        const tags = entry.hashtags ?? [];
        if (typeof tags !== 'string' && !(Array.isArray(tags) && tags.every(tag => typeof tag === 'string'))) {
          throw new Error('hashtags 应为字符串或字符串数组。');
        }
        const time = entry.schedule_at ?? '';
        if (typeof time !== 'string') throw new Error('schedule_at 应为北京时间字符串。');
        const job = {
          url, remote: fromBridge ? entry : null,
          key: url || entry.id,
          title: typeof entry.title === 'string' ? entry.title.trim() : '',
          tags: entry.hashtags === undefined ? undefined : parseHashtags(Array.isArray(tags) ? tags.join(' ') : tags),
          scheduleAt: time.replace(' ', 'T'),
        };
        validateJob(job);
        return job;
      } catch (error) {
        throw new Error('第 ' + (index + 1) + ' 条：' + error.message);
      }
    }).filter(job => !completedFiles.has(job.key));
  }

  function manualJobs(text) {
    let data;
    try { data = JSON.parse(text); }
    catch { throw new Error('JSON 格式有误，请检查双引号、逗号和括号。'); }
    const entries = data?.jobs ?? data;
    return buildJobs(Array.isArray(entries) ? entries : [entries]);
  }

  async function runQueue(jobs) {
    for (let index = 0; index < jobs.length; index += 1) {
      const job = jobs[index];
      try {
        interruption();
        await reportBridge(job, 'running');
        if (job.remote) {
          const data = await bridgeRequest('GET', `/videos/${encodeURIComponent(job.remote.id)}`, undefined, 'blob');
          controller.signal.throwIfAborted();
          job.video = new File([data], job.remote.file_name, { type: data.type });
        } else if (job.url) {
          job.video = await downloadVideo(job.url, index);
          controller.signal.throwIfAborted();
        }
        await publish(job);
      } catch (error) {
        if (job.remote) {
          // 事件写入失败时，保留服务端最后状态，禁止自动重试任务。
          try { await reportBridge(job, submitted ? 'uncertain' : 'blocked', error.message); }
          catch (saveError) { error.message += `；执行状态未更新：${saveError.message}`; }
        }
        throw error;
      }
      completedFiles.add(job.key);
      if (job.remote || job.url) job.video = null;
      if (index === jobs.length - 1) break;
      await randomPause(pacing.videoMin, pacing.videoMax);
      if (pacing.restEvery > 0 && (index + 1) % pacing.restEvery === 0) {
        await pause(pacing.restSeconds);
      }
      const blankPage = () => location.pathname.startsWith('/publish/publish') && !titleInput() && !contentEditor();
      await waitFor(blankPage, '返回空白发布页', 60000);
      submitted = false;
    }
  }

  function mount() {
    const host = document.createElement('section');
    host.id = 'media-publisher-xiaohongshu';
    host.style.cssText = 'position:fixed;right:20px;top:76px;width:min(348px,calc(100vw - 40px));z-index:2147483647';
    panel = host.attachShadow({ mode: 'closed' });
    capturedRoots.delete(panel);
    panel.innerHTML = `
      <style>
        *{box-sizing:border-box}
        section{display:grid;gap:16px;padding:18px;background:linear-gradient(#fff3f5,#fff 76px);
          border:1px solid #0000000d;border-radius:22px;box-shadow:0 12px 44px #38121c1c,0 2px 8px #38121c09;
          color:#26262b;font:14px/1.5 "PingFang SC","Microsoft YaHei",sans-serif;
          max-height:calc(100vh - 96px);overflow:auto;overscroll-behavior:contain}
        header,footer{display:flex;align-items:center;gap:10px}
        header{font-size:17px;font-weight:700}
        svg{width:34px;height:34px;border-radius:11px;padding:7px;background:#ff2442;color:white;stroke:currentColor;stroke-width:1.8;fill:none}
        textarea{display:block;width:100%;height:clamp(112px,28vh,240px);resize:vertical;min-height:80px;
          padding:12px;background:#fafafa;border:1px solid #e6e6eb;border-radius:12px;font:13px/1.55 Consolas,monospace;color:#28282c}
        textarea:focus{outline:2px solid #ff2442;outline-offset:1px}
        textarea[aria-invalid=true]{background:#fff4f5;border-color:#ff2442}
        button{cursor:pointer;flex:1;height:40px;border:0;border-radius:24px;font:inherit;font-weight:600;background:#f4f4f6;color:inherit}
        button:enabled:hover{filter:brightness(.96)}
        button:disabled{cursor:default;opacity:.48}
        [data-start]{background:#ff2442;color:white}
      </style>
      <section>
        <header>
          <svg aria-hidden="true" viewBox="0 0 24 24"><rect x="2" y="4" width="20" height="16" rx="5"/><path d="M10 9l5 3-5 3z" fill="currentColor"/></svg>
          小红书自动发布
        </header>
        <textarea data-json aria-label="视频 JSON 数组" spellcheck="false" placeholder='[
  {
    "video": "https://example.com/01.mp4",
    "title": "视频标题",
    "hashtags": ["旅行", "生活"],
    "schedule_at": ""
  }
]'></textarea>
        <footer><button data-start disabled>开始</button><button data-stop disabled>停止</button></footer>
      </section>`;
    document.body.append(host);
    const start = panel.querySelector('[data-start]');
    const stop = panel.querySelector('[data-stop]');
    const json = panel.querySelector('[data-json]');
    json.oninput = () => {
      json.removeAttribute('aria-invalid');
      start.disabled = running || submitted || claimed || !json.value.trim();
    };
    stop.onclick = () => controller?.abort();

    async function execute(jobs) {
      if (running) return;
      running = true;
      controller = new AbortController();
      start.disabled = json.disabled = true;
      stop.disabled = false;
      try {
        if (!jobs.length) throw new Error('没有待发布的笔记。');
        await runQueue(jobs);
      } catch (error) {
        if (error.name !== 'AbortError') console.error(error.message);
      } finally {
        running = false;
        stop.disabled = true;
        json.disabled = claimed || submitted;
        start.disabled = json.disabled || !json.value.trim();
      }
    }

    start.onclick = () => {
      if (start.disabled) return;
      try { execute(manualJobs(json.value)); }
      catch (error) {
        json.setAttribute('aria-invalid', 'true');
        console.error(error.message);
      }
    };

    function idle() {
      return !running && !submitted && !claimed && !json.value.trim()
        && location.pathname === '/publish/publish' && document.visibilityState === 'visible';
    }

    async function receive() {
      if (discovering || !idle()) return;
      discovering = true;
      try {
        const token = await discover();
        if (!token || !idle() || titleInput() || contentEditor()) return;
        bridge.token = token;
        const session = await bridgeRequest('GET', '/session');
        if (!idle() || !session.jobs.length || session.jobs.some(job => job.status !== 'queued')) return;
        json.disabled = true;
        await bridgeRequest('POST', '/claim', { recommendedTopics: true });
        claimed = true;
        let jobs;
        try {
          if (document.visibilityState !== 'visible' || location.pathname !== '/publish/publish') {
            throw new Error('领取时发布页已切换，已停止。');
          }
          jobs = buildJobs(session.jobs, true);
        } catch (error) {
          await reportBridge({ remote: session.jobs[0] }, 'blocked', error.message);
          throw error;
        }
        await execute(jobs);
      } catch (error) {
        console.error(error.message);
      } finally {
        discovering = false;
        if (!claimed) json.disabled = false;
      }
    }
    document.addEventListener('visibilitychange', receive);
    setInterval(receive, 4000);
    receive();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount, { once: true });
  else mount();
})();

/** 经真实 stdio 和 Python 配置入口验收；浏览器客户端使用合成回执。 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

test('账号组经 MCP 配置、切换、预检、停用、恢复和重启', { timeout: 120000 }, async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'publisher-mcp-groups-'));
  const server = fileURLToPath(new URL('../dist/index.js', import.meta.url));
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
    !/^(MEDIA_|PUBLISHING_|PYTHON|ZERNIO|YOUTUBE_OAUTH)/.test(key) &&
    !/_(YOUTUBE|TIKTOK|INSTAGRAM|FACEBOOK)_/.test(key) && key !== 'zernio_api_key_meta'));
  Object.assign(env, { MEDIA_PUBLISHER_DIR: root, MEDIA_PUBLISHER_PYTHON: process.env.MEDIA_PUBLISHER_TEST_PYTHON || 'python',
    MEDIA_PUBLISHER_EXECUTABLE: process.execPath, TEMP: root, TMP: root, TMPDIR: root });
  // 模拟客户端只返回合成状态，记录路由；不打开网站、不读取 Cookie、不提交作品。
  fs.writeFileSync(path.join(root, 'cli'), `
const fs = require('node:fs');
const path = require('node:path');
const args = process.argv.slice(2);
const group = args[args.indexOf('--phone') + 1];
const catalog = JSON.parse(fs.readFileSync('data/accounts.json', 'utf8'));
if (!catalog.groups.some(row => row.name === group && row.enabled !== false)) {
  console.error('账号组未配置或已停用'); process.exit(2);
}
const state = JSON.parse(fs.readFileSync('synthetic-sessions.json', 'utf8'))[group];
if (args[0] === 'login') {
  fs.writeFileSync('last-login-args.json', JSON.stringify(args));
  if (state?.loggedIn === true) process.exit(0);
  if (!state?.waitingQr) process.exit(3);
  const image = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAAHXRFWHRDb21tZW50AHN5bnRoZXRpYy1sb2dpbi1pbWFnZUhoyH8AAAAMSURBVHicY/j//z8ABf4C/g3vRrgAAAAASUVORK5CYII=';
  fs.writeFileSync(args[args.indexOf('--save-qr-png') + 1], Buffer.from(image, 'base64'));
  setInterval(() => {
    const latest = JSON.parse(fs.readFileSync('synthetic-sessions.json', 'utf8'))[group];
    if (latest?.loggedIn === true) process.exit(0);
    if (latest?.loginFailure) process.exit(3);
  }, 50);
} else if (args[0] !== 'accounts') { console.error('禁止发布'); process.exit(2); }
else {
if (state?.failure) { console.error('模拟页面网络失败'); process.exit(1); }
console.log(JSON.stringify(state?.empty ? [] : [{phone:group,platform:args[args.indexOf('--platform')+1],
  loggedIn:state?.loggedIn ?? false,displayName:state?.displayName,
  partition:'persist:'+group+'视频号'}]));
}
`);
  const sessions = { alpha: { loggedIn: true, displayName: '合成账号甲' }, beta: { loggedIn: false } };
  function saveSessions() { fs.writeFileSync(path.join(root, 'synthetic-sessions.json'), JSON.stringify(sessions)); }
  saveSessions();
  let client;
  async function open() {
    client = new Client({ name: '账号组回归', version: '1.0' });
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [server], cwd: root, env }));
  }
  async function raw(name, args = {}) { return client.callTool({ name, arguments: args }); }
  async function call(name, args = {}) {
    const result = await raw(name, args);
    assert.notEqual(result.isError, true, JSON.stringify(result.content));
    return JSON.parse(result.content.find(block => block.type === 'text').text);
  }
  async function check(group) {
    const started = await call('start_account_check', { account_group: group, platform: 'wechat_channels' });
    const deadline = Date.now() + 15000;
    while (Date.now() < deadline) {
      const result = await call('poll_task', { task_path: started.task_path });
      if (result.done) return result;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    assert.fail('预检任务未结束');
  }
  const groups = [{ code: 'alpha', name: 'alpha' }, { code: 'beta', name: 'beta' }];
  try {
    await open();
    await t.test('空目录没有旧账号', async () => assert.deepEqual((await call('list_accounts')).account_groups, []));
    await t.test('新增首组和第二组', async () => {
      await call('configure_accounts', { groups: groups.slice(0, 1), members: [] });
      await call('configure_accounts', { groups, members: [] });
      assert.deepEqual((await call('list_accounts')).account_groups.map(row => row.account_group), ['alpha', 'beta']);
    });
    await t.test('错误配置不覆盖原有账号组', async () => {
      const result = await raw('configure_accounts', { groups: groups.map(row => ({ ...row, code: 'same' })), members: [] });
      assert.equal(result.isError, true);
      assert.deepEqual((await call('list_accounts')).account_groups.map(row => row.account_group), ['alpha', 'beta']);
    });
    await t.test('切换组时预检任务和登录状态独立', async () => {
      for (const group of ['alpha', 'beta', 'alpha']) {
        const result = await check(group);
        assert.equal(result.status, 'succeeded');
        assert.equal(result.result.account_group, group);
        assert.equal(result.result.all_accounts_ready, group === 'alpha');
        assert.equal(result.result.accounts[0].phone, group);
      }
    });
    await t.test('两个已登录的合成账号保持各自身份', async () => {
      sessions.beta = { loggedIn: true, displayName: '合成账号乙' }; saveSessions();
      assert.equal((await check('beta')).result.accounts[0].displayName, '合成账号乙');
      assert.equal((await check('alpha')).result.accounts[0].displayName, '合成账号甲');
    });
    await t.test('未知组和停用组不能登录或预检', async () => {
      await call('configure_accounts', { groups: groups.map(row => row.name === 'alpha' ? { ...row, enabled: false } : row), members: [] });
      assert.deepEqual((await call('list_accounts')).account_groups.map(row => row.account_group), ['beta']);
      for (const group of ['alpha', 'missing']) {
        assert.equal((await raw('login', { account_group: group, platform: 'wechat_channels' })).isError, true);
        assert.equal((await check(group)).status, 'failed');
      }
      await call('configure_accounts', { groups, members: [] });
      assert.equal((await check('alpha')).result.all_accounts_ready, true);
    });
    await t.test('移除与重新加入不改变另一组配置', async () => {
      await call('configure_accounts', { groups: groups.slice(1), members: [] });
      assert.equal((await raw('list_accounts', { account_group: 'alpha' })).isError, true);
      await call('configure_accounts', { groups, members: [] });
      assert.equal((await check('alpha')).result.accounts[0].displayName, '合成账号甲');
    });
    await t.test('空账号和网络失败不能报告已登录', async () => {
      sessions.beta = { empty: true }; saveSessions();
      assert.equal((await check('beta')).result.all_accounts_ready, false);
      sessions.beta = { failure: true }; saveSessions();
      const failed = await check('beta');
      assert.equal(failed.status, 'failed');
      assert.match(failed.error, /模拟页面网络失败/);
    });
    await t.test('登录结果和不存在的登录任务正确返回', async () => {
      assert.equal((await call('login', { account_group: 'alpha', platform: 'wechat_channels' })).status, 'success');
      assert.equal((await raw('login_status', { login_id: 'missing:alpha' })).isError, true);
    });
    await t.test('合成登录图片返回、等待扫码和扫码完成轮询', async () => {
      sessions.beta = { waitingQr: true }; saveSessions();
      const response = await raw('login', { account_group: 'beta', platform: 'wechat_channels', force: true });
      assert.notEqual(response.isError, true);
      assert.equal(response.content.some(block => block.type === 'image'), true);
      const started = JSON.parse(response.content.find(block => block.type === 'text').text);
      assert.equal(started.status, 'waiting_scan');
      assert.equal((await call('login_status', { login_id: started.login_id })).status, 'waiting_scan');
      assert.equal(JSON.parse(fs.readFileSync(path.join(root, 'last-login-args.json'))).includes('--force'), true);
      sessions.beta = { loggedIn: true, displayName: '合成账号乙' }; saveSessions();
      let result;
      for (let attempt = 0; attempt < 100; attempt++) {
        await new Promise(resolve => setTimeout(resolve, 50));
        result = await call('login_status', { login_id: started.login_id });
        if (result.status === 'success') break;
      }
      assert.equal(result.status, 'success');
      assert.equal((await raw('login_status', { login_id: started.login_id })).isError, true);
      assert.equal((await check('alpha')).result.accounts[0].displayName, '合成账号甲');
    });
    await t.test('客户端扫码超时会返回错误并清理登录任务', async () => {
      sessions.beta = { waitingQr: true }; saveSessions();
      const started = await call('login', { account_group: 'beta', platform: 'wechat_channels' });
      sessions.beta = { loginFailure: true }; saveSessions();
      let result;
      for (let attempt = 0; attempt < 100; attempt++) {
        await new Promise(resolve => setTimeout(resolve, 50));
        result = await raw('login_status', { login_id: started.login_id });
        if (result.isError) break;
      }
      assert.equal(result.isError, true);
      assert.match(result.content[0].text, /扫码超时/);
      assert.equal((await raw('login_status', { login_id: started.login_id })).isError, true);
    });
    await t.test('重启后账号目录保留且不会交换组状态', async () => {
      sessions.beta = { loggedIn: false }; saveSessions();
      await client.close(); await open();
      assert.deepEqual((await call('list_accounts')).account_groups.map(row => row.account_group), ['alpha', 'beta']);
      assert.equal((await check('alpha')).result.all_accounts_ready, true);
      assert.equal((await check('beta')).result.all_accounts_ready, false);
    });
  } finally {
    await client?.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

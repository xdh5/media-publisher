/** 原生入口回归：只使用临时目录和模拟应用对象，不启动平台浏览器。 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const { test, beforeEach, afterEach } = require('node:test');

// 复用主程序构建链已有的编译器，加载使用扩展名省略规则的源码。
const { buildSync } = require(require.resolve('esbuild', {
  paths: [path.dirname(require.resolve('esbuild-loader'))],
}));
function loadSource(relative) {
  const filename = path.resolve(__dirname, '..', relative);
  const compiled = buildSync({ entryPoints: [filename], bundle: true, platform: 'node', format: 'cjs', write: false });
  const loaded = new Module(filename, module);
  loaded.paths = module.paths;
  loaded._compile(compiled.outputFiles[0].text, filename);
  return loaded.exports;
}
const { accountGroupFromArgv, configureMatrixSessionData, acquireMatrixSession } = loadSource('src/main/services/matrixDataPaths.js');
const { readBrowserAccountRecords } = loadSource('src/main/services/browserAccountRecords.js');
const { parseLoginArgs } = loadSource('src/main/cli/parseLoginArgs.js');
let root, previousRoot, previousArgv;
function configure(groups = [{ code: 'alpha', name: 'alpha' }, { code: 'beta', name: 'beta' }]) {
  fs.mkdirSync(path.join(root, 'data'), { recursive: true });
  fs.writeFileSync(path.join(root, 'data/accounts.json'), JSON.stringify({ groups, members: [] }));
}
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'publisher-native-groups-'));
  previousRoot = process.env.MEDIA_PUBLISHER_DIR;
  previousArgv = process.argv;
  process.env.MEDIA_PUBLISHER_DIR = root;
});
afterEach(() => {
  if (previousRoot === undefined) delete process.env.MEDIA_PUBLISHER_DIR;
  else process.env.MEDIA_PUBLISHER_DIR = previousRoot;
  process.argv = previousArgv;
  fs.rmSync(root, { recursive: true, force: true });
});

test('空环境没有继承仓库外的账号记录', () => {
  assert.deepEqual(readBrowserAccountRecords(), []);
  assert.equal(accountGroupFromArgv(['cli', 'accounts']), '');
});
test('新增和切换账号组使用独立的会话目录', () => {
  configure();
  const directories = [];
  for (const group of ['alpha', 'beta', 'alpha']) {
    process.argv = ['electron', '.', 'cli', 'accounts', '--phone', group];
    const paths = {};
    const app = { setPath: (name, value) => { paths[name] = value; }, setAppLogsPath: () => {} };
    directories.push(configureMatrixSessionData(app));
    assert.equal(paths.sessionData, path.join(root, 'data', group));
    assert.equal(paths.userData, path.join(root, 'data', group, 'runtime'));
  }
  assert.equal(directories[0], directories[2]);
  assert.notEqual(directories[0], directories[1]);
});
test('非法组名不会截断成有效组名或逃逸目录', () => {
  configure();
  for (const group of ['', 'UPPER', '中文', '../alpha', 'alpha-extra', 'a'.repeat(65)]) {
    assert.throws(() => accountGroupFromArgv(['--phone', group]), /账号组/);
  }
});
test('停用和移除后残留目录不能绕过配置', () => {
  fs.mkdirSync(path.join(root, 'data/alpha/Partitions'), { recursive: true });
  configure([{ code: 'alpha', name: 'alpha', enabled: false }]);
  assert.throws(() => accountGroupFromArgv(['--phone', 'alpha']), /已停用/);
  configure([]);
  assert.throws(() => accountGroupFromArgv(['--phone', 'alpha']), /未配置/);
  configure();
  assert.equal(accountGroupFromArgv(['--phone', 'alpha']), 'alpha');
});
test('会话分区必须属于本次账号组', () => {
  configure();
  for (const platform of ['抖音', '视频号', '哔哩哔哩', '头条', '快手']) {
    assert.equal(accountGroupFromArgv(['--phone', 'alpha', '--partition', `persist:alpha${platform}`]), 'alpha');
    assert.throws(() => accountGroupFromArgv(['--phone', 'alpha', '--partition', `persist:beta${platform}`]), /会话分区/);
  }
  assert.throws(() => accountGroupFromArgv(['--partition', 'persist:alpha视频号']), /仍须/);
});
test('五个平台扫码参数和官方授权参数保持账号组标识', () => {
  for (const [platform, name] of [['dy', '抖音'], ['ks', '快手'], ['sph', '视频号'], ['tt', '头条'], ['blbl', '哔哩哔哩']]) {
    const result = parseLoginArgs(['-p', platform, '--phone', 'alpha']);
    assert.equal(result.ok, true);
    assert.equal(result.value.partition, `persist:alpha${name}`);
  }
  for (const platform of ['youtube', 'tiktok', 'instagram', 'facebook']) {
    assert.equal(parseLoginArgs(['-p', platform, '--phone', 'alpha']).value.phone, 'alpha');
    assert.equal(parseLoginArgs(['-p', platform, '--phone', 'alpha-extra']).ok, false);
  }
});
test('同组占用时等待释放后再取得锁', async t => {
  t.mock.method(global, 'setTimeout', callback => { callback(); });
  let attempts = 0;
  await acquireMatrixSession({ requestSingleInstanceLock: () => ++attempts >= 3 });
  assert.equal(attempts, 3);
});
test('同组锁超时明确失败', async t => {
  let calls = 0;
  t.mock.method(Date, 'now', () => calls++ === 0 ? 0 : 60001);
  await assert.rejects(acquireMatrixSession({ requestSingleInstanceLock: () => false }), /仍有登录或发布任务/);
});
test('不同应用会话分别取得自己的锁', async () => {
  let first = 0, second = 0;
  await Promise.all([
    acquireMatrixSession({ requestSingleInstanceLock: () => { first++; return true; } }),
    acquireMatrixSession({ requestSingleInstanceLock: () => { second++; return true; } }),
  ]);
  assert.equal(first, 1);
  assert.equal(second, 1);
});

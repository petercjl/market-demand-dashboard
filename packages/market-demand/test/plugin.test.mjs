import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const entry = fileURLToPath(new URL('../bin/market-demand.mjs', import.meta.url));
const baseEnv = { ...process.env, MARKET_DEMAND_UPDATE_CHECK: '0' };
delete baseEnv.MARKET_DEMAND_TOKEN;
delete baseEnv.MARKET_DEMAND_API_URL;

async function cli(args, env = {}, executable = entry) {
  try {
    const { stdout } = await exec(process.execPath, [executable, ...args, '--json'], {
      env: { ...baseEnv, ...env }, timeout: 5000,
    });
    const data = JSON.parse(stdout);
    assert.equal(data.ok, true);
    return data;
  } catch (error) {
    if (error.code !== 1 || !error.stdout) throw error;
    const data = JSON.parse(error.stdout);
    assert.equal(data.ok, false);
    return data;
  }
}

async function fixture(t, respond) {
  const requests = [];
  const server = createServer((request, response) => {
    const url = new URL(request.url, 'http://localhost');
    requests.push(url);
    const route = url.pathname.split('/').at(-1);
    const page = Number(url.searchParams.get('page') ?? '1');
    const pageSize = Number(url.searchParams.get('pageSize') ?? '50');
    const result = respond?.(route, url.searchParams) ?? (route === 'options'
      ? { minDate: '2026-11-01', maxDate: '2026-11-27' }
      : { rows: [], page, pageSize, total: 500, fetchedAt: '2026-11-29T00:00:00.000Z' });
    response.writeHead(200, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify(result));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  return { env: { MARKET_DEMAND_API_URL: 'http://127.0.0.1:' + server.address().port }, requests };
}

test('keywords accepts optional repeatable roots and preserves the full category path', async t => {
  const { env, requests } = await fixture(t);
  const args = ['keywords', '--category', '3C数码配件', '--category', '手机配件', '--category', '手机保护套/壳'];
  const all = await cli(args, env);
  assert.deepEqual(all.data.pagination, { page: 1, pageSize: 50, total: 500, hasNext: true });
  assert.deepEqual(all.scope.category, ['3C数码配件', '手机配件', '手机保护套/壳']);
  assert.equal(all.scope.start, '2026-11-27');
  assert.equal(requests.at(-1).searchParams.has('term'), false);
  const filtered = await cli([...args, '--root', '手机', '--root', '充电', '--search', '苹果', '--page', '2'], env);
  assert.deepEqual(requests.at(-1).searchParams.getAll('term'), ['手机', '充电']);
  assert.equal(requests.at(-1).searchParams.get('search'), '苹果');
  assert.equal(filtered.data.pagination.page, 2);
});

test('products defaults to unfiltered pagination and sends explicit filters when supplied', async t => {
  const { env, requests } = await fixture(t);
  const args = ['products', '--category', '3C数码配件', '--page', '10'];
  const all = await cli(args, env);
  assert.deepEqual(all.data.pagination, { page: 10, pageSize: 50, total: 500, hasNext: false });
  for (const key of ['productId', 'search', 'term']) assert.equal(requests.at(-1).searchParams.has(key), false);
  const exactId = '90071992547409931234';
  await cli([...args, '--id', exactId, '--search', '旗舰店', '--term', '手机壳'], env);
  const params = requests.at(-1).searchParams;
  assert.equal(params.get('productId'), exactId);
  assert.equal(params.get('search'), '旗舰店');
  assert.equal(params.get('term'), '手机壳');
});

test('category drill-down turns a selected path into parent filters', async t => {
  const { env, requests } = await fixture(t, (route, params) => route === 'categories'
    ? { level: params.getAll('category').length + 1, items: ['手机保护套/壳'] } : undefined);
  const root = await cli(['categories'], env);
  assert.equal(root.data.level, 1);
  const leaf = await cli(['categories', '--category', '3C数码配件', '--category', '手机配件'], env);
  assert.equal(leaf.data.level, 3);
  assert.deepEqual(requests.at(-1).searchParams.getAll('category'), ['3C数码配件', '手机配件']);
});

test('leaf trend uses exact leaf and term for each day, preserving zero and missing values', async t => {
  const { env, requests } = await fixture(t, (route, params) => {
    if (route !== 'keywords') return undefined;
    const date = params.get('start');
    const rows = date === '2026-11-23' ? [{ keyword: '手机壳', searchValue: 0 }]
      : date === '2026-11-25' ? [{ keyword: '手机壳', searchValue: 11 }] : [];
    return { rows, total: rows.length, fetchedAt: 'ok', page: 1, pageSize: 2 };
  });
  const args = ['keyword-trend', '--category', '3C数码配件', '--category', '手机配件', '--category', '手机保护套/壳',
    '--keyword', '手机壳', '--start', '2026-11-23', '--end', '2026-11-25'];
  const daily = await cli(args, env);
  assert.deepEqual(daily.data.points.map(point => point.value), [0, null, 11]);
  for (const request of requests.slice(1)) {
    assert.equal(request.searchParams.get('start'), request.searchParams.get('end'));
    assert.equal(request.searchParams.get('keyword'), '手机壳');
    assert.equal(request.searchParams.getAll('category').at(-1), '手机保护套/壳');
  }
  const weekly = await cli([...args, '--granularity', 'week'], env);
  assert.deepEqual(weekly.data.points, [
    { start: '2026-11-23', end: '2026-11-25', value: 11, coveredDays: 2, expectedDays: 7 },
  ]);
});

test('unavailable upstream returns a structured error and invalid input exits unsuccessfully', async t => {
  const { env } = await fixture(t, () => ({ sourceStatus: 'login_required' }));
  assert.equal((await cli(['doctor'], env)).error.code, 'SOURCE_LOGIN_REQUIRED');
  assert.equal((await cli(['keywords', '--category', '3C', '--page-size', '101'], env)).error.code, 'INVALID_INPUT');
  assert.equal((await cli(['dates'])).error.code, 'API_URL_REQUIRED');
});

test('installs independent host copies, repairs missing files, and protects edits', async t => {
  const root = await mkdtemp(join(tmpdir(), 'market-demand-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const first = join(root, 'agent-one', 'market-demand');
  const second = join(root, 'agent-two', 'market-demand');
  const args = (action, agent, directory) => ['skill', action, '--agent', agent, '--target-dir', directory];
  const installed = await cli(args('install', 'agent-one', first));
  assert.equal(installed.current, true);
  assert.equal((await cli(args('install', 'agent-two', second))).current, true);
  assert.equal((await cli(['version'], {}, installed.runtimeEntry)).version, installed.installedVersion);
  const instructions = join(first, 'SKILL.md');
  await rm(instructions);
  const repaired = await cli(args('update', 'agent-one', first));
  assert.equal(repaired.current, true);
  assert.ok(repaired.backup);
  await writeFile(instructions, 'Agent-owned edit');
  const refused = await cli(args('update', 'agent-one', first));
  assert.equal(refused.error.code, 'TARGET_CONFLICT');
  assert.equal(await readFile(instructions, 'utf8'), 'Agent-owned edit');
  assert.equal((await cli(args('status', 'agent-two', second))).current, true);
});

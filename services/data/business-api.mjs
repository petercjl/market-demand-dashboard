import { once } from 'node:events';
import { constants } from 'node:fs';
import { chmod, lstat, mkdir, open, unlink } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createConnection } from 'node:net';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join } from 'node:path';
import { createYuceProvider, YuceError } from './yuce-provider.mjs';
import { isDate, ROOT_GROUPS } from './demand-filters.mjs';
import { KEYWORD_METRICS } from './report-tables.mjs';

const stateHome = process.env.XDG_STATE_HOME || join(homedir(), '.local', 'state');
const state = process.env.BUSINESS_API_STATE || join(stateHome, 'business-api');
const socket = process.env.BUSINESS_API_SOCKET || join(state, 'api.sock');
const loginFile = process.env.BUSINESS_API_LOGIN_FILE;
await mkdir(state, { recursive: true, mode: 0o700 });
await mkdir(dirname(socket), { recursive: true, mode: 0o700 });
await removeStaleSocket(socket);

const yuce = createYuceProvider(state);
const categories = new Map([
  ['electronics', { label: '3C 数码配件', source: '3C数码配件' }],
  ['home', { label: '居家日用', source: '居家日用' }],
  ['pets', { label: '宠物用品', source: '宠物/宠物食品及用品' }],
]);
const routes = new Map([
  ['/health', () => ({ service: 'business-api', status: 'ok' })],
  ['/api/v1/demand/categories', categoryOptions],
  ['/api/v1/demand/options', demandOptions],
  ['/api/v1/demand/word-roots', demandWordRoots],
  ['/api/v1/demand/keywords', url => demandTable(url, 'keywords')],
  ['/api/v1/demand/keyword-trend', demandKeywordTrend],
  ['/api/v1/demand/products', url => demandTable(url, 'products')],
  ['/api/v1/demand/sample', demandSample],
]);
let loggingIn = false;
let stopping = false;
const heartbeatInterval = 15 * 60 * 1000;
const heartbeatRetry = 60 * 1000;
let heartbeatTimer;
let loginFailures = 0;
let automaticLoginAttempted = false;

function scheduleHeartbeat(delay) {
  if (!stopping) heartbeatTimer = setTimeout(checkSession, delay).unref();
}

function parseCredentials(contents) {
  const { account, password } = JSON.parse(contents) ?? {};
  if (typeof account !== 'string' || typeof password !== 'string' ||
      !account.trim() || !password || account.length > 200 || password.length > 256) throw new Error();
  return { account: account.trim(), password };
}

async function readLoginFile() {
  if (!isAbsolute(loginFile)) throw new Error();
  const file = await open(loginFile, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await file.stat();
    const mode = stat.mode & 0o777;
    if (!stat.isFile() || stat.uid !== process.getuid() || (mode !== 0o600 && mode !== 0o400) ||
        stat.size < 1 || stat.size > 4096) throw new Error();
    const buffer = Buffer.alloc(4097);
    const { bytesRead } = await file.read(buffer);
    if (bytesRead !== stat.size) throw new Error();
    return parseCredentials(buffer.toString('utf8', 0, bytesRead));
  } finally {
    await file.close();
  }
}

async function restoreSession(lastSuccess) {
  if (!loginFile || automaticLoginAttempted || loggingIn || stopping || yuce.lastSuccessAt() !== lastSuccess) return;
  automaticLoginAttempted = true;
  loggingIn = true;
  try {
    let credentials;
    try {
      credentials = await readLoginFile();
    } catch {
      console.warn('[session-heartbeat] auto_login_file_unavailable');
      return;
    }
    if (stopping || yuce.lastSuccessAt() !== lastSuccess) return;
    await yuce.login(credentials);
    loginFailures = 0;
    automaticLoginAttempted = false;
    if (!stopping) console.info('[session-heartbeat] auto_login_ok');
  } catch (error) {
    if (stopping) return;
    const status = { LOGIN_VERIFICATION: 'verification_required', LOGIN_REJECTED: 'rejected' };
    console.warn('[session-heartbeat] auto_login_' + (status[error.code] ?? 'unavailable'));
  } finally {
    loggingIn = false;
  }
}

async function checkSession() {
  if (loggingIn) {
    scheduleHeartbeat(heartbeatRetry);
    return;
  }
  const lastSuccess = yuce.lastSuccessAt();
  const remaining = lastSuccess === undefined ? 0 : lastSuccess + heartbeatInterval - performance.now();
  if (remaining > 0) {
    loginFailures = 0;
    automaticLoginAttempted = false;
    scheduleHeartbeat(Math.ceil(remaining));
    return;
  }
  let nextCheck = heartbeatInterval;
  try {
    await yuce.dateBounds({ strictSessionCheck: true });
    loginFailures = 0;
    automaticLoginAttempted = false;
    if (!stopping) console.info('[session-heartbeat] ok');
  } catch (error) {
    if (stopping) return;
    if (error.code === 'YUCE_LOGIN_REQUIRED') {
      loginFailures += 1;
      if (loginFailures === 1) {
        console.warn('[session-heartbeat] login_required_unconfirmed');
        nextCheck = heartbeatRetry;
      } else if (loginFailures === 2) {
        console.warn('[session-heartbeat] login_required');
        await restoreSession(lastSuccess);
      }
    } else {
      loginFailures = 0;
      console.warn('[session-heartbeat] probe_unavailable');
    }
  }
  scheduleHeartbeat(nextCheck);
}

function invalid(message) {
  throw new YuceError('INVALID_SELECTION', message);
}

function selectionFrom(url, maximumDepth) {
  const params = url.searchParams;
  const start = params.get('start');
  const end = params.get('end');
  if (!isDate(start) || !isDate(end) || start > end) invalid('请选择有效的统计日期。');
  const path = params.getAll('category');
  if (path.length > maximumDepth || path.some(name => !name.trim() || name.length > 150)) invalid('请选择有效类目。');
  return { start, end, path };
}

async function whileSignedIn(query, empty) {
  try {
    return await query();
  } catch (error) {
    if (!['YUCE_LOGIN_REQUIRED', 'YUCE_SOURCE_NOT_READY'].includes(error.code)) throw error;
    return { ...empty, sourceStatus: error.code === 'YUCE_LOGIN_REQUIRED' ? 'login_required' : 'source_not_ready' };
  }
}

async function demandOptions() {
  const bounds = await whileSignedIn(() => yuce.dateBounds(), { minDate: null, maxDate: null });
  return { ...bounds, groups: ROOT_GROUPS };
}

async function categoryOptions(url) {
  if (!url.search) return Array.from(categories, ([id, { label }]) => ({ id, label }));
  const selection = selectionFrom(url, 2);
  const level = selection.path.length + 1;
  return whileSignedIn(async () => ({ items: await yuce.categories(selection), level }), { items: [], level });
}

function textFilters(params) {
  const search = params.get('search')?.trim() ?? '';
  const terms = [...new Set(params.getAll('term').map(term => term.trim()))];
  if (search.length > 150 || terms.length > 50 || terms.some(term => !term || term.length > 150)) {
    invalid('搜索词过长或选中的词过多。');
  }
  return { search, terms };
}

async function demandWordRoots(url) {
  const selection = selectionFrom(url, 3);
  if (!selection.path.length) invalid('请选择一级类目。');
  const group = url.searchParams.get('group') ?? 'all';
  const page = Number(url.searchParams.get('page') ?? '1');
  const pageSize = Number(url.searchParams.get('pageSize') ?? '20');
  if (!ROOT_GROUPS.some(item => item.id === group) || !Number.isInteger(page) || page < 1 || page > 10000 ||
      !Number.isInteger(pageSize) || pageSize < 1 || pageSize > 100) invalid('分页或词根分组无效。');
  const { search } = textFilters(url.searchParams);
  return whileSignedIn(() => yuce.wordRoots({ ...selection, group, page, pageSize, search }), {
    rows: [], total: null, page, pageSize, dateRange: null, fetchedAt: null,
  });
}

async function demandTable(url, kind) {
  const selection = selectionFrom(url, 3);
  if (!selection.path.length) invalid('请选择一级类目。');
  const page = Number(url.searchParams.get('page') ?? '1');
  const pageSize = Number(url.searchParams.get('pageSize') ?? '20');
  if (!Number.isInteger(page) || page < 1 || page > 10000 ||
      !Number.isInteger(pageSize) || pageSize < 1 || pageSize > 100) invalid('分页无效。');
  const filters = textFilters(url.searchParams);
  const exact = url.searchParams.get(kind === 'keywords' ? 'keyword' : 'productId')?.trim();
  if (exact !== undefined && (!exact || exact.length > 150)) invalid('请输入有效的搜索词或商品 ID。');
  return whileSignedIn(() => yuce.table(kind, { ...selection, page, pageSize, ...filters, exact }), {
    rows: [], total: null, page, pageSize, fetchedAt: null,
  });
}

async function demandKeywordTrend(url) {
  const selection = selectionFrom(url, 1);
  const metric = url.searchParams.get('metric') ?? 'search';
  const keyword = url.searchParams.get('keyword')?.trim();
  if (!selection.path.length || !keyword || keyword.length > 150 || !KEYWORD_METRICS.has(metric) ||
      Date.parse(selection.end) - Date.parse(selection.start) >= 366 * 86400000) {
    invalid('请选择有效的类目、搜索词、趋势指标和日期范围。');
  }
  return whileSignedIn(async () => ({ points: await yuce.keywordTrend({ ...selection, metric, keyword }) }), { points: [] });
}

async function authenticate(request, response) {
  const length = Number(request.headers['content-length']);
  if (request.headers['x-business-login'] !== 'account-form' ||
      request.headers['content-type']?.split(';')[0] !== 'application/json') {
    reply(response, 403, { error: '请求来源无效。' });
    return;
  }
  if (!Number.isInteger(length) || length < 1 || length > 4096) {
    reply(response, 400, { error: '请输入有效的账号和密码。' });
    return;
  }
  if (loggingIn) {
    reply(response, 409, { error: '已有登录请求正在处理，请稍候。' });
    return;
  }
  loggingIn = true;
  try {
    let credentials;
    try {
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      credentials = parseCredentials(Buffer.concat(chunks));
    } catch {
      reply(response, 400, { error: '请输入有效的账号和密码。' });
      return;
    }
    await yuce.login(credentials);
    reply(response, 200, { status: 'connected' });
  } catch (error) {
    const known = error instanceof YuceError;
    const code = known ? error.code : 'LOGIN_UNAVAILABLE';
    const status = code === 'LOGIN_REJECTED' ? 401 : code === 'LOGIN_VERIFICATION' ? 409 : 502;
    reply(response, status, { code, error: known ? error.message : '暂时无法登录，请稍后再试。' });
  } finally {
    loggingIn = false;
  }
}

async function demandSample(url) {
  const id = url.searchParams.get('category') ?? 'electronics';
  const category = categories.get(id);
  if (!category) throw new YuceError('INVALID_CATEGORY', '请选择有效类目。');

  let sample;
  try {
    sample = { ...await yuce.sample(category.source), dataMode: 'live' };
  } catch (error) {
    if (!['YUCE_LOGIN_REQUIRED', 'YUCE_SOURCE_NOT_READY'].includes(error.code)) throw error;
    sample = { rows: [], dateRange: null, fetchedAt: null, dataMode: 'unavailable', status: 'login_required' };
  }
  const { word, searchIndex, change } = sample.rows[0] ?? {};
  return { category: { id, label: category.label }, word, searchIndex, change, ...sample };
}

function reply(response, status, data) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify(data));
}

const server = createServer(async (request, response) => {
  const url = new URL(request.url, 'http://localhost');
  if (request.method === 'POST' && url.pathname === '/api/v1/source/login') {
    await authenticate(request, response);
    return;
  }
  const route = routes.get(url.pathname);
  if (request.method !== 'GET' || !route) {
    reply(response, 404, { error: '接口不存在。' });
    return;
  }
  try {
    reply(response, 200, await route(url));
  } catch (error) {
    if (error instanceof YuceError) {
      const invalidRequest = ['INVALID_CATEGORY', 'INVALID_SELECTION'].includes(error.code);
      reply(response, invalidRequest ? 400 : 502, { code: error.code, error: error.message });
    } else {
      reply(response, 502, { code: 'UPSTREAM_UNAVAILABLE', error: '服务器暂时无法查询数据源，请稍后重试。' });
    }
  }
});

async function removeStaleSocket(path) {
  const existing = await lstat(path).catch(error => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  if (!existing) return;
  if (!existing.isSocket()) throw new Error('Socket path is already occupied: ' + path);
  await new Promise((resolve, reject) => {
    const probe = createConnection(path);
    probe.once('connect', () => {
      probe.destroy();
      reject(new Error('The data API is already listening: ' + path));
    });
    probe.once('error', error => error.code === 'ECONNREFUSED' ? resolve() : reject(error));
    probe.setTimeout(1500, () => {
      probe.destroy();
      reject(new Error('Could not check existing data API socket: ' + path));
    });
  });
  await unlink(path);
}

function stop() {
  stopping = true;
  clearTimeout(heartbeatTimer);
  server.close();
  yuce.child.kill();
}
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
yuce.child.once('exit', () => { if (!stopping) process.exit(1); });

try {
  await once(yuce.child, 'spawn');
  server.listen(socket);
  await once(server, 'listening');
  await chmod(socket, 0o600);
  scheduleHeartbeat(15000);
} catch (error) {
  stop();
  throw error;
}

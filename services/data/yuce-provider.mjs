import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { homedir, platform } from 'node:os';
import { join } from 'node:path';
import { categoryRequest, isDate, wordRootRequest } from './demand-filters.mjs';
import { keywordTrendPoints, keywordTrendRequest, keywordTrendTemplate, tableRequest, tableRows, tableTemplate } from './report-tables.mjs';

const origin = 'https://hq.yucekj.com';
const configHome = process.env.XDG_CONFIG_HOME || join(homedir(), '.config');
const defaultConfig = join(configHome, 'market-insights', 'workbench-query-config.json');
const config = JSON.parse(await readFile(process.env.WORKBENCH_QUERY_CONFIG ||
  new URL('./workbench-query-config.json', import.meta.url), 'utf8').catch(error => {
  if (error.code === 'ENOENT' && !process.env.WORKBENCH_QUERY_CONFIG) return readFile(defaultConfig, 'utf8');
  throw error;
}));
const legacyDate = await readFile(process.env.MARKET_LEGACY_TEMPLATE ||
  new URL('./demand-template.json', import.meta.url), 'utf8')
  .then(data => JSON.parse(data).dateRange)
  .catch(error => {
    if (error.code === 'ENOENT' && !process.env.MARKET_LEGACY_TEMPLATE) return null;
    throw error;
  });

export class YuceError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

function launchBrowser(state) {
  const chrome = process.env.MARKET_CHROME_BIN || (platform() === 'darwin'
    ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : 'google-chrome');
  const mode = process.env.MARKET_CHROME_MODE || (process.env.DISPLAY ? 'windowed' : 'headless');
  if (!['headless', 'windowed'].includes(mode)) throw new Error('MARKET_CHROME_MODE must be headless or windowed.');
  const window = mode === 'headless' ? '--headless' : '--start-maximized';
  const child = spawn(chrome, [
    '--remote-debugging-pipe', `--user-data-dir=${join(state, 'chrome')}`,
    '--no-first-run', '--no-default-browser-check', '--disable-sync',
    '--password-store=basic', window, origin,
  ], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
  const pending = new Map();
  let sequence = 0;
  let buffer = '';
  let ended = false;
  function close() {
    ended = true;
    for (const { finish } of pending.values()) finish(new Error('浏览器连接已断开。'));
  }
  child.on('error', close);
  child.on('exit', close);
  child.stdio[3].on('error', close);
  child.stdio[4].on('error', close);
  child.stdio[4].setEncoding('utf8');
  child.stdio[4].on('data', text => {
    buffer += text;
    const frames = buffer.split('\0');
    buffer = frames.pop();
    for (const frame of frames) {
      const message = JSON.parse(frame);
      pending.get(message.id)?.finish(message.error ? new Error('浏览器请求失败。') : null, message.result);
    }
  });
  function call(method, params = {}, sessionId) {
    return new Promise((resolve, reject) => {
      if (ended) {
        reject(new Error('服务器浏览器未运行。'));
        return;
      }
      const id = ++sequence;
      const timer = setTimeout(() => finish(new Error('服务器浏览器请求超时。')), 18000);
      function finish(error, result) {
        clearTimeout(timer);
        pending.delete(id);
        if (error) reject(error);
        else resolve(result);
      }
      pending.set(id, { finish });
      child.stdio[3].write(JSON.stringify({ id, method, params, sessionId }) + '\0');
    });
  }
  return { call, child };
}

async function fetchCard(request) {
  if (location.origin !== 'https://hq.yucekj.com') return { status: 401 };
  const response = await fetch(request.endpoint, {
    method: 'POST', credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', 'Yuce-App-Version': request.appVersion },
    body: JSON.stringify(request.body), signal: AbortSignal.timeout(12000),
  });
  const contents = await response.json().catch(() => null);
  if (request.kind !== 'roots') return { status: response.status, code: contents?.code, data: contents?.data };
  const rows = Array.isArray(contents?.data?.cardData) ? contents.data.cardData.map(row => ({
    word: row.columns?.[0], searchIndex: row.columns?.[1], change: row.columns?.[2],
    indexValue: row.origs?.[1],
  })) : null;
  return { status: response.status, code: contents?.code, data: { rows, total: contents?.data?.page?.total } };
}

async function submitLogin({ account, password }) {
  if (location.origin !== 'https://hq.yucekj.com' || !location.hash.startsWith('#/login')) return 'not_login';
  const visible = element => element.getClientRects().length > 0;
  const switchTab = [...document.querySelectorAll('[role="tab"], button, a, span, div')]
    .find(element => element.childElementCount === 0 && element.textContent.trim() === '账号登录' && visible(element));
  switchTab?.click();
  for (let i = 0; i < 25; i++) {
    const passwordField = [...document.querySelectorAll('input[type="password"]')].find(visible);
    const accountField = [...document.querySelectorAll('input')]
      .find(field => /账号|用户名|account|username/i.test(field.placeholder) && visible(field));
    if (!passwordField || !accountField) {
      await new Promise(resolve => setTimeout(resolve, 100));
      continue;
    }
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    for (const [field, value] of [[accountField, account], [passwordField, password]]) {
      field.focus();
      setter.call(field, value);
      field.dispatchEvent(new Event('input', { bubbles: true }));
      field.dispatchEvent(new Event('change', { bubbles: true }));
    }
    await new Promise(resolve => setTimeout(resolve, 100));
    const button = [...document.querySelectorAll('button, [role="button"]')]
      .find(element => element.textContent.replace(/\s/g, '') === '登录' && visible(element));
    if (!button || button.disabled || button.getAttribute('aria-disabled') === 'true') return 'not_ready';
    setTimeout(() => button.click(), 30);
    return 'submitted';
  }
  return 'not_ready';
}

function readLoginState() {
  if (location.origin !== 'https://hq.yucekj.com') return 'verification';
  if (!location.hash.startsWith('#/login')) return 'left_form';
  const text = document.body?.innerText ?? '';
  if (/滑动验证|拖动滑块|安全验证|请完成验证|人机验证|验证码错误/.test(text)) return 'verification';
  if (/账号或密码错误|账户或密码错误|密码错误|密码不正确|账号不存在|账户不存在|用户名.*密码.*错误|登录失败/.test(text)) return 'rejected';
  return 'waiting';
}

export function createYuceProvider(state) {
  const browser = launchBrowser(state);
  const inFlight = new Map();
  let lastSuccess;

  async function selectPage() {
    const { targetInfos } = await browser.call('Target.getTargets');
    return targetInfos.find(target => target.type === 'page' &&
      URL.canParse(target.url) && new URL(target.url).origin === origin);
  }

  async function query(endpoint, body, kind, appVersion = config.appVersion, strictSessionCheck = false) {
    const page = await selectPage();
    if (!page) throw new YuceError('YUCE_SOURCE_NOT_READY', '数据源页面尚未就绪。');
    if (new URL(page.url).hash.startsWith('#/login')) {
      throw new YuceError('YUCE_LOGIN_REQUIRED', '请在后台完成数据源登录。');
    }
    const { sessionId } = await browser.call('Target.attachToTarget', { targetId: page.targetId, flatten: true });
    try {
      const request = { endpoint, body, kind, appVersion };
      const response = await browser.call('Runtime.evaluate', {
        expression: `(${fetchCard.toString()})(${JSON.stringify(request)})`,
        awaitPromise: true, returnByValue: true,
      }, sessionId);
      const data = response.result?.value;
      const forbidden = data?.status === 403 || data?.code === '403';
      if (data?.status === 401 || /unauth|login|^401$/i.test(data?.code ?? '') ||
          (forbidden && !strictSessionCheck)) {
        throw new YuceError('YUCE_LOGIN_REQUIRED', '请在后台完成数据源登录。');
      }
      if (data?.status !== 200 || data?.code !== '200' || data.data == null) {
        throw new YuceError('YUCE_NO_SAMPLE', '数据源未返回可用结果，请稍后重试。');
      }
      lastSuccess = performance.now();
      return data.data;
    } finally {
      await browser.call('Target.detachFromTarget', { sessionId }).catch(() => {});
    }
  }

  async function wordRoots(selection) {
    const key = JSON.stringify(selection);
    if (!inFlight.has(key)) {
      inFlight.set(key, query('/api/reportFormItem/getCardData', wordRootRequest(config, selection), 'roots')
        .finally(() => inFlight.delete(key)));
    }
    const { rows, total } = await inFlight.get(key);
    if (!Array.isArray(rows)) throw new YuceError('YUCE_NO_SAMPLE', '数据源未返回可用结果，请稍后重试。');
    return {
      rows, page: selection.page, pageSize: selection.pageSize, total: Number.isInteger(total) ? total : null,
      dateRange: selection.start + ' ~ ' + selection.end, fetchedAt: new Date().toISOString(),
    };
  }

  async function requestSample(sourceCategory) {
    let [start, end] = legacyDate?.split(/\s*~\s*/) ?? [];
    if (!isDate(start) || !isDate(end)) start = end = (await dateBounds()).maxDate;
    return wordRoots({ start, end, path: [sourceCategory], group: 'all', page: 1, pageSize: 8 });
  }

  async function table(kind, selection) {
    const template = await tableTemplate(kind);
    const rows = await query(template.path, tableRequest(template, kind, selection), 'table', template.appVersion);
    return tableRows(template, kind, rows, selection);
  }

  async function keywordTrend(selection) {
    const template = await keywordTrendTemplate(selection.metric);
    const data = await query(template.path, keywordTrendRequest(template, selection), 'table', template.appVersion);
    return keywordTrendPoints(template, data, selection);
  }

  async function dateBounds({ strictSessionCheck = false } = {}) {
    const data = await query('/api/exploreData/queryFieldMinMaxValue', { fieldId: config.dimensions[0].fields.date },
      'table', config.appVersion, strictSessionCheck);
    const minDate = String(data.minValue ?? '').slice(0, 10);
    const maxDate = String(data.maxValue ?? '').slice(0, 10);
    if (!isDate(minDate) || !isDate(maxDate)) throw new YuceError('YUCE_NO_SAMPLE', '无法读取可用统计日期。');
    return { minDate, maxDate };
  }

  async function categories(selection) {
    const names = new Set();
    for (let page = 1; ; page += 1) {
      const body = categoryRequest(config, selection, page);
      const data = await query('/api/exploreData/queryFieldUniqueValue', body);
      if (!Array.isArray(data.records)) throw new YuceError('YUCE_NO_SAMPLE', '无法读取类目。');
      const before = names.size;
      for (const name of data.records) if (typeof name === 'string' && name.trim()) names.add(name);
      if (data.records.length < body.pageSize) return [...names];
      if (names.size === before || page === 20) throw new YuceError('YUCE_NO_SAMPLE', '无法完整读取类目。');
    }
  }

  async function login(credentials) {
    const page = await selectPage();
    if (!page) throw new YuceError('LOGIN_VERIFICATION', '请在验证窗口完成登录。');
    if (!new URL(page.url).hash.startsWith('#/login')) {
      try {
        await dateBounds();
        return;
      } catch (error) {
        if (error.code !== 'YUCE_LOGIN_REQUIRED') throw error;
      }
    }
    const { sessionId } = await browser.call('Target.attachToTarget', { targetId: page.targetId, flatten: true });
    try {
      if (!new URL(page.url).hash.startsWith('#/login')) {
        await browser.call('Page.navigate', { url: origin + '/#/login' }, sessionId);
        await new Promise(resolve => setTimeout(resolve, 1000));
      }
      const submission = await browser.call('Runtime.evaluate', {
        expression: `(${submitLogin.toString()})(${JSON.stringify(credentials)})`,
        awaitPromise: true, returnByValue: true, userGesture: true,
      }, sessionId);
      if (submission.result?.value !== 'submitted') {
        throw new YuceError('LOGIN_VERIFICATION', '登录表单需要额外操作，请打开验证窗口继续。');
      }
      for (let i = 0; i < 17; i++) {
        await new Promise(resolve => setTimeout(resolve, 600));
        const status = await browser.call('Runtime.evaluate', {
          expression: `(${readLoginState.toString()})()`, returnByValue: true,
        }, sessionId).then(response => response.result?.value).catch(() => undefined);
        if (status === 'rejected') throw new YuceError('LOGIN_REJECTED', '登录失败，请核对账号和密码。');
        if (status === 'verification') throw new YuceError('LOGIN_VERIFICATION', '请在验证窗口完成安全验证。');
        if (status === 'left_form') {
          try {
            await dateBounds();
            return;
          } catch (error) {
            if (error.code !== 'YUCE_LOGIN_REQUIRED') throw error;
          }
        }
      }
      throw new YuceError('LOGIN_VERIFICATION', '登录尚未确认，请在验证窗口查看并继续。');
    } finally {
      await browser.call('Target.detachFromTarget', { sessionId }).catch(() => {});
    }
  }
  return {
    sample: requestSample, categories, dateBounds, wordRoots, table, keywordTrend, login, child: browser.child,
    lastSuccessAt: () => lastSuccess,
  };
}

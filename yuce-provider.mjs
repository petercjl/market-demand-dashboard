import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

const origin = 'https://hq.yucekj.com';
const template = JSON.parse(await readFile(new URL('./demand-template.json', import.meta.url), 'utf8'));

export class YuceError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

function launchBrowser(state) {
  const child = spawn('/usr/bin/google-chrome', [
    '--remote-debugging-pipe', `--user-data-dir=${join(state, 'chrome')}`,
    '--no-first-run', '--no-default-browser-check', '--disable-sync',
    '--password-store=basic', '--start-maximized', origin,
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
  const response = await fetch('/api/reportFormItem/getCardData', {
    method: 'POST', credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', 'Yuce-App-Version': request.appVersion },
    body: JSON.stringify(request.body), signal: AbortSignal.timeout(12000),
  });
  const contents = await response.json().catch(() => null);
  const rows = Array.isArray(contents?.data?.cardData) ? contents.data.cardData.slice(0, 8).map(row => ({
    word: row.columns?.[0], searchIndex: row.columns?.[1], change: row.columns?.[2],
    indexValue: row.origs?.[1],
  })) : null;
  return { status: response.status, code: contents?.code, rows };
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

  async function selectPage() {
    const { targetInfos } = await browser.call('Target.getTargets');
    return targetInfos.find(target => target.type === 'page' &&
      URL.canParse(target.url) && new URL(target.url).origin === origin);
  }

  async function requestSample(sourceCategory) {
    const page = await selectPage();
    if (!page || new URL(page.url).hash.startsWith('#/login')) {
      throw new YuceError('YUCE_LOGIN_REQUIRED', '请在后台完成数据源登录。');
    }
    const { sessionId } = await browser.call('Target.attachToTarget', { targetId: page.targetId, flatten: true });
    try {
      const request = structuredClone(template);
      request.body.cancelToken = randomUUID();
      const conditions = request.body.cardDataConfigList.find(item => item.type === 'QUERY_CONDITION');
      const category = conditions.cardDataConfigElement.queryConfigList[0].queryList
        .find(item => item.fieldId === 'D2xebYAN9d');
      category.conditionItems[0].keys = [sourceCategory];
      const response = await browser.call('Runtime.evaluate', {
        expression: `(${fetchCard.toString()})(${JSON.stringify(request)})`,
        awaitPromise: true, returnByValue: true,
      }, sessionId);
      const data = response.result?.value;
      if ([401, 403].includes(data?.status) || /unauth|login|^(401|403)$/i.test(data?.code ?? '')) {
        throw new YuceError('YUCE_LOGIN_REQUIRED', '请在后台完成数据源登录。');
      }
      if (data?.status !== 200 || data?.code !== '200' || !Array.isArray(data.rows)) {
        throw new YuceError('YUCE_NO_SAMPLE', '数据源未返回可用结果，请稍后重试。');
      }
      return { rows: data.rows, dateRange: template.dateRange, fetchedAt: new Date().toISOString() };
    } finally {
      await browser.call('Target.detachFromTarget', { sessionId }).catch(() => {});
    }
  }

  async function sample(sourceCategory) {
    if (!inFlight.has(sourceCategory)) {
      inFlight.set(sourceCategory, requestSample(sourceCategory).finally(() => inFlight.delete(sourceCategory)));
    }
    return inFlight.get(sourceCategory);
  }

  async function login(credentials) {
    const page = await selectPage();
    if (!page) throw new YuceError('LOGIN_VERIFICATION', '请在验证窗口完成登录。');
    if (!new URL(page.url).hash.startsWith('#/login')) {
      try {
        await requestSample('3C数码配件');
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
            await requestSample('3C数码配件');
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
  return { sample, login, child: browser.child };
}

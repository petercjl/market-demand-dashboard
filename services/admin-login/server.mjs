import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer, request as proxyRequest } from 'node:http';
import { join } from 'node:path';
import { loadAdminConfig, readVerificationKey } from './config.mjs';

const config = await loadAdminConfig();
const host = '127.0.0.1:' + config.localPort;
const origin = `http://${host}`;
const key = await readVerificationKey(config.verificationKeyFile);
const loginHTML = await readFile(new URL('./login.html', import.meta.url));
// Keep Unix socket names short and private, even when macOS uses a long home or TMPDIR.
const tunnelDirectory = await mkdtemp('/tmp/market-admin-');
const apiSocket = join(tunnelDirectory, 'api.sock');
const loginSocket = join(tunnelDirectory, 'login.sock');
const loginAssets = /^\/(?:vnc(?:_lite)?\.html(?:\?|$)|(?:app|core|vendor|include)\/)/;

function forward(request, response, socketPath, headers = {}) {
  const upstream = proxyRequest({ socketPath, path: request.url, method: request.method, headers }, result => {
    response.writeHead(result.statusCode, { ...result.headers, 'Cache-Control': 'no-store' });
    result.pipe(response);
  });
  upstream.on('error', () => {
    if (response.headersSent) {
      response.destroy();
      return;
    }
    response.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' });
    response.end(JSON.stringify({ error: '服务器暂时无法连接，请稍后重试。' }));
  });
  response.once('close', () => { if (!response.writableFinished) upstream.destroy(); });
  upstream.setTimeout(44000, () => upstream.destroy());
  if (request.method === 'POST') request.pipe(upstream);
  else upstream.end();
}

const server = createServer((request, response) => {
  if (request.headers.host !== host) {
    response.writeHead(403).end();
  } else if (request.method === 'POST' && request.url === '/api/v1/source/login') {
    const length = Number(request.headers['content-length']);
    if (request.headers.origin !== origin ||
        request.headers['x-business-login'] !== 'account-form' ||
        request.headers['content-type']?.split(';')[0] !== 'application/json' ||
        !Number.isInteger(length) || length < 1 || length > 4096) {
      response.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8' })
        .end(JSON.stringify({ error: '登录请求无效。' }));
      return;
    }
    forward(request, response, apiSocket, {
      'Content-Type': 'application/json',
      'Content-Length': length,
      'X-Business-Login': 'account-form',
    });
  } else if (request.method !== 'GET') {
    response.writeHead(403).end();
  } else if (request.url === '/') {
    response.writeHead(302, { Location: '/login', 'Cache-Control': 'no-store' }).end();
  } else if (request.url === '/login') {
    response.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy': "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; form-action 'none'; frame-ancestors 'none'; base-uri 'none'",
    }).end(loginHTML);
  } else if (/^\/vnc(?:_lite)?\.html(?:\?|$)/.test(request.url) &&
      !new URL(request.url, origin).searchParams.has('verification')) {
    response.writeHead(302, { Location: '/login', 'Cache-Control': 'no-store' }).end();
  } else if (loginAssets.test(request.url)) {
    forward(request, response, loginSocket, { 'X-Business-Login-Key': key });
  } else {
    response.writeHead(404).end();
  }
});

server.on('upgrade', (request, client, head) => {
  if (request.url !== '/websockify' || request.headers.host !== host || request.headers.origin !== origin) {
    client.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
    return;
  }
  const headers = { 'X-Business-Login-Key': key };
  for (const name of ['host', 'origin', 'connection', 'upgrade', 'sec-websocket-key',
    'sec-websocket-version', 'sec-websocket-protocol', 'sec-websocket-extensions']) {
    if (request.headers[name] != null) headers[name] = request.headers[name];
  }
  const upstream = proxyRequest({
    socketPath: loginSocket, path: request.url, method: 'GET',
    headers,
  });
  client.on('error', () => upstream.destroy());
  client.on('close', () => upstream.destroy());
  upstream.on('upgrade', (response, target, extra) => {
    let header = 'HTTP/1.1 101 Switching Protocols\r\n';
    for (let i = 0; i < response.rawHeaders.length; i += 2) {
      header += `${response.rawHeaders[i]}: ${response.rawHeaders[i + 1]}\r\n`;
    }
    client.write(header + '\r\n');
    if (extra.length) client.write(extra);
    if (head.length) target.write(head);
    target.on('error', () => client.destroy());
    client.on('error', () => target.destroy());
    client.on('close', () => target.destroy());
    target.on('close', () => client.destroy());
    client.pipe(target).pipe(client);
  });
  upstream.on('response', response => {
    response.resume();
    client.end('HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\n\r\n');
  });
  upstream.on('error', () => client.destroy());
  upstream.end();
});

let tunnel;
let retry;
let stopping = false;
function connectTunnel() {
  tunnel = spawn('/usr/bin/ssh', [
    ...(config.sshConfigFile ? ['-F', config.sshConfigFile] : []),
    '-NT', '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=yes',
    '-o', 'ExitOnForwardFailure=yes', '-o', 'ConnectTimeout=8',
    '-o', 'ServerAliveInterval=20', '-o', 'ServerAliveCountMax=3',
    '-o', 'StreamLocalBindUnlink=yes', '-o', 'StreamLocalBindMask=0177',
    '-L', `${apiSocket}:${config.remoteApiSocket}`,
    '-L', `${loginSocket}:127.0.0.1:${config.remoteVerificationPort}`, config.sshTarget,
  ], { stdio: 'ignore' });
  tunnel.on('error', error => console.error(error.message));
  tunnel.on('close', () => {
    if (stopping) void cleanup();
    else retry = setTimeout(connectTunnel, 2500);
  });
}

async function cleanup() {
  await rm(tunnelDirectory, { recursive: true, force: true });
}

function shutdown() {
  if (stopping) return;
  stopping = true;
  clearTimeout(retry);
  if (tunnel && tunnel.exitCode === null && tunnel.signalCode === null) tunnel.kill();
  else void cleanup();
  server.close();
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
server.on('error', error => {
  console.error(error.message);
  process.exitCode = 1;
  shutdown();
});
server.listen(config.localPort, '127.0.0.1', connectTunnel);

import { readFile } from 'node:fs/promises';
import { createServer, request as requestAPI } from 'node:http';
import { homedir } from 'node:os';
import { join } from 'node:path';

const html = await readFile(new URL('./business-dashboard.html', import.meta.url));
const scripts = new Map(await Promise.all(['workbench.mjs', 'pane-layout.mjs', 'keyword-trend.mjs'].map(async name =>
  ['/' + name, await readFile(new URL('./' + name, import.meta.url))])));
const stateHome = process.env.XDG_STATE_HOME || join(homedir(), '.local', 'state');
const apiSocket = process.env.MARKET_API_SOCKET || join(stateHome, 'business-api', 'api.sock');
const host = process.env.MARKET_DASHBOARD_HOST || '127.0.0.1';
const port = Number(process.env.MARKET_DASHBOARD_PORT || 18776);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('MARKET_DASHBOARD_PORT must be a valid TCP port.');

const dataPaths = new Set([
  '/api/v1/demand/categories', '/api/v1/demand/sample',
  '/api/v1/demand/options', '/api/v1/demand/word-roots',
  '/api/v1/demand/keywords', '/api/v1/demand/products',
  '/api/v1/demand/keyword-trend',
]);
const http = createServer((request, response) => {
  if (request.method !== 'GET') {
    response.writeHead(405, { Allow: 'GET' }).end();
    return;
  }
  const pathname = request.url.split('?', 1)[0];
  if (pathname === '/health') {
    response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
      .end(JSON.stringify({ service: 'market-dashboard', status: 'ok' }));
    return;
  }
  if (pathname === '/') {
    response.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; img-src https:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'",
    }).end(html);
    return;
  }
  if (scripts.has(pathname)) {
    response.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-store' }).end(scripts.get(pathname));
    return;
  }
  if (!dataPaths.has(pathname)) {
    response.writeHead(404).end();
    return;
  }
  const upstream = requestAPI({ socketPath: apiSocket, path: request.url, method: 'GET' }, result => {
    response.writeHead(result.statusCode, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    });
    result.pipe(response);
  });
  upstream.on('error', () => {
    if (response.headersSent) {
      response.destroy();
      return;
    }
    response.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    response.end(JSON.stringify({ error: '数据服务暂时无法连接，请稍后重试。' }));
  });
  upstream.setTimeout(22000, () => upstream.destroy());
  response.once('close', () => {
    if (!response.writableFinished) upstream.destroy();
  });
  upstream.end();
});

http.listen(port, host);

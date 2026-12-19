import { appendFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import http from 'node:http';
import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';

export const DOORDASH_ORDER_DETAIL_TARGET = 'https://merchant-portal.doordash.com/merchant-analytics-service/api/v1/orders_details/';
const blockedHeaders = new Set(['host', 'connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization', 'te', 'trailer', 'transfer-encoding', 'upgrade', 'content-length']);

export function createRequestDumpLogger({ filePath = null, output = console.log } = {}) {
  const options = { encoding: 'utf8', mode: 0o600 };
  if (filePath) {
    mkdirSync(dirname(filePath), { recursive: true, mode: 0o700 });
    appendFileSync(filePath, '', options);
  }
  let warned = false;
  return (event) => {
    const line = JSON.stringify(event);
    output(line);
    if (filePath) {
      try { appendFileSync(filePath, `${line}\n`, options); }
      catch (error) {
        if (!warned) output(JSON.stringify({ service: 'request-dump', event: 'log-file-error', filePath, code: error.code || 'WRITE_FAILED' }));
        warned = true;
      }
    }
  };
}

export function createRequestDumpServer({ log = (event) => console.log(JSON.stringify(event)), fetchUpstream = fetch, forward = true, maxBodyBytes = 1024 * 1024 } = {}) {
  const server = http.createServer({ maxHeaderSize: 128 * 1024 }, async (req, res) => {
    const requestId = randomUUID();
    const pathname = new URL(req.url || '/', 'http://localhost').pathname;
    const dumpUrl = `http://${req.headers.host || 'localhost'}${pathname}`;
    const reply = (status, body) => { res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-request-dump-id': requestId, 'x-request-dump-url': dumpUrl }); res.end(JSON.stringify(body)); };
    if (req.method === 'GET' && pathname === '/health') return reply(200, { service: 'request-dump', ok: true });
    if (req.method !== 'POST' || pathname !== '/doordash/order-detail') return reply(404, { error: 'Use POST /doordash/order-detail' });
    try {
      let size = 0;
      const chunks = [];
      for await (const chunk of req) {
        size += chunk.length;
        if (size <= maxBodyBytes) chunks.push(Buffer.from(chunk));
      }
      if (size > maxBodyBytes) return reply(413, { error: 'Request body too large' });
      const bytes = Buffer.concat(chunks);
      const text = bytes.toString('utf8');
      let body;
      try { body = JSON.parse(text); } catch { body = text; }
      const received = {
        cookie: Boolean(req.headers.cookie), ddAttKey: Boolean(req.headers['dd-att-key']), bodyBytes: size,
        cookieBytes: Buffer.byteLength(req.headers.cookie || ''), ddAttKeyBytes: Buffer.byteLength(String(req.headers['dd-att-key'] || '')),
        cookieNames: (req.headers.cookie || '').split(';').filter((part) => part.includes('=')).map((part) => part.slice(0, part.indexOf('=')).trim()),
      };
      // Intentionally raw, development-only diagnostics explicitly requested for wire comparison.
      log({ service: 'request-dump', event: 'request', requestId, timestamp: new Date().toISOString(), method: req.method, path: pathname, headers: req.headers, rawHeaders: req.rawHeaders, body, bodyText: text, received });
      if (!forward) return reply(200, { service: 'request-dump', requestId, forwarded: false, received });
      const nominated = String(req.headers.connection || '').split(',').map((name) => name.trim().toLowerCase());
      const headers = Object.fromEntries(Object.entries(req.headers).filter(([key]) => !blockedHeaders.has(key) && !nominated.includes(key)));
      const upstream = await fetchUpstream(DOORDASH_ORDER_DETAIL_TARGET, { method: 'POST', headers, body: bytes, redirect: 'manual', signal: AbortSignal.timeout(25_000) });
      const responseBody = Buffer.from(await upstream.arrayBuffer());
      const responseHeaders = { 'cache-control': 'no-store', 'x-request-dump-id': requestId, 'x-request-dump-url': dumpUrl };
      for (const key of ['content-type', 'x-request-id', 'cf-ray', 'retry-after']) {
        const value = upstream.headers.get(key);
        if (value) responseHeaders[key] = value;
      }
      log({ service: 'request-dump', event: 'response', requestId, status: upstream.status, headers: responseHeaders, bodyBytes: responseBody.length });
      res.writeHead(upstream.status, responseHeaders);
      res.end(responseBody);
    } catch (error) {
      log({ service: 'request-dump', event: 'error', requestId, error: error instanceof Error ? error.message : 'Upstream request failed' });
      if (!res.headersSent) reply(502, { error: 'Request dump could not reach DoorDash', requestId });
      else res.end();
    }
  });
  server.requestTimeout = 30_000;
  server.headersTimeout = 10_000;
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { config } = await import('dotenv');
  config({ quiet: true });
  if (process.env.NODE_ENV === 'production') throw new Error('Request dump service is for local development only');
  const host = process.env.REQUEST_DUMP_HOST || '127.0.0.1';
  const port = Number(process.env.REQUEST_DUMP_PORT || 3011);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid REQUEST_DUMP_PORT');
  const logFile = process.env.REQUEST_DUMP_LOG_FILE === 'off' ? null : resolve(process.env.REQUEST_DUMP_LOG_FILE || 'logs/request-dump.jsonl');
  const log = createRequestDumpLogger({ filePath: logFile });
  const server = createRequestDumpServer({ forward: process.env.REQUEST_DUMP_FORWARD !== 'false', log });
  server.on('error', (error) => { console.error(`[request-dump] ${error.message}`); process.exitCode = 1; });
  server.listen(port, host, () => log({ service: 'request-dump', event: 'listening', url: `http://${host}:${port}/doordash/order-detail`, forward: process.env.REQUEST_DUMP_FORWARD !== 'false', rawCredentialLogging: true, logFile }));
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { server.closeAllConnections(); server.close(); });
}

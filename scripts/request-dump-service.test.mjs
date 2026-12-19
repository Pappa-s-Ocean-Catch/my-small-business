import assert from 'node:assert/strict';
import test from 'node:test';
import { once } from 'node:events';
import { createRequestDumpServer, DOORDASH_ORDER_DETAIL_TARGET } from './request-dump-service.mjs';

test('records actual wire headers/body and forwards only to the fixed DoorDash endpoint', async () => {
  const logs = [];
  let forwarded;
  const server = createRequestDumpServer({ log: (event) => logs.push(event), fetchUpstream: async (url, init) => {
    forwarded = { url, init };
    return new Response('rejected', { status: 418, headers: { 'content-type': 'text/plain', 'x-request-id': 'upstream-123' } });
  } });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  try {
    const base = `http://127.0.0.1:${server.address().port}`;
    const payload = { country: 'AU', storeId: 34, deliveryUuid: 'delivery-1' };
    const response = await fetch(`${base}/doordash/order-detail`, { method: 'POST', headers: { Cookie: 'sid=fixture-cookie', 'dd-att-key': 'fixture-key', 'content-type': 'application/json', origin: 'https://www.doordash.com' }, body: JSON.stringify(payload) });
    assert.equal(response.status, 418);
    assert.equal(await response.text(), 'rejected');
    assert.equal(response.headers.get('x-request-id'), 'upstream-123');
    const dump = logs.find((event) => event.event === 'request');
    assert.equal(dump.headers.cookie, 'sid=fixture-cookie');
    assert.equal(dump.headers['dd-att-key'], 'fixture-key');
    assert.deepEqual(dump.body, payload);
    assert.equal(forwarded.url, DOORDASH_ORDER_DETAIL_TARGET);
    assert.equal(forwarded.init.headers.cookie, 'sid=fixture-cookie');
    assert.equal(forwarded.init.headers['dd-att-key'], 'fixture-key');
    assert.equal(forwarded.init.headers.host, undefined);
    assert.equal(forwarded.init.redirect, 'manual');
    assert.equal((await fetch(`${base}/?target=https://example.com`, { method: 'POST', body: '{}' })).status, 404);
  } finally { server.closeAllConnections(); await new Promise((resolve) => server.close(resolve)); }
});

test('dump-only mode avoids upstream requests and limits accepted input size', async () => {
  let forwards = 0;
  const server = createRequestDumpServer({ forward: false, maxBodyBytes: 128, log() {}, fetchUpstream: async () => { forwards++; throw new Error('unexpected upstream request'); } });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  try {
    const base = `http://127.0.0.1:${server.address().port}`;
    assert.equal((await fetch(`${base}/health`)).status, 200);
    const response = await fetch(`${base}/doordash/order-detail`, { method: 'POST', headers: { 'dd-att-key': 'fixture-key' }, body: '{}' });
    assert.equal(response.status, 200);
    const data = await response.json();
    assert.equal(data.received.ddAttKey, true);
    assert.equal(data.received.cookie, false);
    assert.doesNotMatch(JSON.stringify(data), /fixture-key/);
    assert.equal((await fetch(`${base}/doordash/order-detail`, { method: 'POST', body: 'x'.repeat(129) })).status, 413);
    assert.equal(forwards, 0);
  } finally { server.closeAllConnections(); await new Promise((resolve) => server.close(resolve)); }
});

test('Expo config exposes the override in development and excludes it in production', async () => {
  const { readFile } = await import('node:fs/promises');
  const { runInNewContext } = await import('node:vm');
  const config = await readFile(new URL('../apps/pappas-order-management/app.config.js', import.meta.url), 'utf8');
  for (const mode of ['development', 'production']) {
    const context = { module: { exports: {} }, process: { env: { NODE_ENV: mode, OVERRIDE_DD_ORDER_DETAIL_URL: 'http://10.0.2.2:3011/doordash/order-detail' } } };
    runInNewContext(config, context);
    assert.equal(context.module.exports.expo.extra.doorDashOrderDetailOverrideUrl, mode === 'development' ? context.process.env.OVERRIDE_DD_ORDER_DETAIL_URL : '');
  }
});

test('the standalone CLI starts, serves health, and shuts down cleanly', async () => {
  const { createServer } = await import('node:net');
  const { spawn } = await import('node:child_process');
  const { createInterface } = await import('node:readline');
  const { fileURLToPath } = await import('node:url');
  const probe = createServer();
  probe.listen(0, '127.0.0.1'); await once(probe, 'listening');
  const port = probe.address().port;
  await new Promise((resolve) => probe.close(resolve));
  const child = spawn(process.execPath, [fileURLToPath(new URL('./request-dump-service.mjs', import.meta.url))], {
    env: { ...process.env, NODE_ENV: 'development', REQUEST_DUMP_HOST: '127.0.0.1', REQUEST_DUMP_PORT: String(port), REQUEST_DUMP_FORWARD: 'false', REQUEST_DUMP_LOG_FILE: 'off' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const lines = createInterface({ input: child.stdout });
  try {
    const [line] = await once(lines, 'line', { signal: AbortSignal.timeout(5000) });
    const started = JSON.parse(line);
    assert.equal(started.event, 'listening');
    assert.equal(started.forward, false);
    assert.equal((await fetch(`http://127.0.0.1:${port}/health`)).status, 200);
  } finally {
    if (child.exitCode === null) {
      const stopped = once(child, 'exit');
      child.kill('SIGTERM');
      await stopped;
    }
    lines.close();
  }
});

test('file logger appends readable JSON lines with private file permissions', async () => {
  const { createRequestDumpLogger } = await import('./request-dump-service.mjs');
  const { mkdtemp, readFile, stat, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const folder = await mkdtemp(join(tmpdir(), 'request-dump-log-'));
  try {
    const file = join(folder, 'logs', 'request-dump.jsonl');
    const output = [];
    const log = createRequestDumpLogger({ filePath: file, output: (line) => output.push(line) });
    log({ event: 'request', headers: { 'dd-att-key': 'fixture-key' } });
    log({ event: 'response', status: 418 });
    const rows = (await readFile(file, 'utf8')).trim().split('\n').map((line) => JSON.parse(line));
    assert.deepEqual(rows, [{ event: 'request', headers: { 'dd-att-key': 'fixture-key' } }, { event: 'response', status: 418 }]);
    assert.equal(output.length, 2);
    assert.equal((await stat(file)).mode & 0o777, 0o600);
  } finally { await rm(folder, { recursive: true, force: true }); }
});

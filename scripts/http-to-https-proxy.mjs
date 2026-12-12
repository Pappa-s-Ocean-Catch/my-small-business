import http from 'node:http';

const port = Number(process.env.HTTP_PROXY_PORT || 3010);
const target = process.env.HTTPS_PROXY_TARGET || 'https://localhost:3002';

const hopByHopRequestHeaders = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'host',
]);

// Node's fetch() transparently decompresses upstream bodies, so strip
// content-encoding and content-length along with hop-by-hop response headers.
const strippedResponseHeaders = new Set([
  ...hopByHopRequestHeaders,
  'content-encoding',
  'content-length',
]);

async function readRequestBody(req) {
  if (req.method === 'GET' || req.method === 'HEAD') {
    return undefined;
  }
  const chunks = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return chunks.length > 0 ? Buffer.concat(chunks) : undefined;
}

function filterRequestHeaders(headers) {
  return Object.fromEntries(
    Object.entries(headers).filter(([key, value]) => {
      if (!value) return false;
      return !hopByHopRequestHeaders.has(key.toLowerCase());
    })
  );
}

function filterResponseHeaders(upstreamHeaders) {
  const out = {};
  for (const [key, value] of upstreamHeaders.entries()) {
    const lower = key.toLowerCase();
    if (strippedResponseHeaders.has(lower) || lower === 'set-cookie') {
      continue;
    }
    out[key] = value;
  }
  if (typeof upstreamHeaders.getSetCookie === 'function') {
    const cookies = upstreamHeaders.getSetCookie();
    if (cookies.length > 0) {
      out['set-cookie'] = cookies;
    }
  }
  return out;
}

const server = http.createServer(async (req, res) => {
  const controller = new AbortController();
  res.on('close', () => {
    if (!res.writableEnded) {
      controller.abort();
    }
  });

  try {
    const body = await readRequestBody(req);
    const upstreamUrl = new URL(req.url || '/', target);

    const upstream = await fetch(upstreamUrl, {
      method: req.method,
      headers: filterRequestHeaders(req.headers),
      body,
      signal: controller.signal,
      redirect: 'manual',
    });

    res.writeHead(upstream.status, filterResponseHeaders(upstream.headers));

    if (!upstream.body || req.method === 'HEAD') {
      res.end();
      return;
    }

    for await (const chunk of upstream.body) {
      res.write(chunk);
    }

    res.end();
  } catch (error) {
    if (controller.signal.aborted) {
      return;
    }
    if (!res.headersSent) {
      res.writeHead(502, { 'content-type': 'application/json' });
    }

    const message = error instanceof Error ? error.message : 'Proxy request failed';
    res.end(JSON.stringify({ success: false, error: message }));
  }
});

server.listen(port, '0.0.0.0', () => {
  console.log(`HTTP proxy listening on http://0.0.0.0:${port} -> ${target}`);
});

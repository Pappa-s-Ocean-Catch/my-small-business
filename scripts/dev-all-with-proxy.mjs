import { createDevProcessGroup } from './dev-process-group.mjs';

const { runProcess, shutdown } = createDevProcessGroup();

const isWindows = process.platform === 'win32';
const pnpmCommand = isWindows ? 'pnpm.cmd' : 'pnpm';
const apiOnly = process.argv.includes('--api-only');

const pnpmArgs = apiOnly
  ? ['--filter', 'api', 'dev']
  : ['--filter', 'web', '--filter', 'web-portal', '--filter', 'api', '--parallel', 'dev'];

runProcess(pnpmCommand, pnpmArgs, {
  env: process.env,
});

runProcess('node', ['scripts/http-to-https-proxy.mjs'], {
  env: {
    ...process.env,
    NODE_TLS_REJECT_UNAUTHORIZED: process.env.NODE_TLS_REJECT_UNAUTHORIZED || '0',
    HTTP_PROXY_PORT: process.env.HTTP_PROXY_PORT || '3010',
    HTTPS_PROXY_TARGET: process.env.HTTPS_PROXY_TARGET || 'https://localhost:3002',
  },
});

runProcess('node', ['scripts/request-dump-service.mjs'], { env: process.env });

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

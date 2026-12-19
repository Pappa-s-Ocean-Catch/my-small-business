import { spawn } from 'node:child_process';

/** Keep the dev stack together, including when one service fails to start. */
export function createDevProcessGroup({ spawnChild = spawn, processHandle = process, reportError = console.error } = {}) {
  const children = new Set();
  let stopping = false;
  function shutdown(signal = 'SIGTERM', exitCode = 0) {
    if (stopping) return;
    stopping = true;
    processHandle.exitCode = exitCode;
    for (const child of [...children]) child.kill(signal);
  }
  function runProcess(command, args, options = {}) {
    let child;
    try { child = spawnChild(command, args, { stdio: 'inherit', shell: false, ...options }); }
    catch (error) { shutdown('SIGTERM', 1); throw error; }
    children.add(child);
    child.on('error', (error) => { reportError(`[dev] Could not start ${command}: ${error.message}`); shutdown('SIGTERM', 1); });
    child.on('exit', (code, signal) => {
      children.delete(child);
      if (!stopping) shutdown('SIGTERM', code ?? (signal ? 1 : 0));
    });
    return child;
  }
  return { runProcess, shutdown };
}

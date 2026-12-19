import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import { createDevProcessGroup } from './dev-process-group.mjs';

function fixture() {
  const children = [];
  const processHandle = { exitCode: undefined };
  const group = createDevProcessGroup({ processHandle, reportError() {}, spawnChild: () => {
    const child = new EventEmitter();
    child.signals = [];
    child.kill = (signal) => { child.signals.push(signal); child.emit('exit', null, signal); return true; };
    children.push(child);
    return child;
  } });
  group.runProcess('apps', []); group.runProcess('proxy', []); group.runProcess('dump', []);
  return { group, children, processHandle };
}

test('a dump-service failure cleans up apps/proxy and preserves a failing exit code', () => {
  const f = fixture();
  f.children[2].emit('exit', 1, null);
  assert.deepEqual(f.children[0].signals, ['SIGTERM']);
  assert.deepEqual(f.children[1].signals, ['SIGTERM']);
  assert.equal(f.processHandle.exitCode, 1);
  f.group.shutdown('SIGINT');
  assert.deepEqual(f.children[0].signals, ['SIGTERM']);
});
test('spawn errors and explicit shutdown clean up once without signal recursion', () => {
  const f = fixture();
  f.children[2].emit('error', new Error('failed to start'));
  assert.equal(f.processHandle.exitCode, 1);
  assert.deepEqual(f.children.map((child) => child.signals), [['SIGTERM'], ['SIGTERM'], ['SIGTERM']]);
  const clean = fixture();
  clean.group.shutdown('SIGINT');
  assert.equal(clean.processHandle.exitCode, 0);
  assert.deepEqual(clean.children.map((child) => child.signals), [['SIGINT'], ['SIGINT'], ['SIGINT']]);
});

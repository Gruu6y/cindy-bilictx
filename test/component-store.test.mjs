import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';

const require = createRequire(import.meta.url);
const {atomic, read, syncDirectory, syncFile} = require('../src/native/component-store.cjs');

function withPlatform(value, fn) {
  const original = Object.getOwnPropertyDescriptor(process, 'platform');
  Object.defineProperty(process, 'platform', {value, configurable: true});
  try { return fn(); }
  finally { Object.defineProperty(process, 'platform', original); }
}

test('atomic, syncFile and syncDirectory succeed on the current platform', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'candy-store-'));
  t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  const file = path.join(dir, 'state.json');
  atomic(file, {ok: true});
  assert.deepEqual(read(file), {ok: true});
  syncFile(file);
  syncDirectory(dir);
});

test('syncFile uses r+ and syncDirectory is a no-op on win32', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'candy-store-flags-'));
  t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  const file = path.join(dir, 'item.txt');
  fs.writeFileSync(file, 'data');

  const opens = [];
  const synced = [];
  t.mock.method(fs, 'openSync', (target, flags) => {
    opens.push({target, flags});
    return 42;
  });
  t.mock.method(fs, 'fsyncSync', fd => { synced.push(fd); });
  t.mock.method(fs, 'closeSync', () => {});

  withPlatform('win32', () => {
    syncFile(file);
    syncDirectory(dir);
  });
  assert.deepEqual(opens, [{target: file, flags: 'r+'}]);
  assert.deepEqual(synced, [42]);

  opens.length = 0;
  synced.length = 0;
  withPlatform('linux', () => {
    syncFile(file);
    syncDirectory(dir);
  });
  assert.deepEqual(opens, [{target: file, flags: 'r'}, {target: dir, flags: 'r'}]);
  assert.deepEqual(synced, [42, 42]);
});

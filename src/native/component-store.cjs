'use strict';

const fs = require('node:fs');
const path = require('node:path');
const {createHash, randomUUID} = require('node:crypto');

const digest = bytes => createHash('sha256').update(bytes).digest('hex');
function syncDirectory(directory) {
  if (process.platform === 'win32') return;
  const fd = fs.openSync(directory, 'r');
  try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
}
function syncFile(file) {
  // Windows calls FlushFileBuffers, which rejects read-only handles with EPERM.
  const fd = fs.openSync(file, process.platform === 'win32' ? 'r+' : 'r');
  try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
}
function atomic(file, value) {
  const data = JSON.stringify(value);
  const temporary = file + '.' + randomUUID() + '.tmp';
  try {
    const fd = fs.openSync(temporary, 'wx', 0o600);
    try { fs.writeFileSync(fd, JSON.stringify({data, sha256: digest(data)})); fs.fsyncSync(fd); }
    finally { fs.closeSync(fd); }
    fs.renameSync(temporary, file);
    syncDirectory(path.dirname(file));
  } finally { try { fs.unlinkSync(temporary); } catch {} }
}
function read(file) {
  try {
    if (fs.statSync(file).size > 2 * 1024 * 1024) return;
    const value = JSON.parse(fs.readFileSync(file, 'utf8'));
    return digest(value.data) === value.sha256 ? JSON.parse(value.data) : undefined;
  } catch {}
}
module.exports = {atomic, digest, read, syncDirectory, syncFile};

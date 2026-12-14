'use strict';

const fs = require('node:fs');
const path = require('node:path');
const {atomic, digest, read, syncDirectory} = require('./component-store.cjs');

const ownerKeyPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const snapshotName = 'local-state';
const receiptName = 'migration.json';
const pristineName = '.market-pristine';

function directory(file) {
  const stat = fs.lstatSync(file, {throwIfNoEntry:false});
  if (!stat) return false;
  if (!stat.isDirectory()) throw Error('Invalid private directory');
  return true;
}

function accountScope(nodeDirectory, namespace) {
  // Cindy Desktop installs under <userData>/owners/<owner key>/cindy-brain.
  // Use only this worker's own canonical install path. Unknown layouts
  // (including the no-session root) have no cross-install migration.
  const node = fs.realpathSync(nodeDirectory);
  if (path.basename(node) !== 'node') return;
  const installed = path.dirname(node);
  if (path.basename(installed) !== 'billion-candy') return;
  let brain = path.dirname(installed);
  const channel = namespace === 'local' ? 'local' : '_root';
  if (path.basename(brain) === channel && path.basename(path.dirname(brain)) === '_ns') {
    brain = path.dirname(path.dirname(brain));
  } else if (namespace !== null) return;
  const account = path.dirname(brain);
  if (!['cindy-brain','brain'].includes(path.basename(brain)) ||
      !/^[a-f0-9]{20}$/.test(path.basename(account)) ||
      path.basename(path.dirname(account)) !== 'owners') return;
  return digest(account);
}

function copyTree(source, destination) {
  fs.cpSync(source, destination, {
    recursive:true, force:false, errorOnExist:true, preserveTimestamps:true,
    filter(file) {
      const stat = fs.lstatSync(file);
      if (!stat.isDirectory() && !stat.isFile()) throw Error('Invalid snapshot entry');
      return true;
    },
  });
}

function syncTree(directory) {
  for (const entry of fs.readdirSync(directory,{withFileTypes:true})) {
    const file = path.join(directory,entry.name);
    if (entry.isDirectory()) syncTree(file);
    else {
      const fd = fs.openSync(file,'r');
      try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    }
  }
  syncDirectory(directory);
}

class OwnerMigration {
  constructor({base, owner, nodeDirectory, namespace}) {
    this.owner = owner;
    this.ownerRoot = path.join(base,owner);
    this.imported = path.join(this.ownerRoot,'imported');
    this.pristine = path.join(this.ownerRoot,pristineName);
    this.namespace = namespace;
    this.account = (namespace === 'local' || namespace === null) ? accountScope(nodeDirectory,namespace) : undefined;
    this.transfers = path.join(base,'.transfers');
    if (this.account) {
      this.accountTransfers = path.join(this.transfers,this.account);
      this.snapshot = path.join(this.accountTransfers,snapshotName);
    }
  }
  get ready() {
    return this.account && directory(this.transfers) && directory(this.accountTransfers) && directory(this.snapshot);
  }
  receipt(snapshot) {
    const receipt = read(path.join(snapshot,receiptName));
    if (receipt?.schemaVersion !== 1 || receipt.account !== this.account ||
        !ownerKeyPattern.test(receipt.sourceOwner) || receipt.sourceOwner === this.owner) {
      throw Error('Invalid migration receipt');
    }
    return receipt;
  }
  importedReceipt() {
    if ((this.namespace === null || this.namespace === undefined) &&
        directory(this.ownerRoot) && directory(this.imported)) {
      // This data is already assigned to the owner by its private KV key.
      // Do not drop it if Cindy subsequently changes the install layout.
      const receipt = read(path.join(this.imported,receiptName));
      if (receipt?.schemaVersion !== 1 || !ownerKeyPattern.test(receipt.sourceOwner) || receipt.sourceOwner === this.owner) {
        throw Error('Invalid import receipt');
      }
      return receipt;
    }
  }
  ensureRoot() {
    if (directory(this.ownerRoot)) return;
    fs.mkdirSync(this.ownerRoot,{mode:0o700});
    if (this.namespace === null && this.account) atomic(this.pristine,{schemaVersion:1});
  }
  markUsed() {
    if (fs.existsSync(this.pristine)) {
      fs.unlinkSync(this.pristine);
      syncDirectory(this.ownerRoot);
    }
  }
  status() {
    if (!this.account || (this.namespace !== 'local' && this.namespace !== null)) return null;
    if (this.namespace === 'local') return this.ready ? 'exported' : 'export';
    if (this.importedReceipt()) return 'imported';
    if (!directory(this.ownerRoot) || read(this.pristine)?.schemaVersion === 1) {
      return this.ready ? 'import-ready' : 'import-waiting';
    }
    return 'in-use';
  }
  prepare() {
    if (this.namespace !== 'local' || !this.account || !directory(this.ownerRoot)) throw Error('Migration source unavailable');
    if (this.ready) return 'exported';
    for (const folder of [this.transfers,this.accountTransfers]) {
      if (!directory(folder)) fs.mkdirSync(folder,{recursive:true,mode:0o700});
    }
    const stage = fs.mkdtempSync(path.join(this.accountTransfers,'.stage-'));
    try {
      for (const entry of ['home','config','data','state','anchors','companion-usage','activity','components']) {
        const source = path.join(this.ownerRoot,entry);
        if (directory(source)) copyTree(source,path.join(stage,entry));
      }
      atomic(path.join(stage,receiptName),{schemaVersion:1,account:this.account,sourceOwner:this.owner});
      syncTree(stage);
      try {
        fs.renameSync(stage,this.snapshot);
      } catch (error) {
        if (!this.ready) throw error;
      }
      syncDirectory(this.accountTransfers);
      return 'exported';
    } finally {
      fs.rmSync(stage,{recursive:true,force:true});
    }
  }
  async import(start) {
    if (this.namespace !== null || !this.account) throw Error('Migration destination unavailable');
    if (this.importedReceipt()) return 'imported';
    if (this.status() !== 'import-ready') throw Error('Migration snapshot unavailable');
    this.receipt(this.snapshot);
    this.ensureRoot();
    const stage = fs.mkdtempSync(path.join(this.ownerRoot,'.import-'));
    try {
      // Verify and start the exact exported selection before publishing.
      const candidate = path.join(stage,'state');
      copyTree(this.snapshot,candidate);
      await start(candidate);
      if (read(this.pristine)?.schemaVersion !== 1) throw Error('Marketplace state is in use');
      try {
        fs.renameSync(this.snapshot,this.imported);
      } catch (error) {
        if (!this.importedReceipt()) throw error;
      }
      syncDirectory(this.ownerRoot);
      syncDirectory(this.accountTransfers);
      return 'imported';
    } finally {
      fs.rmSync(stage,{recursive:true,force:true});
    }
  }
}

module.exports = {OwnerMigration,ownerKeyPattern};

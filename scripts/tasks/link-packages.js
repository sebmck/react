/* eslint-disable no-for-of-loops/no-for-of-loops */

'use strict';

// Tests and builds expect every package of this repository in node_modules. yarn and
// npm link them there. pnpm and aube only link what a package lists as a dependency,
// so this adds the rest. It runs after each install.

const fs = require('fs');
const path = require('path');
const {readYarnLock} = require('./sync-lockfiles');

const ROOT = path.resolve(__dirname, '../..');
const PACKAGES = path.join(ROOT, 'packages');

// Our source uses these without listing them in a package.json. That works with the
// version yarn puts in node_modules, but pnpm and aube may choose another one.
const UNLISTED = [
  '@jridgewell/sourcemap-codec@^1.4.15',
  'acorn-jsx@^5.3.2',
  'escape-string-regexp@^4.0.0',
  'fs-extra@^8.1.0',
  'lru-cache@^5.1.1',
  'node-fetch@^2.6.7',
];

const folders = new Map();
for (const folder of fs.readdirSync(PACKAGES)) {
  const manifestPath = path.join(PACKAGES, folder, 'package.json');
  if (fs.existsSync(manifestPath)) {
    const {name} = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    folders.set(name, path.join(PACKAGES, folder));
  }
}

function leadsTo(link, folder) {
  return (
    fs.existsSync(link) && fs.realpathSync(link) === fs.realpathSync(folder)
  );
}

function linkAtRoot(name, folder) {
  const link = path.join(ROOT, 'node_modules', name);
  if (!leadsTo(link, folder)) {
    fs.rmSync(link, {recursive: true, force: true});
    fs.mkdirSync(path.dirname(link), {recursive: true});
    fs.symlinkSync(path.relative(path.dirname(link), folder), link, 'junction');
  }
}

const versions = readYarnLock(ROOT);
for (const store of ['.aube', '.pnpm']) {
  const storeFolder = path.join(ROOT, 'node_modules', store);
  if (!fs.existsSync(storeFolder)) {
    continue;
  }
  for (const specifier of UNLISTED) {
    const name = specifier.slice(0, specifier.lastIndexOf('@'));
    const id = `${name.replace('/', '+')}@${versions.get(specifier)}`;
    // What follows after _ or ( are the peer dependencies.
    const entry = fs
      .readdirSync(storeFolder)
      .find(e => e === id || e.startsWith(`${id}_`) || e.startsWith(`${id}(`));
    if (entry === undefined) {
      throw new Error(`${specifier} isn't installed. Update UNLISTED here.`);
    }
    linkAtRoot(name, path.join(storeFolder, entry, 'node_modules', name));
  }
}

for (const [name, folder] of folders) {
  // Another version of it may be there, because a dependency uses that one.
  linkAtRoot(name, folder);

  // aube 2.13.0 makes links between these packages that lead nowhere. The ones above
  // are enough, because Node.js also looks there.
  for (const user of folders.values()) {
    const nested = path.join(user, 'node_modules', name);
    const isLink = fs
      .lstatSync(nested, {throwIfNoEntry: false})
      ?.isSymbolicLink();
    if (isLink && !fs.existsSync(nested)) {
      fs.unlinkSync(nested);
    }
  }
}

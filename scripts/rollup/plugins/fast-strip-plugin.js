/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */
'use strict';

const {execFileSync, spawn} = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const FAST_STRIP_SRC = path.resolve(__dirname, '../fast-strip/main.rs');
const CODES_JSON = path.resolve(__dirname, '../../error-codes/codes.json');

let cachedBinPath;
const strippedCaches = new Map();
const pendingWarmUps = new Map();

// Compiles scripts/rollup/fast-strip/main.rs once (atomically) into a content-hashed
// binary in os.tmpdir() so temp checkouts (e.g. buildInCopy) reuse the compiled binary
// without writing build artifacts into the repo. Returns null if rustc is unavailable
// or DISABLE_FAST_STRIP=1 is set.
function ensureBinary() {
  if (process.env.DISABLE_FAST_STRIP === '1') {
    return null;
  }
  if (cachedBinPath !== undefined) {
    return cachedBinPath;
  }
  if (!fs.existsSync(FAST_STRIP_SRC)) {
    cachedBinPath = null;
    return null;
  }
  const srcHash = crypto
    .createHash('sha256')
    .update(fs.readFileSync(FAST_STRIP_SRC))
    .digest('hex')
    .slice(0, 16);
  const ext = process.platform === 'win32' ? '.exe' : '';
  const binPath = path.join(os.tmpdir(), `react-fast-strip-${srcHash}${ext}`);
  if (!fs.existsSync(binPath)) {
    const tmpBin = `${binPath}.tmp.${process.pid}`;
    try {
      execFileSync('rustc', ['-O', '-o', tmpBin, FAST_STRIP_SRC], {
        stdio: 'pipe',
      });
      fs.renameSync(tmpBin, binPath);
    } catch {
      try {
        fs.unlinkSync(tmpBin);
      } catch {}
      cachedBinPath = null;
      return null;
    }
  }
  cachedBinPath = binPath;
  return cachedBinPath;
}

// Picks which top-level package directories to pre-strip in Rust.
// Always includes shared internal packages; includes any package referenced by
// `packageNames` (or all non-devtools packages when `packageNames` is omitted).
// Any file outside the pre-stripped dirs still works via the on-demand fallback.
const CORE_SHARED_DIRS = [
  'shared',
  'react-reconciler',
  'react-dom-bindings',
  'react-client',
];

function selectPackageDirs(packagesDir, packageNames) {
  const entries = fs.readdirSync(packagesDir, {withFileTypes: true});
  const dirs = [];
  if (packageNames && packageNames.size > 0) {
    const wanted = new Set(CORE_SHARED_DIRS);
    packageNames.forEach(pkg => {
      wanted.add(pkg);
      if (pkg.includes('server') || pkg === 'react-markup') {
        wanted.add('react-server');
      }
    });
    for (let i = 0; i < entries.length; i++) {
      const e = entries[i];
      if (e.isDirectory() && wanted.has(e.name)) {
        dirs.push(path.join(packagesDir, e.name));
      }
    }
  } else {
    for (let i = 0; i < entries.length; i++) {
      const e = entries[i];
      if (e.isDirectory() && !e.name.startsWith('react-devtools')) {
        dirs.push(path.join(packagesDir, e.name));
      }
    }
  }
  return dirs;
}

function getCacheKey(options) {
  return `${process.cwd()}|${options.stripUseStrict ? 1 : 0}|${options.includeErrorCodes ? 1 : 0}`;
}

function getStripInvocation(options) {
  const bin = ensureBinary();
  if (bin === null) {
    return null;
  }
  const packagesDir = path.resolve(process.cwd(), 'packages');
  if (!fs.existsSync(packagesDir)) {
    return null;
  }
  const walkDirs = selectPackageDirs(packagesDir, options.packageNames);
  if (walkDirs.length === 0) {
    return null;
  }
  const args = ['--stdout-bundle'];
  if (options.stripUseStrict) {
    args.push('--strip-use-strict');
  }
  if (options.includeErrorCodes) {
    const localCodes = path.resolve(
      process.cwd(),
      'scripts/error-codes/codes.json'
    );
    args.push('--codes', fs.existsSync(localCodes) ? localCodes : CODES_JSON);
  }
  for (let i = 0; i < walkDirs.length; i++) {
    args.push('--walk', walkDirs[i]);
  }
  return {bin, args, packagesDir};
}

// Indexes binary stdout frames into lightweight buffer-slice descriptors; UTF-8 strings
// are decoded lazily on first transform() hit so unused files cost zero allocations.
function indexStdoutBuffer(buf, packagesDir) {
  const map = new Map();
  let offset = 0;
  const realRoot = fs.realpathSync(packagesDir);
  const needsRealAlias = realRoot !== packagesDir;
  while (offset < buf.length) {
    const pathLen = buf.readUInt32LE(offset);
    offset += 4;
    const filePath = buf.toString('utf8', offset, offset + pathLen);
    offset += pathLen;

    const plainLen = buf.readUInt32LE(offset);
    offset += 4;
    const plainOff = offset;
    offset += plainLen;

    const errLen = buf.readUInt32LE(offset);
    offset += 4;
    const errOff = offset;
    offset += errLen;

    const entry = {
      buf,
      plainOff,
      plainLen,
      errOff,
      errLen,
      plain: undefined,
      prodErr: undefined,
    };
    map.set(filePath, entry);
    if (needsRealAlias && filePath.startsWith(packagesDir)) {
      map.set(realRoot + filePath.slice(packagesDir.length), entry);
    }
  }
  return map;
}

function readEntry(entry, minifyErrorCodes) {
  if (minifyErrorCodes && entry.errLen > 0) {
    if (entry.prodErr === undefined) {
      entry.prodErr = entry.buf.toString(
        'utf8',
        entry.errOff,
        entry.errOff + entry.errLen
      );
    }
    return entry.prodErr;
  }
  if (entry.plain === undefined) {
    entry.plain = entry.buf.toString(
      'utf8',
      entry.plainOff,
      entry.plainOff + entry.plainLen
    );
  }
  return entry.plain;
}

// Starts Rust directory walk + stripping asynchronously so it overlaps with
// asyncRimRaf('build') + import('rolldown').
function warmUp(options) {
  const cacheKey = getCacheKey(options);
  if (strippedCaches.has(cacheKey)) {
    return Promise.resolve(strippedCaches.get(cacheKey));
  }
  if (pendingWarmUps.has(cacheKey)) {
    return pendingWarmUps.get(cacheKey);
  }
  const inv = getStripInvocation(options);
  if (inv === null) {
    return Promise.resolve(null);
  }
  const promise = new Promise((resolve, reject) => {
    const child = spawn(inv.bin, inv.args, {stdio: ['ignore', 'pipe', 'pipe']});
    const chunks = [];
    const errChunks = [];
    child.stdout.on('data', c => chunks.push(c));
    child.stderr.on('data', c => errChunks.push(c));
    child.on('error', reject);
    child.on('close', code => {
      if (code !== 0) {
        reject(
          new Error(
            `fast-strip exited with code ${code}: ${Buffer.concat(errChunks).toString('utf8')}`
          )
        );
        return;
      }
      const map = indexStdoutBuffer(Buffer.concat(chunks), inv.packagesDir);
      strippedCaches.set(cacheKey, map);
      pendingWarmUps.delete(cacheKey);
      resolve(map);
    });
  });
  pendingWarmUps.set(cacheKey, promise);
  return promise;
}

function getStrippedMapSync(options) {
  const cacheKey = getCacheKey(options);
  let map = strippedCaches.get(cacheKey);
  if (map !== undefined) {
    return map;
  }
  const inv = getStripInvocation(options);
  if (inv === null) {
    return null;
  }
  const buf = execFileSync(inv.bin, inv.args, {
    maxBuffer: 256 * 1024 * 1024,
  });
  map = indexStdoutBuffer(buf, inv.packagesDir);
  strippedCaches.set(cacheKey, map);
  return map;
}

function isAvailable() {
  return ensureBinary() !== null;
}

// Drop-in replacement for rollup-plugin-flow-remove-types in the real build.
function createFastFlowPlugin() {
  const opts = {stripUseStrict: false, includeErrorCodes: false};
  const cacheKey = getCacheKey(opts);
  let map = strippedCaches.get(cacheKey);
  let fallbackFlowRemoveTypes = null;
  return {
    name: 'rollup-plugin-fast-strip-flow',
    transform(code, id) {
      if (map === undefined) {
        map = getStrippedMapSync(opts);
      }
      const entry = map && map.get(id);
      if (entry !== undefined) {
        return {code: readEntry(entry, false), map: null};
      }
      fallbackFlowRemoveTypes ??= require('flow-remove-types');
      return {code: fallbackFlowRemoveTypes(code).toString(), map: null};
    },
  };
}

// Synchronous O(1) load plugin for FAST_BUILD=1:
// Serves pre-stripped files directly from load() (skipping Rolldown's duplicate disk
// read and raw-source N-API marshaling into V8), with a Rust-filtered @flow fallback
// in transform() so pre-stripped files never cross the N-API transform boundary.
function createFastTransformPlugin({minifyErrorCodes}) {
  const opts = {stripUseStrict: true, includeErrorCodes: true};
  const cacheKey = getCacheKey(opts);
  let map = strippedCaches.get(cacheKey);
  let fallbackFlowRemoveTypes = null;
  return {
    name: 'rollup-plugin-fast-strip',
    load(id) {
      if (map === undefined) {
        map = getStrippedMapSync(opts);
      }
      const entry = map && map.get(id);
      if (entry !== undefined) {
        return readEntry(entry, minifyErrorCodes);
      }
      return null;
    },
    transform: {
      filter: {code: /@flow/},
      handler(code) {
        fallbackFlowRemoveTypes ??= require('flow-remove-types');
        return {
          code: fallbackFlowRemoveTypes(code)
            .toString()
            .replace(/['"]use strict["']/g, ''),
          map: null,
        };
      },
    },
  };
}

module.exports = {
  isAvailable,
  warmUp,
  createFastFlowPlugin,
  createFastTransformPlugin,
};

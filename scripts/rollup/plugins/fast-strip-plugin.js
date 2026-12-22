/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */
'use strict';

const {execFileSync} = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const FAST_STRIP_SRC = path.resolve(__dirname, '../fast-strip/main.rs');
const CODES_JSON = path.resolve(__dirname, '../../error-codes/codes.json');

let cachedBinPath;
const strippedCaches = new Map();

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

function walkPackageJsFiles(rootDir, out) {
  const entries = fs.readdirSync(rootDir, {withFileTypes: true});
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    const name = entry.name;
    if (
      name === '__tests__' ||
      name === 'npm' ||
      name === 'node_modules' ||
      name === '.git'
    ) {
      continue;
    }
    const full = path.join(rootDir, name);
    if (entry.isDirectory()) {
      walkPackageJsFiles(full, out);
    } else if (name.endsWith('.js')) {
      out.push(full);
    }
  }
}

// Strips all packages/**/*.js files once per process in parallel via Rust, returning
// an in-memory Map<absPath, {plain, prodErr}> with zero temp files on disk.
function getStrippedMap(options) {
  const {stripUseStrict, includeErrorCodes} = options;
  const cacheKey = `${process.cwd()}|${stripUseStrict ? 1 : 0}|${includeErrorCodes ? 1 : 0}`;
  let map = strippedCaches.get(cacheKey);
  if (map !== undefined) {
    return map;
  }
  const bin = ensureBinary();
  if (bin === null) {
    return null;
  }

  const packagesDir = path.resolve(process.cwd(), 'packages');
  if (!fs.existsSync(packagesDir)) {
    return null;
  }
  const files = [];
  walkPackageJsFiles(packagesDir, files);
  if (files.length === 0) {
    return null;
  }

  const args = ['--stdout-bundle'];
  if (stripUseStrict) {
    args.push('--strip-use-strict');
  }
  if (includeErrorCodes) {
    const localCodes = path.resolve(
      process.cwd(),
      'scripts/error-codes/codes.json'
    );
    args.push('--codes', fs.existsSync(localCodes) ? localCodes : CODES_JSON);
  }

  const buf = execFileSync(bin, args, {
    input: files.join('\n'),
    maxBuffer: 256 * 1024 * 1024,
  });

  map = new Map();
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
    const plain = buf.toString('utf8', offset, offset + plainLen);
    offset += plainLen;

    const errLen = buf.readUInt32LE(offset);
    offset += 4;
    const prodErr =
      errLen > 0 ? buf.toString('utf8', offset, offset + errLen) : plain;
    offset += errLen;

    const entry = {plain, prodErr};
    map.set(filePath, entry);
    if (needsRealAlias && filePath.startsWith(packagesDir)) {
      map.set(realRoot + filePath.slice(packagesDir.length), entry);
    }
  }

  strippedCaches.set(cacheKey, map);
  return map;
}

function isAvailable() {
  return ensureBinary() !== null;
}

// Drop-in replacement for rollup-plugin-flow-remove-types in the real build.
function createFastFlowPlugin() {
  const map = getStrippedMap({stripUseStrict: false, includeErrorCodes: false});
  let fallbackFlowRemoveTypes = null;
  return {
    name: 'rollup-plugin-fast-strip-flow',
    transform(code, id) {
      const entry = map && map.get(id);
      if (entry !== undefined) {
        return {code: entry.plain, map: null};
      }
      fallbackFlowRemoveTypes ??= require('flow-remove-types');
      return {code: fallbackFlowRemoveTypes(code).toString(), map: null};
    },
  };
}

// Fast transform plugin for FAST_BUILD=1: strips Flow, removes 'use strict', and
// optionally minifies production error codes in one pre-computed Rust pass.
function createFastTransformPlugin({minifyErrorCodes}) {
  const map = getStrippedMap({
    stripUseStrict: true,
    includeErrorCodes: true,
  });
  let fallbackFlowRemoveTypes = null;
  return {
    name: 'rollup-plugin-fast-strip',
    transform(code, id) {
      const entry = map && map.get(id);
      if (entry !== undefined) {
        return {
          code: minifyErrorCodes ? entry.prodErr : entry.plain,
          map: null,
        };
      }
      if (code.includes('@flow')) {
        fallbackFlowRemoveTypes ??= require('flow-remove-types');
        return {
          code: fallbackFlowRemoveTypes(code)
            .toString()
            .replace(/['"]use strict["']/g, ''),
          map: null,
        };
      }
      return null;
    },
  };
}

module.exports = {
  isAvailable,
  createFastFlowPlugin,
  createFastTransformPlugin,
};

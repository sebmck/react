/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */
'use strict';

const path = require('path');

function resolveRelatively(importee, importer) {
  return require.resolve(importee, {
    paths: [path.dirname(importer)],
  });
}

function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

let resolveCache = new Map();
function useForks(forks, withFilter = false) {
  let resolvedForks = new Map();
  let forkBasenames = new Set();
  let hasIndexFork = false;
  Object.keys(forks).forEach(srcModule => {
    // Fork paths are relative to the project root. They must include the full
    // path, including the extension. We intentionally don't use Node's module
    // resolution algorithm because 1) require.resolve doesn't work with ESM
    // modules, and 2) the behavior is easier to predict.
    const targetModule = forks[srcModule];
    const absSrc = path.resolve(process.cwd(), srcModule);
    resolvedForks.set(
      absSrc,
      // targetModule could be a string (a file path),
      // or an error (which we'd throw if it gets used).
      // Don't try to "resolve" errors, but cache
      // resolved file paths.
      typeof targetModule === 'string'
        ? path.resolve(process.cwd(), targetModule)
        : targetModule
    );
    const base = path.basename(absSrc, '.js');
    if (base === 'index') {
      hasIndexFork = true;
      forkBasenames.add(path.basename(path.dirname(absSrc)));
    }
    forkBasenames.add(base);
  });

  const handler = (importee, importer) => {
    if (!importer || !importee) {
      return null;
    }
    if (importee.startsWith('\u0000')) {
      // Internal Rollup reference, ignore.
      // Passing that to Node file functions can fatal.
      return null;
    }
    if (!hasIndexFork) {
      const slash = importee.lastIndexOf('/');
      let name = slash === -1 ? importee : importee.slice(slash + 1);
      if (name.endsWith('.js')) {
        name = name.slice(0, -3);
      }
      if (!forkBasenames.has(name)) {
        return null;
      }
    }
    let resolvedImportee = null;
    let cacheKey = `${importer}:::${importee}`;
    if (resolveCache.has(cacheKey)) {
      // Avoid hitting file system if possible.
      resolvedImportee = resolveCache.get(cacheKey);
    } else {
      try {
        resolvedImportee = resolveRelatively(importee, importer);
      } catch (err) {
        // Not our fault, let Rollup fail later.
      }
      if (resolvedImportee) {
        resolveCache.set(cacheKey, resolvedImportee);
      }
    }
    if (resolvedImportee && resolvedForks.has(resolvedImportee)) {
      // We found a fork!
      const fork = resolvedForks.get(resolvedImportee);
      if (fork instanceof Error) {
        throw fork;
      }
      return fork;
    }
    return null;
  };

  let resolveId = handler;
  if (withFilter && !hasIndexFork && forkBasenames.size > 0) {
    const pattern = Array.from(forkBasenames).map(escapeRegExp).join('|');
    resolveId = {
      filter: {id: new RegExp(`(?:^|/)(?:${pattern})(?:\\.js)?$`)},
      handler,
    };
  }

  return {
    name: 'scripts/rollup/plugins/use-forks-plugin',
    resolveId,
  };
}

module.exports = useForks;

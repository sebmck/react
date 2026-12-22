/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */
'use strict';

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const FOLDER = path.join(os.tmpdir(), 'react-transformed-files');

// Everything that decides what the transforms of build.js return, besides the file.
const INPUTS = [
  './cached-transforms-plugin.js',
  '../build.js',
  '../bundles.js',
  '../../babel/transform-object-assign.js',
  '../../error-codes/codes.json',
  '../../error-codes/invertObject.js',
  '../../error-codes/transform-error-messages.js',
  '../../shared/evalToString.js',
];

// Files that Babel compiled can import its helpers. Only its own plugin has this module.
const BABEL_HELPERS = '\0rollupPluginBabelHelpers.js';

const hash = parts => {
  const result = crypto.createHash('sha256');
  parts.forEach(part => result.update(part).update('\0'));
  return result.digest('hex');
};

const COMPILERS =
  /^(@babel\/(core|helper|parser|plugin|preset-(flow|react))|babel-plugin|flow-remove-types|hermes-parser|@rollup\/plugin-(babel|replace)|rollup-plugin-strip-banner)/;

// The installed versions of everything that compiles, and of what those use. A lockfile
// doesn't say that: it can be newer or older than node_modules.
function getCompilerVersions() {
  const {devDependencies} = require('../../../package.json');
  const versions = new Map();
  const visit = (name, folder, isOptional) => {
    while (!fs.existsSync(path.join(folder, 'node_modules', name))) {
      if (folder === path.dirname(folder)) {
        if (isOptional) {
          return;
        }
        throw new Error(`${name} isn't installed.`);
      }
      folder = path.dirname(folder);
    }
    const found = fs.realpathSync(path.join(folder, 'node_modules', name));
    if (!versions.has(found)) {
      const file = path.join(found, 'package.json');
      const {version, dependencies, peerDependencies} = JSON.parse(
        fs.readFileSync(file, 'utf8')
      );
      versions.set(found, `${name}@${version}`);
      Object.keys(dependencies || {}).forEach(key => visit(key, found, false));
      Object.keys(peerDependencies || {}).forEach(key =>
        visit(key, found, true)
      );
    }
  };
  Object.keys(devDependencies)
    .filter(name => COMPILERS.test(name))
    .forEach(name => visit(name, __dirname, false));
  return [...versions.values()].sort();
}

let inputs = null;
const files = new Map();

/**
 * Runs the transforms of other plugins, and remembers the result for each file, also
 * for later builds and other checkouts. `getPlugins` is only called if there's a file
 * that it doesn't know yet, because loading Babel takes longer than such a build.
 */
module.exports = function cachedTransforms(options, getPlugins) {
  inputs ??= hash([
    ...INPUTS.map(file => fs.readFileSync(path.join(__dirname, file))),
    ...getCompilerVersions(),
  ]);
  const optionsHash = hash([inputs, JSON.stringify(options)]);
  fs.mkdirSync(FOLDER, {recursive: true});
  let plugins = null;
  const loadPlugins = context => {
    if (plugins === null) {
      plugins = getPlugins();
      // The bundler would call this, but it doesn't know them.
      plugins.forEach(plugin => plugin.options?.call(context, {}));
    }
    return plugins;
  };
  return {
    name: 'scripts/rollup/plugins/cached-transforms-plugin',
    resolveId(id) {
      return id === BABEL_HELPERS ? id : null;
    },
    load(id) {
      return id === BABEL_HELPERS
        ? loadPlugins(this)
            .find(plugin => plugin.name === 'babel')
            .load.call(this, id)
        : null;
    },
    async transform(source, id) {
      const name = path.relative(process.cwd(), id);
      const file = path.join(FOLDER, hash([optionsHash, name, source]));
      let code = files.get(file);
      if (code === undefined && fs.existsSync(file)) {
        code = fs.readFileSync(file, 'utf8');
      }
      if (code === undefined) {
        const transforms = loadPlugins(this);
        code = source;
        for (let i = 0; i < transforms.length; i++) {
          const result = await transforms[i].transform.call(this, code, id);
          if (result != null) {
            code = typeof result === 'string' ? result : result.code;
          }
        }
        // Another build can write the same file, also one in another container.
        const temporary = `${file}.${crypto.randomUUID()}`;
        fs.writeFileSync(temporary, code);
        fs.renameSync(temporary, file);
      }
      files.set(file, code);
      return {code, map: null};
    },
  };
};

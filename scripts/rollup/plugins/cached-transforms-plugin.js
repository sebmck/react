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
  '../../../yarn.lock',
];

const hash = parts => {
  const result = crypto.createHash('sha256');
  parts.forEach(part => result.update(part).update('\0'));
  return result.digest('hex');
};

let inputs = null;
const files = new Map();

/**
 * Runs the transforms of other plugins, and remembers the result for each file, also
 * for later builds and other checkouts. `getPlugins` is only called if there's a file
 * that it doesn't know yet, because loading Babel takes longer than such a build.
 */
module.exports = function cachedTransforms(options, getPlugins) {
  inputs ??= hash(
    INPUTS.map(file => fs.readFileSync(path.join(__dirname, file)))
  );
  const optionsHash = hash([inputs, JSON.stringify(options)]);
  fs.mkdirSync(FOLDER, {recursive: true});
  let plugins = null;
  return {
    name: 'scripts/rollup/plugins/cached-transforms-plugin',
    async transform(source, id) {
      const name = path.relative(process.cwd(), id);
      const file = path.join(FOLDER, hash([optionsHash, name, source]));
      let code = files.get(file);
      if (code === undefined && fs.existsSync(file)) {
        code = fs.readFileSync(file, 'utf8');
      }
      if (code === undefined) {
        if (plugins === null) {
          plugins = getPlugins();
          // The bundler would call this, but it doesn't know them.
          plugins.forEach(plugin => plugin.options?.call(this, {}));
        }
        code = source;
        for (let i = 0; i < plugins.length; i++) {
          const result = await plugins[i].transform.call(this, code, id);
          if (result != null) {
            code = typeof result === 'string' ? result : result.code;
          }
        }
        // Another build can write the same file.
        const temporary = `${file}.${process.pid}`;
        fs.writeFileSync(temporary, code);
        fs.renameSync(temporary, file);
      }
      files.set(file, code);
      return {code, map: null};
    },
  };
};

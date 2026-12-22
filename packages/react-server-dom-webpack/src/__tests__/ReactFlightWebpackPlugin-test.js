/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @emails react-core
 * @jest-environment node
 */

'use strict';

import fs from 'fs';
import os from 'os';
import path from 'path';

describe('ReactFlightWebpackPlugin', () => {
  let directory;

  beforeEach(() => {
    jest.resetModules();
    directory = fs.realpathSync(
      fs.mkdtempSync(path.join(os.tmpdir(), 'flight-webpack-plugin-')),
    );
  });

  afterEach(() => {
    fs.rmSync(directory, {recursive: true});
  });

  it('finds the JavaScript of a chunk that has other files before it', async () => {
    const webpack = require('webpack');
    const plugin = require('react-server-dom-webpack/plugin');
    // The build exports it directly.
    const FlightPlugin = plugin.default || plugin;
    const clientRuntime = require.resolve(
      'react-server-dom-webpack/client.browser',
    );
    const clientFile = path.join(directory, 'Client.js');
    fs.writeFileSync(clientFile, "'use client'; export default 1;");

    // Adds a file to every chunk before its JavaScript, like plugins that
    // extract CSS do.
    const cssPlugin = {
      apply(compiler) {
        compiler.hooks.compilation.tap('css', compilation => {
          compilation.hooks.renderManifest.tap(
            {name: 'css', stage: -100},
            (manifest, {chunk}) => {
              ['.css', '.hot-update.js'].forEach(extension => {
                manifest.push({
                  render: () => new webpack.sources.RawSource(''),
                  filename: chunk.name + extension,
                  identifier: extension + chunk.id,
                  hash: 'hash',
                });
              });
              return manifest;
            },
          );
        });
      },
    };
    const compiler = webpack({
      mode: 'development',
      context: directory,
      entry: clientRuntime,
      output: {path: path.join(directory, 'dist'), publicPath: '/'},
      // The plugin only needs to find this module. Its content doesn't matter.
      module: {
        rules: [
          {
            resource: clientRuntime,
            use: [path.join(directory, 'empty-loader.js')],
          },
        ],
      },
      plugins: [
        cssPlugin,
        new FlightPlugin({isServer: false, clientReferences: clientFile}),
      ],
    });
    fs.writeFileSync(
      path.join(directory, 'empty-loader.js'),
      "module.exports = () => '';",
    );
    const stats = await new Promise((resolve, reject) => {
      compiler.run((error, result) =>
        error ? reject(error) : resolve(result),
      );
    });
    await new Promise(resolve => compiler.close(resolve));
    expect(stats.toJson({all: false, errors: true}).errors).toEqual([]);

    const manifest = JSON.parse(
      fs.readFileSync(
        path.join(directory, 'dist', 'react-client-manifest.json'),
        'utf8',
      ),
    );
    expect(Object.values(manifest).map(({chunks}) => chunks)).toEqual([
      ['client0', 'client0.js'],
    ]);
  });
});

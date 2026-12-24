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

let acorn;
let loader;

describe('ReactFlightWebpackNodeLoader', () => {
  beforeEach(() => {
    jest.resetModules();
    acorn = require('acorn-loose');
    loader = require('../ReactFlightWebpackNodeLoader');
  });

  async function transform(files) {
    const url = 'file:///main.js';
    const load = async file => {
      const source = files[file.slice('file:///'.length)];
      return {format: 'module', source};
    };
    // The loader needs this to find what other files export.
    await loader.resolve(
      url,
      {conditions: ['react-server'], parentURL: url},
      async specifier => ({url: new URL(specifier, url).href}),
    );
    return (await loader.load(url, {format: 'module', conditions: []}, load))
      .source;
  }

  async function getClientExports(files) {
    const source = await transform(files);
    const names = [];
    acorn
      .parse(source, {ecmaVersion: '2024', sourceType: 'module'})
      .body.forEach(node => {
        if (node.type === 'ExportDefaultDeclaration') {
          names.push('default');
        } else if (node.type === 'ExportNamedDeclaration') {
          node.specifiers.forEach(({exported}) =>
            names.push(exported.name ?? exported.value),
          );
        }
      });
    return names;
  }

  it('leaves out the default export of a file that a client file exports everything of', async () => {
    expect(
      await getClientExports({
        'main.js': `'use client';
          export * from './button.js';
          export default function Main() {}`,
        'button.js': `export default function Button() {}
          export function Icon() {}`,
      }),
    ).toEqual(['Icon', 'default']);
  });

  it('exports each name of a client file once', async () => {
    expect(
      await getClientExports({
        'main.js': `'use client';
          export * from './button.js';
          export function Icon() {}`,
        'button.js': `export function Icon() {}
          export * from './main.js';`,
      }),
    ).toEqual(['Icon']);
  });

  it('supports any text as the name of an export', async () => {
    const code = `function a() {}
      export {a as 'b-c', a as delete};`;
    expect(
      await getClientExports({'main.js': `'use client'; ${code}`}),
    ).toEqual(['b-c', 'delete']);
    expect(
      await getClientExports({
        'main.js': `'use client';
          export * as default from './a.js';
          export * as new from './a.js';`,
      }),
    ).toEqual(['default', 'new']);
    expect(await transform({'main.js': `'use server'; ${code}`})).toContain(
      'registerServerReference(a,"file:///main.js","b-c")',
    );
  });

  it('does not register a function of a server file for an export of another file', async () => {
    const source = await transform({
      'main.js': `'use server';
        function save() {}
        export {save as other} from './other.js';
        export {save};`,
    });
    expect(source).toContain(
      'registerServerReference(save,"file:///main.js","save")',
    );
    expect(source).not.toContain('"other")');
  });
});

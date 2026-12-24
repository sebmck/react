/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */
'use strict';

jest.mock('../startFunctions.json', () => ({start: ['mount']}));

const {declareVariablesOnce} = require('../plugins/compression-plugins');
const {
  compileStartFunctionsEarly,
} = require('../plugins/start-functions-plugin');

function rewrite(code, isDOMClient = true) {
  return declareVariablesOnce(isDOMClient).renderChunk(code).code;
}

describe('production ES module compression', () => {
  it('keeps literals local in startup functions, including nested callbacks', () => {
    const code = rewrite(`
      function mount() {
        var root = null;
        return function read() { return root === null ? void 0 : root; };
      }
      function later() { return [null, void 0]; }
    `);
    expect(code).toContain('var root = null;');
    expect(code).toContain('root === null ? void 0 : root');
    expect(code).toMatch(/return \[nil\s*, undef\s*\]/);
  });

  it('still checks for conflicting names in startup functions', () => {
    const code =
      'function mount() { return nil; } function later() { return null; }';
    expect(rewrite(code)).toBe(code);
  });

  it('initializes startup functions before use and leaves other declarations intact', () => {
    const {code} = compileStartFunctionsEarly().renderChunk(`
      const result = mount(4);
      function mount(n) { return later(n); }
      function later(n) { return n + 1; }
    `);
    expect(code).toContain('var mount = (function ');
    expect(code).toContain('function later(n)');
    // eslint-disable-next-line no-new-func
    expect(new Function(code + '\nreturn result;')()).toBe(5);
  });

  it('shares null and void 0 without changing keys, strings or numbers', () => {
    const code = rewrite(`
      const obj = {null: 'null', [null]: 1, value: null};
      function read(x = null) {
        var y = void 0, calls = 0;
        switch (x) {
          case null:
            return [obj.null, obj.value, y, void ++calls, calls, 1e400, 'null'];
          default:
            return x === void 0;
        }
      }
    `);
    expect(code).toMatch(/case nil\s*:/);
    expect(code).toContain('x === undef');
    // eslint-disable-next-line no-new-func
    const read = new Function(code + '\nreturn read;')();
    expect(read()).toEqual([
      1,
      null,
      undefined,
      undefined,
      1,
      Infinity,
      'null',
    ]);
    expect(read(0)).toBe(false);
  });

  it('preserves delete operands and separates adjacent tokens', () => {
    const code = rewrite(`
      function read(obj) {
        return [delete null, delete void 0, void(0)in obj, null];
      }
    `);
    // eslint-disable-next-line no-new-func
    const read = new Function('"use strict";' + code + '\nreturn read;')();
    expect(read({undefined: 1})).toEqual([true, true, true, null]);
  });

  it('does not shadow existing references or introduce shadowed names', () => {
    const code = `
      function read(nil) {
        return [nil, null, undef, void 0];
      }
    `;
    expect(rewrite(code)).toBe(code);
  });

  it('leaves other entries and code without these literals alone', () => {
    const code = 'function read(x) { return x === null ? void 0 : x; }';
    expect(rewrite(code, false)).toBe(code);
    const other = 'function run(f) { return void f(); }';
    expect(rewrite(other)).toBe(other);
  });
});

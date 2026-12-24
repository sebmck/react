/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */
'use strict';

jest.mock('../startFunctions.json', () => ({start: ['mount']}));

const {compressVariables} = require('../plugins/compression-plugins');
const {
  compileStartFunctionsEarly,
} = require('../plugins/start-functions-plugin');

describe('production ES module compression', () => {
  it('leaves helpers independent in the split DOM client', () => {
    expect(compressVariables(true, true)).toBe(null);
  });

  it('shares DOM client literals without hoisting local initializers', () => {
    const {code} = compressVariables(true).renderChunk(`
      const result = mount();
      function mount() {
        var x = null;
        var calls = 0;
        const obj = {null: 'null', [null]: x};
        return [obj.null, () => x === null, void 0, void ++calls, calls, 'null'];
      }
    `);
    expect(code).toContain('var x = nil');
    expect(code).toContain('x === nil');
    expect(code).toContain('undef');
    const output = compileStartFunctionsEarly().renderChunk(code);
    // eslint-disable-next-line no-new-func
    const result = new Function(output.code + '\nreturn result;')();
    expect(result[1]()).toBe(true);
    expect(result).toEqual([
      null,
      expect.any(Function),
      undefined,
      undefined,
      1,
      'null',
    ]);
  });

  it('shares minified booleans and frequent comparisons without changing keys', () => {
    const comparisons = Array(20).fill('x ==="object"').join(' || ');
    const {code} = compressVariables(true).renderChunk(`
      function check(x) {
        const obj = {"object":!1};
        if (${comparisons}) return!0;
        return obj.object;
      }
    `);
    expect(code).toContain('var s$0 = "object";');
    expect(code).toContain('x === s$0');
    expect(code).toContain('"object": no');
    expect(code).toContain('return yes');
    // eslint-disable-next-line no-new-func
    const check = new Function(code + '\nreturn check;')();
    expect(check('object')).toBe(true);
    expect(check({})).toBe(false);
  });

  it('preserves module specifiers, switch labels and rare comparisons', () => {
    const comparisons = Array(20).fill('x !== "react"').join(' && ');
    const {code} = compressVariables(true).renderChunk(`
      import x from "react";
      switch (x) {
        case "react": break;
        default: if (${comparisons}) x === "other";
      }
    `);
    expect(code).toContain('import x from "react"');
    expect(code).toContain('case "react":');
    expect(code).toContain('x === "other"');
    expect(code).toContain('var s$0 = "react";');
  });

  it('preserves shadowed names and negations with side effects', () => {
    const comparisons = Array(20).fill('x ==="object"').join(' || ');
    const code = `
      function check(no, yes, s$0, x) {
        return [!0, !1, !2, !++x, ${comparisons}];
      }
      delete !0;
      delete !1;
    `;
    expect(compressVariables(true).renderChunk(code).code).toBe(code);
  });

  it('avoids shadowing local or global names and preserves delete operands', () => {
    const code = `
      function mount(nil) { return [nil, null, undef, void 0]; }
      function later() { return [null, void 0]; }
    `;
    expect(compressVariables(true).renderChunk(code).code).toBe(code);
    const del = 'delete null; delete void 0; delete !0; delete !1; !++x; !2;';
    expect(compressVariables(true).renderChunk(del).code).toBe(del);
  });

  it('can still share the other literal when one name is taken', () => {
    const {code} = compressVariables(true).renderChunk(
      'function read(nil) { return [nil, null, void(0)in {}]; }'
    );
    expect(code).toContain('return [nil, null, undef in {}];');
    expect(code).not.toContain('var nil');
  });

  it('leaves literals alone in other entries', () => {
    const code = 'function later() { return [null, void 0]; }';
    expect(compressVariables(false).renderChunk(code).code).toBe(code);
  });

  it('groups declarations in the other entries without moving initializers', () => {
    const {code} = compressVariables(false).renderChunk(`
      function later(f) {
        var x = f(1);
        if (x) {
          var y = f(2);
          return y;
        }
      }
    `);
    expect(code).toContain('var x, y;');
    // eslint-disable-next-line no-new-func
    const later = new Function(code + '\nreturn later;')();
    const first = jest.fn(() => false);
    expect(later(first)).toBe(undefined);
    expect(first).toHaveBeenCalledTimes(1);
    expect(later(x => x)).toBe(2);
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
});

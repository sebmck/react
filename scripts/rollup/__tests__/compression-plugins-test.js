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

describe('production ES module compression', () => {
  it('skips the declaration pass for the DOM client', () => {
    expect(declareVariablesOnce(true)).toBe(null);
  });

  it('groups declarations in the other entries without moving initializers', () => {
    const {code} = declareVariablesOnce(false).renderChunk(`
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

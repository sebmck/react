/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */
'use strict';

const {findFields, renameFields} = require('../plugins/internal-fields-plugin');

function rewrite(code, useConstants = true) {
  return renameFields(
    code,
    findFields(code),
    new Map([['pendingProps', 'i']]),
    useConstants
  );
}

describe('production field names', () => {
  it('keeps visible keys and uses one binding for reads and writes', () => {
    const code = rewrite(`
      const fiber = {alternate: null, pendingProps: 42};
      fiber.alternate = fiber.pendingProps;
      const {alternate} = fiber;
      function read() {
        return [fiber.alternate, alternate, fiber['alternate'], Object.keys(fiber)];
      }
    `);
    expect(code.match(/\[field\$alternate\]/g)).toHaveLength(2);
    // eslint-disable-next-line no-new-func
    expect(new Function(code + '\nreturn read();')()).toEqual([
      42,
      42,
      42,
      ['alternate', 'i'],
    ]);
  });

  it('avoids shadowing a binding inside a function', () => {
    const code =
      'function read(field$alternate) { return field$alternate.alternate; }';
    expect(rewrite(code)).toBe(code);
  });

  it('only introduces constants for ES modules with eligible accesses', () => {
    expect(rewrite('fiber.alternate = fiber.pendingProps;', false)).toBe(
      'fiber.alternate = fiber.i;'
    );
    expect(rewrite('const obj = {alternate: "alternate"};')).toBe(
      'const obj = {alternate: "alternate"};'
    );
  });
});

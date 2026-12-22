/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @jest-environment node
 */
'use strict';

describe('transform-inline-dev', () => {
  // Note: like the other tests here, we assume that the transform is already
  // applied to this file.

  it('does not read __DEV__ from the global object', () => {
    const isDev = global.__DEV__;
    delete global.__DEV__;
    try {
      expect(__DEV__).toBe(isDev);
    } finally {
      global.__DEV__ = isDev;
    }
  });

  it('does not replace a local variable', () => {
    const read = (__DEV__ => __DEV__)('local');
    expect(read).toBe('local');
  });

  it('does not hide a stack overflow', () => {
    function overflow() {
      return (__DEV__ ? 1 : 2) + overflow();
    }
    expect(overflow).toThrow('Maximum call stack size exceeded');
  });
});

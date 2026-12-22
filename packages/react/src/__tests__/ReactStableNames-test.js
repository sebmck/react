/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @emails react-core
 */

'use strict';

const React = require('react');

describe('ReactStableNames', () => {
  it.each(['Activity', 'SuspenseList', 'ViewTransition'])(
    'exports %s, also with the name it had before',
    name => {
      expect(React[name]).toEqual(expect.any(Symbol));
      expect(React['unstable_' + name]).toBe(React[name]);
    },
  );

  // @gate !fb
  it('exports optimisticKey, also for Server Components', () => {
    expect(React.optimisticKey).toEqual(expect.any(Symbol));
    jest.resetModules();
    jest.mock('react', () => require('react/react.react-server'));
    expect(require('react').optimisticKey).toBe(React.optimisticKey);
  });
});

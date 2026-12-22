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

// CachingRuntime keeps what it knows about files when modules are reset, but
// never the modules.
describe('CachingRuntime', () => {
  let React;
  let previousReact;

  beforeEach(() => {
    previousReact = React;
    jest.resetModules();
    React = require('react');
  });

  // Whichever runs second fails if the state of a module survives a reset.
  ['first', 'second'].forEach(name => {
    it(`gives the ${name} test new modules`, () => {
      const internals = require('shared/ReactSharedInternals').default;
      expect(internals.leftBy).toBe(undefined);
      internals.leftBy = name;
      expect(React).not.toBe(previousReact);
      expect(require('react')).toBe(React);
    });
  });

  it('gives isolated modules their own state', () => {
    const outer = require('shared/getComponentNameFromType');
    let inner;
    jest.isolateModules(() => {
      inner = require('shared/getComponentNameFromType');
    });
    expect(inner).not.toBe(outer);
    expect(inner.default).not.toBe(outer.default);
    expect(require('shared/getComponentNameFromType')).toBe(outer);
  });

  it('uses a mock that is added after a module was loaded', () => {
    const actual = require('shared/isArray');
    jest.resetModules();
    jest.doMock('shared/isArray', () => 'mock');
    expect(require('shared/isArray')).toBe('mock');
    jest.dontMock('shared/isArray');
    jest.resetModules();
    expect(require('shared/isArray')).not.toBe(actual);
    expect(require('shared/isArray').default([])).toBe(true);
  });
});

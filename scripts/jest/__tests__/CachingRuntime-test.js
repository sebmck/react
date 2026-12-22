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

  it('finds the same mock from each file that requires it', () => {
    jest.doMock('shared/isArray', () => ({default: () => 'mock'}));
    const {default: isArray} = require('shared/isArray');
    expect(isArray()).toBe('mock');
    expect(jest.requireActual('shared/isArray').default([])).toBe(true);
    jest.dontMock('shared/isArray');
  });

  it('runs a module again after it failed', () => {
    let isBroken = true;
    const {getIteratorFn} = require('shared/ReactSymbols');
    jest.resetModules();
    jest.doMock('shared/ReactSymbols', () => {
      if (isBroken) {
        throw new Error('broken');
      }
      return {getIteratorFn};
    });
    const load = () => require('shared/getComponentNameFromType').default;
    expect(load).toThrow('broken');
    isBroken = false;
    expect(load()('div')).toBe('div');
    jest.dontMock('shared/ReactSymbols');
  });

  it('keeps jsdom loaded, but not what a test changes in it', () => {
    const first = require('jsdom');
    const {JSDOM} = first;
    const {Window} = jest.requireActual('jsdom/lib/jsdom/browser/Window');
    first.JSDOM = null;
    first.leftBy = 'first';
    jest.resetModules();
    const second = require('jsdom');
    expect(second.leftBy).toBe(undefined);
    expect(second.JSDOM).not.toBe(null);
    // ReactJSDOM.js puts its own around it, once for each time it's required.
    expect(second.JSDOM).not.toBe(JSDOM);
    expect(jest.requireActual('jsdom/lib/jsdom/browser/Window').Window).toBe(
      Window
    );
    expect(new second.JSDOM('<b>hi</b>').window.document.readyState).toBe(
      'loading'
    );
  });

  it('keeps chalk loaded', () => {
    const first = require('chalk');
    jest.resetModules();
    expect(require('chalk')).toBe(first);
    expect(first.red('text')).toContain('text');
  });
});

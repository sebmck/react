/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @emails react-core
 */

'use strict';

describe('ReactDOMReleasedDevTools', () => {
  const originalHook = Object.getOwnPropertyDescriptor(
    global,
    '__REACT_DEVTOOLS_GLOBAL_HOOK__',
  );

  afterEach(() => {
    delete global.__REACT_DEVTOOLS_GLOBAL_HOOK__;
    if (originalHook !== undefined) {
      Object.defineProperty(
        global,
        '__REACT_DEVTOOLS_GLOBAL_HOOK__',
        originalHook,
      );
    }
  });

  it('registers in a way that released React DevTools refuse', () => {
    const renderers = [];
    delete global.__REACT_DEVTOOLS_GLOBAL_HOOK__;
    global.__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
      supportsFiber: true,
      isDisabled: false,
      inject: renderer => renderers.push(renderer),
      onCommitFiberRoot() {},
      onCommitFiberUnmount() {},
    };
    jest.resetModules();
    require('react-dom/client');

    expect(renderers.length).toBe(1);
    const renderer = renderers[0];
    // React DevTools 6, 7 and 8 attach if any of these exist. They'd show wrong data,
    // and change fibers in a way that breaks the page.
    expect(typeof renderer.getCurrentComponentInfo).toBe('undefined');
    expect(typeof renderer.findFiberByHostInstance).toBe('undefined');
    expect(renderer.currentDispatcherRef).toBe(undefined);
    expect(renderer.ComponentTree).toBe(undefined);
    // The ones in this repository look for these. They don't support a production
    // build without the second one.
    expect(typeof renderer.dispatcherRef).toBe('object');
    expect(renderer.hasPermanentFibers).toBe(true);
  });
});

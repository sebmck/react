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

// The same compiled functions can run on the server, where there are no Actions.
describe('ReactCompilerRuntime on the server', () => {
  beforeEach(() => {
    jest.resetModules();
  });

  function expectNoAction(action) {
    const {pauseAction, resumeAction} = require('react/compiler-runtime');
    expect(action).toBe(null);
    expect(pauseAction(action, 1)).toBe(1);
    expect(resumeAction(action, 2)).toBe(2);
  }

  it('has no Action if there is no renderer for the client', () => {
    const React = require('react');
    require('react-dom/server');
    const {captureAction} = require('react/compiler-runtime');
    let action;
    React.startTransition(() => {
      action = captureAction();
    });
    expectNoAction(action);
  });

  it('has no Action in Server Components', () => {
    jest.mock('react', () => require('react/react.react-server'));
    const React = require('react');
    expect(React.useState).toBe(undefined);
    const {captureAction} = require('react/compiler-runtime');
    expectNoAction(captureAction());
  });
});

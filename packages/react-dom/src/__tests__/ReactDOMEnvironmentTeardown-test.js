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

import {JSDOM} from 'jsdom';

let act;
let React;
let ReactDOMClient;
let waitForAll;

describe('ReactDOMEnvironmentTeardown', () => {
  beforeEach(() => {
    jest.resetModules();
    global.window = new JSDOM('').window;
    global.document = window.document;
    React = require('react');
    ReactDOMClient = require('react-dom/client');
    ({act, waitForAll} = require('internal-test-utils'));
  });

  afterEach(() => {
    delete global.window;
    delete global.document;
  });

  // Test runners remove the DOM after each file, and React may still have work.
  it('does not throw if a scheduled render runs without a DOM', async () => {
    const container = document.createElement('div');
    const root = ReactDOMClient.createRoot(container);
    root.render('A');
    delete global.window;
    delete global.document;
    await waitForAll([]);
    expect(container.textContent).toBe('A');
  });

  it('does not throw if something updates without a DOM', async () => {
    const container = document.createElement('div');
    const root = ReactDOMClient.createRoot(container);
    let setText;
    function App() {
      const [text, _setText] = React.useState('A');
      setText = _setText;
      return text;
    }
    await act(() => root.render(<App />));
    delete global.window;
    delete global.document;
    await act(() => setText('B'));
    expect(container.textContent).toBe('B');
    await act(() => React.startTransition(() => setText('C')));
    expect(container.textContent).toBe('C');
  });
});

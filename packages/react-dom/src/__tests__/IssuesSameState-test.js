/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @emails react-core
 */

'use strict';

// Closed as stale. All of them have the cause of #18098.
describe('issues: setting the same state renders once more', () => {
  let React;
  let ReactDOMClient;
  let act;
  let container;

  beforeEach(() => {
    jest.resetModules();
    React = require('react');
    ReactDOMClient = require('react-dom/client');
    act = require('internal-test-utils').act;
    container = document.createElement('div');
    document.body.appendChild(container);
  });

  afterEach(() => {
    document.body.removeChild(container);
  });

  it('#28779 #30558 #34061 a state that is set once more', async () => {
    let renders = 0;
    function App() {
      const [state, setState] = React.useState(0);
      renders++;
      return <button onClick={() => setState(1)}>{state}</button>;
    }
    await act(() => ReactDOMClient.createRoot(container).render(<App />));
    const button = container.querySelector('button');
    await act(() => button.click());
    expect(button.textContent).toBe('1');
    renders = 0;
    await act(() => button.click());
    expect(renders).toBe(0);
  });

  it('#21884 the same state after another one changed', async () => {
    let renders = 0;
    function App() {
      const [, setLoading] = React.useState(true);
      const [count, setCount] = React.useState(0);
      renders++;
      return (
        <>
          <button id="count" onClick={() => setCount(c => c + 1)}>
            {count}
          </button>
          <button id="load" onClick={() => setLoading(true)} />
        </>
      );
    }
    await act(() => ReactDOMClient.createRoot(container).render(<App />));
    await act(() => container.querySelector('#count').click());
    renders = 0;
    await act(() => container.querySelector('#load').click());
    expect(renders).toBe(0);
  });
});

/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @emails react-core
 * @jest-environment ./scripts/jest/ReactDOMServerIntegrationEnvironment
 */

'use strict';

let React;
let ReactDOMClient;
let ReactDOMServer;
let Suspense;
let act;
let useStore;

describe('ReactDOMConcurrentStores', () => {
  beforeEach(() => {
    jest.resetModules();
    React = require('react');
    ReactDOMClient = require('react-dom/client');
    ReactDOMServer = require('react-dom/server');
    Suspense = React.Suspense;
    act = require('internal-test-utils').act;
    useStore = React.unstable_useStore;
  });

  function createStore(initialState) {
    let state = initialState;
    const listeners = new Set();
    return {
      getState: () => state,
      getInitialState: () => initialState,
      reducer: (previous, by) => previous + by,
      add(by) {
        state += by;
        listeners.forEach(listener => listener(by));
      },
      subscribe(listener) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    };
  }

  function hydrate(container, element) {
    const errors = [];
    const root = ReactDOMClient.hydrateRoot(container, element, {
      onRecoverableError: error => errors.push(error.message),
    });
    return {root, errors};
  }

  // @gate enableConcurrentStores
  it('hydrates with what the server rendered, and then shows the latest state', async () => {
    const store = createStore(1);
    const states = [];
    function App() {
      const value = useStore(store, state => 'State ' + state);
      React.useLayoutEffect(() => {
        states.push(value);
      });
      return <p>{value}</p>;
    }
    const container = document.createElement('div');
    container.innerHTML = ReactDOMServer.renderToString(<App />);
    expect(container.textContent).toBe('State 1');
    const paragraph = container.firstChild;

    store.add(1);
    const {errors} = hydrate(container, <App />);
    await act(() => {});
    expect(errors).toEqual([]);
    expect(states).toEqual(['State 1', 'State 2']);
    expect(container.innerHTML).toBe('<p>State 2</p>');
    expect(container.firstChild).toBe(paragraph);

    await act(() => store.add(1));
    expect(container.textContent).toBe('State 3');
  });

  // @gate enableConcurrentStores
  it('hydrates a boundary after the store was updated', async () => {
    const store = createStore(1);
    let resolve;
    const promise = new Promise(r => {
      resolve = r;
    });
    let isClient = false;
    function Slow() {
      const value = useStore(store);
      if (isClient) {
        React.use(promise);
      }
      return <b>{value}</b>;
    }
    function Reader() {
      return <i>{useStore(store)}</i>;
    }
    const app = (
      <div>
        <Reader />
        <Suspense fallback="Loading">
          <Slow />
        </Suspense>
      </div>
    );
    const container = document.createElement('div');
    container.innerHTML = ReactDOMServer.renderToString(app);
    isClient = true;
    const {errors} = hydrate(container, app);
    await act(() => {});
    const slow = container.querySelector('b');
    expect(slow.textContent).toBe('1');

    await act(() => React.startTransition(() => store.add(1)));
    await act(() => store.add(10));
    expect(container.querySelector('i').textContent).toBe('12');
    // It still has the html of the server.
    expect(container.querySelector('b')).toBe(slow);
    expect(slow.textContent).toBe('1');

    await act(() => resolve());
    expect(errors).toEqual([]);
    expect(container.querySelector('b')).toBe(slow);
    expect(slow.textContent).toBe('12');
  });

  // @gate enableConcurrentStores
  it('needs getInitialState on the server', async () => {
    const {getInitialState, ...store} = createStore(1);
    function App() {
      return <p>{useStore(store)}</p>;
    }
    expect(() => ReactDOMServer.renderToString(<App />)).toThrow(
      'Missing getInitialState, which is required for server-rendered content.',
    );
  });
});

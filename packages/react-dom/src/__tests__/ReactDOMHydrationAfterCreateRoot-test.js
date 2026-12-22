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
let Scheduler;
let Suspense;
let act;
let assertLog;
let waitFor;
let waitForAll;

// The code for hydration only gets connected to the rest of React when
// hydrateRoot is called for the first time.
describe('ReactDOMHydrationAfterCreateRoot', () => {
  let clientContainer;
  let serverContainer;

  beforeEach(() => {
    jest.resetModules();
    React = require('react');
    ReactDOMClient = require('react-dom/client');
    ReactDOMServer = require('react-dom/server');
    Scheduler = require('scheduler');
    Suspense = React.Suspense;
    const InternalTestUtils = require('internal-test-utils');
    act = InternalTestUtils.act;
    assertLog = InternalTestUtils.assertLog;
    waitFor = InternalTestUtils.waitFor;
    waitForAll = InternalTestUtils.waitForAll;
    clientContainer = document.createElement('div');
    serverContainer = document.createElement('div');
    document.body.appendChild(clientContainer);
    document.body.appendChild(serverContainer);
  });

  afterEach(() => {
    document.body.removeChild(clientContainer);
    document.body.removeChild(serverContainer);
  });

  function Text({text}) {
    Scheduler.log(text);
    return text;
  }

  function Counter({name}) {
    const [count, setCount] = React.useState(0);
    return (
      <button
        onClick={() => setCount(count + 1)}
        onFocus={() => Scheduler.log('Focus ' + name)}>
        {name + ' ' + count}
      </button>
    );
  }

  function Server() {
    return (
      <div>
        <Suspense fallback="Loading">
          <Counter name="Server" />
        </Suspense>
      </div>
    );
  }

  it('continues a render that was interrupted by the first hydration', async () => {
    serverContainer.innerHTML = ReactDOMServer.renderToString(<Server />);
    const serverButton = serverContainer.querySelector('button');

    const clientRoot = ReactDOMClient.createRoot(clientContainer);
    React.startTransition(() => {
      clientRoot.render(
        <Suspense fallback="Loading">
          <div>
            <Text text="A" />
            <Text text="B" />
            <Counter name="Client" />
          </div>
        </Suspense>,
      );
    });
    await waitFor(['A']);

    ReactDOMClient.hydrateRoot(serverContainer, <Server />);
    await waitForAll(['B']);

    expect(clientContainer.textContent).toBe('ABClient 0');
    expect(serverContainer.querySelector('button')).toBe(serverButton);

    await act(() => clientContainer.querySelector('button').click());
    await act(() => serverButton.click());
    expect(clientContainer.textContent).toBe('ABClient 1');
    expect(serverContainer.textContent).toBe('Server 1');
  });

  it('hydrates for an event after other roots handled events', async () => {
    serverContainer.innerHTML = ReactDOMServer.renderToString(<Server />);
    const serverButton = serverContainer.querySelector('button');

    const clientRoot = ReactDOMClient.createRoot(clientContainer);
    await act(() => clientRoot.render(<Counter name="Client" />));
    const clientButton = clientContainer.querySelector('button');
    await act(() => clientButton.focus());
    assertLog(['Focus Client']);
    await act(() => clientButton.click());
    expect(clientContainer.textContent).toBe('Client 1');

    ReactDOMClient.hydrateRoot(serverContainer, <Server />);
    // Nothing has hydrated yet. The focus is replayed after that.
    serverButton.focus();
    assertLog([]);
    // This hydrates right away.
    await act(() => serverButton.click());
    assertLog(['Focus Server']);
    expect(serverContainer.querySelector('button')).toBe(serverButton);
    expect(serverContainer.textContent).toBe('Server 1');

    await act(() => clientButton.click());
    expect(clientContainer.textContent).toBe('Client 2');
    await act(() => clientRoot.unmount());
    expect(clientContainer.textContent).toBe('');
  });
});

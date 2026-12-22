/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @emails react-core
 */

'use strict';

describe('ReactStartTransitionMultipleRenderers', () => {
  let act;
  let container;
  let React;
  let ReactDOMClient;
  let Scheduler;
  let assertLog;
  let startTransition;
  let useOptimistic;
  let textCache;

  beforeEach(() => {
    jest.resetModules();
    React = require('react');
    ReactDOMClient = require('react-dom/client');
    Scheduler = require('scheduler');
    act = require('internal-test-utils').act;
    assertLog = require('internal-test-utils').assertLog;
    startTransition = React.startTransition;
    useOptimistic = React.useOptimistic;
    container = document.createElement('div');
    document.body.appendChild(container);

    textCache = new Map();
  });

  function resolveText(text) {
    const record = textCache.get(text);
    if (record === undefined) {
      const newRecord = {
        status: 'resolved',
        value: text,
      };
      textCache.set(text, newRecord);
    } else if (record.status === 'pending') {
      const thenable = record.value;
      record.status = 'resolved';
      record.value = text;
      thenable.pings.forEach(t => t(text));
    }
  }

  function getText(text) {
    const record = textCache.get(text);
    if (record === undefined) {
      const thenable = {
        pings: [],
        then(resolve) {
          if (newRecord.status === 'pending') {
            thenable.pings.push(resolve);
          } else {
            Promise.resolve().then(() => resolve(newRecord.value));
          }
        },
      };
      const newRecord = {
        status: 'pending',
        value: thenable,
      };
      textCache.set(text, newRecord);
      return thenable;
    } else {
      switch (record.status) {
        case 'pending':
          return record.value;
        case 'rejected':
          return Promise.reject(record.value);
        case 'resolved':
          return Promise.resolve(record.value);
      }
    }
  }

  function Text({text}) {
    Scheduler.log(text);
    return text;
  }

  afterEach(() => {
    document.body.removeChild(container);
    // Undo the mocks that share these modules between two copies of a renderer.
    if (gate(flags => flags.source)) {
      jest.mock('shared/ReactSharedInternals', () =>
        jest.requireActual('react/src/ReactSharedInternalsClient'),
      );
    } else {
      jest.dontMock('react');
    }
    jest.mock('scheduler', () => jest.requireActual('scheduler/unstable_mock'));
  });

  // This test imports multiple reconcilers. Because of how the renderers are
  // built, it only works when running tests using the actual build artifacts,
  // not the source files.
  // @gate !source
  it('React.startTransition works across multiple renderers', async () => {
    const ReactNoop = require('react-noop-renderer');

    const setIsPendings = new Set();

    function App() {
      const [isPending, setIsPending] = useOptimistic(false);
      setIsPendings.add(setIsPending);
      return <Text text={isPending ? 'Pending' : 'Not pending'} />;
    }

    const noopRoot = ReactNoop.createRoot(null);
    const domRoot = ReactDOMClient.createRoot(container);

    // Run the same component in two separate renderers.
    await act(() => {
      noopRoot.render(<App />);
      domRoot.render(<App />);
    });
    assertLog(['Not pending', 'Not pending']);
    expect(container.textContent).toEqual('Not pending');
    expect(noopRoot).toMatchRenderedOutput('Not pending');

    await act(() => {
      startTransition(async () => {
        // Wait until after an async gap before setting the optimistic state.
        await getText('Wait before setting isPending');
        setIsPendings.forEach(setIsPending => setIsPending(true));

        // The optimistic state should not be reverted until the
        // action completes.
        await getText('Wait until end of async action');
      });
    });

    await act(() => resolveText('Wait before setting isPending'));
    assertLog(['Pending', 'Pending']);
    expect(container.textContent).toEqual('Pending');
    expect(noopRoot).toMatchRenderedOutput('Pending');

    await act(() => resolveText('Wait until end of async action'));
    assertLog(['Not pending', 'Not pending']);
    expect(container.textContent).toEqual('Not pending');
    expect(noopRoot).toMatchRenderedOutput('Not pending');
  });

  it('a Transition in an event handler is not held in any renderer by an Action from another event', async () => {
    // Load a second copy of the renderer that shares the same copy of React.
    const SharedReact = React;
    const SharedScheduler = Scheduler;
    if (gate(flags => flags.source)) {
      const SharedInternals = require('shared/ReactSharedInternals');
      jest.resetModules();
      jest.doMock('shared/ReactSharedInternals', () => SharedInternals);
    } else {
      jest.resetModules();
      jest.doMock('react', () => SharedReact);
    }
    jest.doMock('scheduler', () => SharedScheduler);
    const OtherReactDOMClient = require('react-dom/client');
    expect(OtherReactDOMClient).not.toBe(ReactDOMClient);

    let finishSave;
    let finishQueued;
    let setOtherTab;
    function App() {
      const [tab, setTab] = React.useState('Home');
      const [, queueAction] = React.useActionState(async count => {
        startTransition(() => {
          setTab('Queued ' + count);
          setOtherTab('Queued ' + count);
        });
        await new Promise(resolve => (finishQueued = resolve));
        return count + 1;
      }, 1);
      return (
        <>
          <button
            id="queue"
            onClick={() => startTransition(() => queueAction())}
          />
          <button
            id="save"
            onClick={() =>
              startTransition(
                () => new Promise(resolve => (finishSave = resolve)),
              )
            }
          />
          <button
            id="about"
            onClick={() =>
              startTransition(() => {
                setTab('About');
                setOtherTab('About');
              })
            }
          />
          {tab}
        </>
      );
    }
    function OtherApp() {
      const [tab, setTab] = React.useState('Home');
      setOtherTab = setTab;
      return tab;
    }

    const otherContainer = document.createElement('div');
    await act(() => {
      ReactDOMClient.createRoot(container).render(<App />);
      OtherReactDOMClient.createRoot(otherContainer).render(<OtherApp />);
    });

    await act(() => document.getElementById('save').click());
    await act(() => document.getElementById('about').click());
    expect(container.textContent).toBe('About');
    expect(otherContainer.textContent).toBe('About');

    // The second action runs after the first one, outside of an event handler.
    await act(() => container.querySelector('#queue').click());
    await act(() => container.querySelector('#queue').click());
    await act(() => finishQueued());
    await act(() => finishQueued());
    expect(container.textContent).toBe('Queued 2');
    expect(otherContainer.textContent).toBe('Queued 2');
    await act(() => finishSave());
  });
});

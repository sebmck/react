/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @jest-environment node
 */

// sanity tests for act()

let React;
let ReactNoop;
let act;
let use;
let Suspense;
let useEffect;
let useState;
let DiscreteEventPriority;
let startTransition;
let waitForMicrotasks;

describe('isomorphic act()', () => {
  beforeEach(() => {
    React = require('react');

    ReactNoop = require('react-noop-renderer');
    DiscreteEventPriority =
      require('react-reconciler/constants').DiscreteEventPriority;
    act = React.act;
    use = React.use;
    Suspense = React.Suspense;
    useEffect = React.useEffect;
    useState = React.useState;
    startTransition = React.startTransition;

    waitForMicrotasks = require('internal-test-utils').waitForMicrotasks;
  });

  beforeEach(() => {
    global.IS_REACT_ACT_ENVIRONMENT = true;
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('behavior in production', () => {
    if (!__DEV__) {
      if (gate('fb')) {
        expect(() => act(() => {})).toThrow(
          'act(...) is not supported in production builds of React',
        );
      } else {
        expect(React).not.toHaveProperty('act');
      }
    }
  });

  // @gate __DEV__
  it('bypasses queueMicrotask', async () => {
    const root = ReactNoop.createRoot();

    // First test what happens without wrapping in act. This update would
    // normally be queued in a microtask.
    global.IS_REACT_ACT_ENVIRONMENT = false;
    ReactNoop.unstable_runWithPriority(DiscreteEventPriority, () => {
      root.render('A');
    });
    // Nothing has rendered yet
    expect(root).toMatchRenderedOutput(null);
    // Flush the microtasks by awaiting
    await waitForMicrotasks();
    expect(root).toMatchRenderedOutput('A');

    // Now do the same thing but wrap the update with `act`. No
    // `await` necessary.
    global.IS_REACT_ACT_ENVIRONMENT = true;
    act(() => {
      ReactNoop.unstable_runWithPriority(DiscreteEventPriority, () => {
        root.render('B');
      });
    });
    expect(root).toMatchRenderedOutput('B');
  });

  // @gate __DEV__
  it('return value – sync callback', async () => {
    expect(await act(() => 'hi')).toEqual('hi');
  });

  // @gate __DEV__
  it('return value – sync callback, nested', async () => {
    const returnValue = await act(() => {
      return act(() => 'hi');
    });
    expect(returnValue).toEqual('hi');
  });

  // @gate __DEV__
  it('return value – async callback', async () => {
    const returnValue = await act(async () => {
      return await Promise.resolve('hi');
    });
    expect(returnValue).toEqual('hi');
  });

  // @gate __DEV__
  it('return value – async callback, nested', async () => {
    const returnValue = await act(async () => {
      return await act(async () => {
        return await Promise.resolve('hi');
      });
    });
    expect(returnValue).toEqual('hi');
  });

  // @gate __DEV__
  it('unwraps promises by yielding to microtasks (async act scope)', async () => {
    const promise = Promise.resolve('Async');

    function Fallback() {
      throw new Error('Fallback should never be rendered');
    }

    function App() {
      return use(promise);
    }

    const root = ReactNoop.createRoot();
    await act(async () => {
      startTransition(() => {
        root.render(
          <Suspense fallback={<Fallback />}>
            <App />
          </Suspense>,
        );
      });
    });
    expect(root).toMatchRenderedOutput('Async');
  });

  // @gate __DEV__
  it('unwraps promises by yielding to microtasks (non-async act scope)', async () => {
    const promise = Promise.resolve('Async');

    function Fallback() {
      throw new Error('Fallback should never be rendered');
    }

    function App() {
      return use(promise);
    }

    const root = ReactNoop.createRoot();

    // Note that the scope function is not an async function
    await act(() => {
      startTransition(() => {
        root.render(
          <Suspense fallback={<Fallback />}>
            <App />
          </Suspense>,
        );
      });
    });
    expect(root).toMatchRenderedOutput('Async');
  });

  // @gate __DEV__
  it('leaves updates to the outer scope if an effect calls act', async () => {
    spyOnDev(console, 'error').mockImplementation(() => {});
    let setFromAct;
    function App({step}) {
      const [fromEffect, setFromEffect] = useState(0);
      const [fromNestedAct, setFromNestedAct] = useState(0);
      setFromAct = setFromNestedAct;
      useEffect(() => {
        if (step === 1) {
          act(() => setFromAct(1));
          setFromEffect(1);
        }
      }, [step]);
      return step + ' ' + fromEffect + ' ' + fromNestedAct;
    }
    const root = ReactNoop.createRoot();
    act(() => root.render(<App step={0} />));
    act(() => root.render(<App step={1} />));
    expect(root).toMatchRenderedOutput('1 1 1');

    // These warnings are only logged after a few microtasks.
    await waitForMicrotasks();
    expect(console.error).toHaveBeenCalledTimes(0);
  });

  // @gate __DEV__
  it('warns if a promise is used in a non-awaited `act` scope', async () => {
    const promise = new Promise(() => {});

    function Fallback() {
      throw new Error('Fallback should never be rendered');
    }

    function App() {
      return use(promise);
    }

    spyOnDev(console, 'error').mockImplementation(() => {});
    const root = ReactNoop.createRoot();
    act(() => {
      startTransition(() => {
        root.render(
          <Suspense fallback={<Fallback />}>
            <App />
          </Suspense>,
        );
      });
    });

    // `act` warns after a few microtasks, instead of a macrotask, so that it's
    // more likely to be attributed to the correct test case.
    //
    // The exact number of microtasks is an implementation detail; just needs
    // to happen when the microtask queue is flushed.
    await waitForMicrotasks();

    expect(console.error).toHaveBeenCalledTimes(1);
    expect(console.error.mock.calls[0][0]).toContain(
      'A component suspended inside an `act` scope, but the `act` ' +
        'call was not awaited. When testing React components that ' +
        'depend on asynchronous data, you must await the result:\n\n' +
        'await act(() => ...)',
    );
  });

  // @gate __DEV__
  it('does not warn when suspending via legacy `throw` API  in non-awaited `act` scope', async () => {
    let didResolve = false;
    let resolvePromise;
    const promise = new Promise(r => {
      resolvePromise = () => {
        didResolve = true;
        r();
      };
    });

    function Fallback() {
      return 'Loading...';
    }

    function App() {
      if (!didResolve) {
        throw promise;
      }
      return 'Async';
    }

    spyOnDev(console, 'error').mockImplementation(() => {});
    const root = ReactNoop.createRoot();
    act(() => {
      startTransition(() => {
        root.render(
          <Suspense fallback={<Fallback />}>
            <App />
          </Suspense>,
        );
      });
    });
    expect(root).toMatchRenderedOutput('Loading...');

    // `act` warns after a few microtasks, instead of a macrotask, so that it's
    // more likely to be attributed to the correct test case.
    //
    // The exact number of microtasks is an implementation detail; just needs
    // to happen when the microtask queue is flushed.
    await waitForMicrotasks();

    expect(console.error).toHaveBeenCalledTimes(0);

    // Finish loading the data
    await act(async () => {
      resolvePromise();
    });
    expect(root).toMatchRenderedOutput('Async');
  });

  // Regression tests for https://github.com/react/react/issues/38031
  describe('if the callback throws', () => {
    let root;
    let setCount;
    beforeEach(async () => {
      function Counter() {
        const [count, _setCount] = React.useState(0);
        setCount = _setCount;
        return count;
      }
      root = ReactNoop.createRoot();
      if (__DEV__) {
        await act(() => root.render(<Counter />));
      }
    });

    async function expectToReject(callback) {
      let error = null;
      try {
        await act(callback);
      } catch (x) {
        error = x;
      }
      expect(error).toEqual(new Error('Oops'));
    }

    async function updateOutsideOfAct(count) {
      global.IS_REACT_ACT_ENVIRONMENT = false;
      ReactNoop.unstable_runWithPriority(DiscreteEventPriority, () => {
        setCount(count);
      });
      await waitForMicrotasks();
      expect(root).toMatchRenderedOutput(String(count));
      global.IS_REACT_ACT_ENVIRONMENT = true;
    }

    // @gate __DEV__
    it('renders later updates outside of act (sync callback)', async () => {
      expect(() =>
        act(() => {
          throw new Error('Oops');
        }),
      ).toThrow('Oops');
      await updateOutsideOfAct(1);
    });

    // @gate __DEV__
    it('renders later updates outside of act (async callback)', async () => {
      await expectToReject(async () => {
        throw new Error('Oops');
      });
      await updateOutsideOfAct(1);
    });

    // @gate __DEV__
    it('renders later updates outside of act (nested)', async () => {
      await expectToReject(async () => {
        await act(async () => {
          throw new Error('Oops');
        });
      });
      await updateOutsideOfAct(1);
    });

    // @gate __DEV__
    it('flushes updates from before the error', async () => {
      expect(() =>
        act(() => {
          setCount(1);
          throw new Error('Oops');
        }),
      ).toThrow('Oops');
      expect(root).toMatchRenderedOutput('1');
      await updateOutsideOfAct(2);

      await expectToReject(async () => {
        setCount(3);
        throw new Error('Oops');
      });
      expect(root).toMatchRenderedOutput('3');
      await updateOutsideOfAct(4);
      await act(() => setCount(5));
      expect(root).toMatchRenderedOutput('5');
    });

    // @gate __DEV__
    it('finishes something that suspended before the error', async () => {
      const data = Promise.resolve('Data');
      function App() {
        return use(data);
      }
      await expectToReject(async () => {
        startTransition(() => root.render(<App />));
        throw new Error('Oops');
      });
      expect(root).toMatchRenderedOutput('Data');
    });
  });
});

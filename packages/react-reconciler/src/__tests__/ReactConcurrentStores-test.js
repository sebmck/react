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

let React;
let ReactNoop;
let Scheduler;
let act;
let assertLog;
let waitFor;
let Activity;
let Suspense;
let startTransition;
let useState;
let useLayoutEffect;
let useStore;

describe('ReactConcurrentStores', () => {
  beforeEach(() => {
    jest.resetModules();
    React = require('react');
    ReactNoop = require('react-noop-renderer');
    Scheduler = require('scheduler');
    ({act, assertLog, waitFor} = require('internal-test-utils'));
    ({Activity, Suspense, startTransition, useState, useLayoutEffect} = React);
    useStore = React.unstable_useStore;
  });

  // The adapters are what an existing store would add.

  // An enhancer for Redux. Its listener is added first, so it's called before another
  // one can dispatch again.
  function concurrentRedux(createStore) {
    return (reducer, preloadedState) => {
      const store = createStore(reducer, preloadedState);
      const initialState = store.getState();
      const listeners = new Set();
      let lastAction;
      store.subscribe(() => {
        const action = lastAction;
        // If something else changes the state, like the DevTools, there's no action.
        lastAction = undefined;
        listeners.forEach(listener => listener(action));
      });
      return {
        ...store,
        dispatch(action) {
          lastAction = action;
          return store.dispatch(action);
        },
        forReact: {
          getState: store.getState,
          getInitialState: () => initialState,
          reducer,
          subscribe(listener) {
            listeners.add(listener);
            return () => listeners.delete(listener);
          },
        },
      };
    };
  }

  // The part of Redux that matters here.
  function createReduxStore(reducer, preloadedState, enhancer) {
    if (enhancer !== undefined) {
      return enhancer(createReduxStore)(reducer, preloadedState);
    }
    let state = preloadedState;
    const listeners = new Set();
    return {
      getState: () => state,
      dispatch(action) {
        state = reducer(state, action);
        Array.from(listeners).forEach(listener => listener());
        return action;
      },
      subscribe(listener) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    };
  }

  // The part of Zustand that matters here.
  function createZustandStore(createState) {
    let state;
    const listeners = new Set();
    const setState = partial => {
      const next = typeof partial === 'function' ? partial(state) : partial;
      if (!Object.is(next, state)) {
        const previous = state;
        state = Object.assign({}, state, next);
        listeners.forEach(listener => listener(state, previous));
      }
    };
    const getState = () => state;
    const api = {
      setState,
      getState,
      getInitialState: () => initialState,
      subscribe(listener) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    };
    const initialState = (state = createState(setState, getState, api));
    return api;
  }

  // A middleware for Zustand. What's passed to `set` is the action.
  const concurrentZustand = createState => (set, get, api) => {
    const listeners = new Set();
    let lastAction;
    api.subscribe(() => {
      const action = lastAction;
      lastAction = undefined;
      listeners.forEach(listener => listener(action));
    });
    const setState = partial => {
      lastAction = partial;
      set(partial);
    };
    api.setState = setState;
    api.forReact = {
      getState: api.getState,
      getInitialState: api.getInitialState,
      reducer: (state, partial) => ({
        ...state,
        ...(typeof partial === 'function' ? partial(state) : partial),
      }),
      subscribe(listener) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    };
    return createState(setState, get, api);
  };

  function numberReducer(state, action) {
    switch (action.type) {
      case 'add':
        return state + action.by;
      case 'multiply':
        return state * action.by;
      default:
        return state;
    }
  }
  const add = by => ({type: 'add', by});
  const multiply = by => ({type: 'multiply', by});

  function createNumberStore(initial, reducer = numberReducer) {
    const store = createReduxStore(reducer, initial, concurrentRedux);
    return {
      dispatch: store.dispatch,
      getState: store.getState,
      forReact: store.forReact,
    };
  }

  function Text({text}) {
    Scheduler.log(text);
    return text;
  }

  let never;
  function createGate() {
    let resolve;
    const promise = new Promise(r => {
      resolve = r;
    });
    return {promise, resolve};
  }

  // @gate enableConcurrentStores
  it('a transition does not block, and is not torn', async () => {
    const store = createNumberStore(1);
    function Reader({name}) {
      return <Text text={name + useStore(store.forReact)} />;
    }
    const root = ReactNoop.createRoot();
    await act(() =>
      root.render(
        <>
          <Reader name="A" />
          <Reader name="B" />
          <Reader name="C" />
        </>,
      ),
    );
    assertLog(['A1', 'B1', 'C1']);

    await act(async () => {
      startTransition(() => store.dispatch(add(1)));
      await waitFor(['A2']);
      // The store changes while it's rendering. What's in progress doesn't see it.
      startTransition(() => store.dispatch(add(1)));
      expect(store.getState()).toBe(3);
      expect(root).toMatchRenderedOutput('A1B1C1');
    });
    // It starts over with both, like with useState.
    assertLog(['A3', 'B3', 'C3']);
    expect(root).toMatchRenderedOutput('A3B3C3');
  });

  // @gate enableConcurrentStores
  it('rebases an urgent update over a pending transition', async () => {
    const store = createNumberStore(1);
    function Reader({name}) {
      return <Text text={name + useStore(store.forReact)} />;
    }
    const root = ReactNoop.createRoot();
    await act(() =>
      root.render(
        <>
          <Reader name="A" />
          <Reader name="B" />
        </>,
      ),
    );
    assertLog(['A1', 'B1']);
    await act(async () => {
      startTransition(() => store.dispatch(add(1)));
      await waitFor(['A2']);
      ReactNoop.flushSync(() => store.dispatch(multiply(10)));
      // Without the transition.
      assertLog(['A10', 'B10']);
      expect(root).toMatchRenderedOutput('A10B10');
      // The store has done both.
      expect(store.getState()).toBe(20);
    });
    assertLog(['A20', 'B20']);
    expect(root).toMatchRenderedOutput('A20B20');
  });

  // @gate enableConcurrentStores
  it('mounts with the current state in the middle of a transition, and joins it', async () => {
    const store = createNumberStore(1);
    const gate = createGate();
    let isReady = false;
    gate.promise.then(() => {
      isReady = true;
    });
    function Reader({name}) {
      return <Text text={name + useStore(store.forReact)} />;
    }
    function Slow() {
      if (useStore(store.forReact) > 1 && !isReady) {
        React.use(gate.promise);
      }
      return null;
    }
    let show;
    function App() {
      const [isShown, setIsShown] = useState(false);
      show = () => setIsShown(true);
      return (
        <>
          <Reader name="A" />
          {isShown ? <Reader name="B" /> : null}
        </>
      );
    }
    const root = ReactNoop.createRoot();
    await act(() =>
      root.render(
        <>
          <App />
          <Suspense fallback="Loading">
            <Slow />
          </Suspense>
        </>,
      ),
    );
    assertLog(['A1']);
    await act(() => startTransition(() => store.dispatch(add(1))));
    assertLog(['A2']);
    expect(root).toMatchRenderedOutput('A1');

    const commits = [];
    await act(() => {
      ReactNoop.flushSync(show);
      commits.push(root.getChildrenAsJSX());
      Scheduler.unstable_clearLog();
    });
    Scheduler.unstable_clearLog();
    expect(commits).toEqual(['A1B1']);
    expect(root).toMatchRenderedOutput('A1B1');

    await act(() => gate.resolve());
    Scheduler.unstable_clearLog();
    expect(root).toMatchRenderedOutput('A2B2');
  });

  // @gate enableConcurrentStores
  it('only renders if the selected value changes, and not in the middle of a transition either', async () => {
    const store = createReduxStore(
      (state, action) => ({...state, ...action}),
      {a: 0, b: 0},
      concurrentRedux,
    );
    const selectA = state => state.a;
    const selectB = state => state.b;
    function A() {
      return <Text text={'A' + useStore(store.forReact, selectA)} />;
    }
    function B() {
      // A new function each time.
      return <Text text={'B' + useStore(store.forReact, s => selectB(s))} />;
    }
    const root = ReactNoop.createRoot();
    await act(() =>
      root.render(
        <>
          <A />
          <B />
        </>,
      ),
    );
    assertLog(['A0', 'B0']);
    await act(() => store.dispatch({a: 1}));
    assertLog(['A1']);
    await act(() => store.dispatch({c: 1}));
    assertLog([]);
    await act(() => startTransition(() => store.dispatch({c: 2})));
    assertLog([]);
    await act(async () => {
      startTransition(() => store.dispatch({a: 2}));
      ReactNoop.flushSync(() => store.dispatch({b: 1}));
      assertLog(['B1']);
      expect(root).toMatchRenderedOutput('A1B1');
    });
    assertLog(['A2']);
    expect(root).toMatchRenderedOutput('A2B1');
  });

  // @gate enableConcurrentStores
  it('passes the previous value to the selector, to keep it if it is equal', async () => {
    const store = createReduxStore(
      (state, action) => ({...state, ...action}),
      {items: [1, 2], other: 0},
      concurrentRedux,
    );
    const selectEven = (state, previous) => {
      const next = state.items.filter(item => item % 2 === 0);
      return previous !== undefined && previous.join() === next.join()
        ? previous
        : next;
    };
    function App() {
      return <Text text={useStore(store.forReact, selectEven).join()} />;
    }
    const root = ReactNoop.createRoot();
    await act(() => root.render(<App />));
    assertLog(['2']);
    await act(() => store.dispatch({items: [2, 3]}));
    assertLog([]);
    await act(() => store.dispatch({items: [2, 4]}));
    assertLog(['2,4']);
  });

  // @gate enableConcurrentStores
  it('two renders of different stores can be in progress', async () => {
    const first = createNumberStore(0);
    const second = createNumberStore(0);
    const gate = createGate();
    let isReady = false;
    gate.promise.then(() => {
      isReady = true;
    });
    function First({name}) {
      const value = useStore(first.forReact);
      if (value === 1 && !isReady) {
        Scheduler.log('Suspend');
        React.use(gate.promise);
      }
      return <Text text={name + value} />;
    }
    function Second({name}) {
      return <Text text={name + useStore(second.forReact)} />;
    }
    const root = ReactNoop.createRoot();
    await act(() =>
      root.render(
        <Suspense fallback="Loading">
          <First name="A" />
          <Second name="B" />
          <Second name="C" />
        </Suspense>,
      ),
    );
    assertLog(['A0', 'B0', 'C0']);
    await act(() => startTransition(() => first.dispatch(add(1))));
    assertLog(['Suspend']);
    // The first one waits. The second one doesn't have to.
    await act(async () => {
      startTransition(() => second.dispatch(add(1)));
    });
    Scheduler.unstable_clearLog();
    expect(root).toMatchRenderedOutput('A0B1C1');
    await act(() => gate.resolve());
    Scheduler.unstable_clearLog();
    expect(root).toMatchRenderedOutput('A1B1C1');
  });

  // @gate enableConcurrentStores
  it('a paused render continues with what is still right, and renders the rest again', async () => {
    const a = createNumberStore(0);
    const b = createNumberStore(0);
    function A() {
      return <Text text={'A' + useStore(a.forReact)} />;
    }
    function B() {
      return <Text text={'B' + useStore(b.forReact)} />;
    }
    function End() {
      return <Text text="End" />;
    }
    let show;
    function App() {
      const [isShown, setIsShown] = useState(false);
      show = () => setIsShown(true);
      return isShown ? (
        <>
          <A />
          <B />
          <End />
        </>
      ) : null;
    }
    function Always() {
      useStore(a.forReact);
      return null;
    }
    const root = ReactNoop.createRoot();
    await act(() =>
      root.render(
        <>
          <App />
          <Always />
        </>,
      ),
    );
    await act(async () => {
      startTransition(show);
      await waitFor(['A0', 'B0']);
      // A and B haven't mounted, so they aren't subscribed.
      ReactNoop.flushSync(() => a.dispatch(add(1)));
    });
    assertLog(['A1', 'End']);
    expect(root).toMatchRenderedOutput('A1B0End');
  });

  // @gate enableConcurrentStores
  it('sees an update that was made before it could subscribe', async () => {
    const store = createNumberStore(0);
    function Reader({name}) {
      return <Text text={name + useStore(store.forReact)} />;
    }
    const root = ReactNoop.createRoot();
    await act(async () => {
      startTransition(() =>
        root.render(
          <>
            <Reader name="A" />
            <Reader name="B" />
          </>,
        ),
      );
      await waitFor(['A0']);
      store.dispatch(add(1));
    });
    assertLog(['B0', 'A1', 'B1']);
    expect(root).toMatchRenderedOutput('A1B1');
  });

  // @gate enableConcurrentStores
  it('reads the latest state if the first render suspended', async () => {
    const store = createNumberStore(0);
    const gate = createGate();
    function Reader() {
      const value = useStore(store.forReact);
      Scheduler.log('Read ' + value);
      if (value === 0) {
        throw gate.promise;
      }
      return value;
    }
    const root = ReactNoop.createRoot();
    await act(() => root.render(<Reader />));
    Scheduler.unstable_clearLog();
    store.dispatch(add(1));
    await act(() => root.render(<Reader />));
    assertLog(['Read 1']);
    expect(root).toMatchRenderedOutput('1');
  });

  // @gate enableConcurrentStores
  it('an update in a layout effect of the first commit is not lost', async () => {
    const store = createNumberStore(0);
    function Writer() {
      useLayoutEffect(() => {
        store.dispatch(add(1));
      }, []);
      return null;
    }
    function Reader() {
      return <Text text={useStore(store.forReact)} />;
    }
    const root = ReactNoop.createRoot();
    await act(() =>
      root.render(
        <>
          <Writer />
          <Reader />
        </>,
      ),
    );
    assertLog([0, 1]);
    expect(root).toMatchRenderedOutput('1');
  });

  // @gate enableConcurrentStores
  it('keeps the current state if the last component that reads it is removed', async () => {
    // Otherwise the transition would be shown early by the next one.
    const store = createNumberStore(0);
    const other = createNumberStore(0);
    function Reader() {
      return <Text text={'Store ' + useStore(store.forReact)} />;
    }
    function Wait() {
      if (useStore(other.forReact) > 0) {
        React.use(never);
      }
      return null;
    }
    never = new Promise(() => {});
    let setIsShown;
    function App() {
      const [isShown, _setIsShown] = useState(true);
      setIsShown = _setIsShown;
      return isShown ? <Reader /> : null;
    }
    const root = ReactNoop.createRoot();
    await act(() =>
      root.render(
        <>
          <App />
          <Suspense fallback="Loading">
            <Wait />
          </Suspense>
        </>,
      ),
    );
    Scheduler.unstable_clearLog();
    await act(() =>
      startTransition(() => {
        store.dispatch(add(1));
        other.dispatch(add(1));
      }),
    );
    Scheduler.unstable_clearLog();
    await act(() => setIsShown(false));
    Scheduler.unstable_clearLog();
    await act(() => {
      ReactNoop.flushSync(() => setIsShown(true));
      assertLog(['Store 0']);
    });
    Scheduler.unstable_clearLog();
    expect(root).toMatchRenderedOutput('Store 0');
  });

  // @gate enableConcurrentStores
  it('finishes a transition that no component has to render for', async () => {
    const store = createNumberStore(0);
    let setIsShown;
    function Reader() {
      return <Text text={'Store ' + useStore(store.forReact)} />;
    }
    function App() {
      const [isShown, _setIsShown] = useState(false);
      setIsShown = _setIsShown;
      useStore(store.forReact, () => null);
      return isShown ? <Reader /> : null;
    }
    const root = ReactNoop.createRoot();
    await act(() => root.render(<App />));
    await act(() => {
      startTransition(() => store.dispatch(add(1)));
      // This commits first, and has no reason to keep the lane of the transition.
      ReactNoop.flushSync(() => root.render(<App isUpdated={true} />));
    });
    await act(() => {
      ReactNoop.flushSync(() => setIsShown(true));
      assertLog(['Store 1']);
    });
  });

  // @gate enableConcurrentStores
  it('waits for the end of an async action, even without a component that changes', async () => {
    const store = createNumberStore(0);
    const gate = createGate();
    let show;
    function Reader() {
      return <Text text={'B' + useStore(store.forReact)} />;
    }
    function App() {
      const [isShown, setIsShown] = useState(false);
      show = () => setIsShown(true);
      useStore(store.forReact, () => null);
      return isShown ? <Reader /> : null;
    }
    const root = ReactNoop.createRoot();
    await act(() => root.render(<App />));
    await act(() =>
      startTransition(async () => {
        store.dispatch(add(1));
        await gate.promise;
        startTransition(() => store.dispatch(add(1)));
      }),
    );
    await act(() => {
      ReactNoop.flushSync(show);
      assertLog(['B0']);
    });
    Scheduler.unstable_clearLog();
    expect(root).toMatchRenderedOutput('B0');
    await act(() => gate.resolve());
    assertLog(['B2']);
    expect(root).toMatchRenderedOutput('B2');
  });

  // @gate enableConcurrentStores
  it('each root has its own pending updates', async () => {
    const store = createNumberStore(1);
    function Reader({name}) {
      const value = useStore(store.forReact);
      if (name === 'A' && value === 2) {
        React.use(never);
      }
      return name + value;
    }
    never = new Promise(() => {});
    const rootA = ReactNoop.createRoot();
    const rootB = ReactNoop.createRoot();
    await act(() => {
      rootA.render(<Reader name="A" />);
      rootB.render(<Reader name="B" />);
    });
    await act(() => startTransition(() => store.dispatch(add(1))));
    expect(rootA).toMatchRenderedOutput('A1');
    expect(rootB).toMatchRenderedOutput('B2');
    await act(() => {
      ReactNoop.flushSync(() => store.dispatch(multiply(10)));
      expect(rootA).toMatchRenderedOutput('A10');
      expect(rootB).toMatchRenderedOutput('B20');
    });
    expect(rootA).toMatchRenderedOutput('A20');
  });

  // @gate enableConcurrentStores
  it('a hidden component is up to date when it is shown', async () => {
    const store = createNumberStore(0);
    const log = [];
    function Reader({name}) {
      const value = useStore(store.forReact);
      useLayoutEffect(() => {
        log.push(name + value);
      });
      return name + value;
    }
    function App({mode}) {
      return (
        <>
          <Reader name="A" />
          <Activity mode={mode}>
            <Reader name="B" />
          </Activity>
        </>
      );
    }
    const root = ReactNoop.createRoot();
    await act(() => root.render(<App mode="visible" />));
    await act(() => root.render(<App mode="hidden" />));
    log.length = 0;
    ReactNoop.flushSync(() => store.dispatch(add(1)));
    ReactNoop.flushSync(() => root.render(<App mode="visible" />));
    expect(log).toEqual(['A1', 'A1', 'B1']);
    expect(root).toMatchRenderedOutput('A1B1');
  });

  // @gate enableConcurrentStores
  it('works with a Zustand store that knows nothing about it, without rebasing', async () => {
    const store = createZustandStore(() => ({count: 1}));
    function Reader({name}) {
      Scheduler.log(name);
      return name + useStore(store, s => s.count);
    }
    const root = ReactNoop.createRoot();
    await act(() =>
      root.render(
        <>
          <Reader name="A" />
          <Reader name="B" />
        </>,
      ),
    );
    assertLog(['A', 'B']);
    await act(async () => {
      startTransition(() => store.setState({count: 2}));
      await waitFor(['A']);
      expect(root).toMatchRenderedOutput('A1B1');
      // This can't be separated from the transition, so that's shown early. But it's
      // not torn.
      ReactNoop.flushSync(() => store.setState(s => ({count: s.count * 10})));
      assertLog(['A', 'B']);
      expect(root).toMatchRenderedOutput('A20B20');
    });
    Scheduler.unstable_clearLog();
    expect(root).toMatchRenderedOutput('A20B20');
  });

  // @gate enableConcurrentStores
  it('rebases a Zustand store with the middleware', async () => {
    const store = createZustandStore(
      concurrentZustand(set => ({
        count: 1,
        increment: () => set(s => ({count: s.count + 1})),
      })),
    );
    function Reader({name}) {
      return name + useStore(store.forReact, s => s.count);
    }
    const root = ReactNoop.createRoot();
    await act(() => root.render(<Reader name="A" />));
    await act(async () => {
      startTransition(() => store.getState().increment());
      ReactNoop.flushSync(() => store.setState(s => ({count: s.count * 10})));
      expect(root).toMatchRenderedOutput('A10');
      expect(store.getState().count).toBe(20);
    });
    expect(root).toMatchRenderedOutput('A20');
  });

  // @gate enableConcurrentStores
  it('listens to a store once per root, and stops if nothing reads it', async () => {
    let listenerCount = 0;
    const store = createNumberStore(0);
    const source = {
      ...store.forReact,
      subscribe(listener) {
        listenerCount++;
        const unsubscribe = store.forReact.subscribe(listener);
        return () => {
          listenerCount--;
          unsubscribe();
        };
      },
    };
    function Reader() {
      return useStore(source);
    }
    const root = ReactNoop.createRoot();
    await act(() =>
      root.render([<Reader key="a" />, <Reader key="b" />, <Reader key="c" />]),
    );
    expect(listenerCount).toBe(1);
    await act(() => root.render([<Reader key="d" />]));
    expect(listenerCount).toBe(1);
    await act(() => root.render(null));
    expect(listenerCount).toBe(0);
  });

  // @gate enableConcurrentStores
  it('replays each action once, however many components and updates there are', async () => {
    let calls = 0;
    const store = createNumberStore(0, (state, action) => {
      calls++;
      return numberReducer(state, action);
    });
    function Reader() {
      return useStore(store.forReact);
    }
    function Wait() {
      const value = useStore(store.forReact);
      if (value >= 1000) {
        React.use(never);
      }
      return null;
    }
    never = new Promise(() => {});
    const readers = [];
    for (let i = 0; i < 20; i++) {
      readers.push(<Reader key={i} />);
    }
    const root = ReactNoop.createRoot();
    await act(() =>
      root.render(
        <>
          {readers}
          <Wait />
        </>,
      ),
    );
    await act(() => startTransition(() => store.dispatch(add(1000))));
    calls = 0;
    for (let i = 0; i < 100; i++) {
      await act(() => store.dispatch(add(1)));
    }
    expect(root).toMatchRenderedOutput('100'.repeat(20));
    // Once by the store, once without the transition when it's dispatched, and once
    // when that renders.
    expect(calls).toBeLessThanOrEqual(300);
  });
});

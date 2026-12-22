/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @emails react-core
 * @jest-environment jsdom
 */

'use strict';

let React;
let ReactDOM;
let ReactDOMClient;
let Scheduler;
let waitForMicrotasks;
let container;

// STORE_FUZZ_SEEDS=2000 runs more apps, and STORE_FUZZ_START says with which to begin.
const SEEDS = parseInt(process.env.STORE_FUZZ_SEEDS, 10) || 30;
const START = parseInt(process.env.STORE_FUZZ_START, 10) || 1;
const TRANSITIONS_PER_APP = 8;

// Random apps where many components read the same store. It changes while a transition is
// paused, when it yields, and in layout effects, and other updates interrupt it. After
// each commit, everything on the page has to show the same value.
describe('ReactDOMStoreFuzz', () => {
  beforeEach(() => {
    jest.resetModules();
    jest.mock('scheduler', () => require('scheduler/unstable_mock'));
    // Nothing here waits for everything to finish, like act does.
    global.IS_REACT_ACT_ENVIRONMENT = false;
    React = require('react');
    ReactDOM = require('react-dom');
    ReactDOMClient = require('react-dom/client');
    Scheduler = require('scheduler');
    waitForMicrotasks = require('internal-test-utils').waitForMicrotasks;
    container = document.createElement('div');
    document.body.appendChild(container);
  });

  afterEach(() => {
    container.remove();
  });

  function createRandom(seed) {
    let state = seed * 7919 + 17;
    return max => {
      state = (state * 48271) % 2147483647;
      return state % max;
    };
  }

  function createStore() {
    let value = 0;
    const listeners = new Set();
    return {
      getValue: () => value,
      subscribe(listener) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      change() {
        value++;
        Array.from(listeners).forEach(listener => listener());
      },
    };
  }

  function createComponents(store, setters) {
    // Some libraries pass the same function each time, and others a new one.
    const useStore = isSameFunction =>
      React.useSyncExternalStore(
        store.subscribe,
        isSameFunction ? store.getValue : () => store.getValue(),
      );
    const StepContext = React.createContext(0);
    const Reader = ({isSame}) => <b>{useStore(isSame)}</b>;
    return {
      StepContext,
      Reader,
      MemoReader: React.memo(Reader),
      ForwardReader: React.forwardRef(({isSame}, ref) => (
        <b ref={ref}>{useStore(isSame)}</b>
      )),
      ReaderAround: ({isSame, step, children}) => (
        <div title={step}>
          <b>{useStore(isSame)}</b>
          {children}
        </div>
      ),
      ReaderWithState: ({isSame}) => {
        const [count, setCount] = React.useState(0);
        React.useContext(StepContext);
        React.useEffect(() => {
          setters.add(setCount);
          return () => setters.delete(setCount);
        }, []);
        return <b title={count}>{useStore(isSame)}</b>;
      },
      // A render can stop after each of these.
      Slow: ({step}) => {
        Scheduler.log('Slow');
        return <i title={step} />;
      },
      WithLayoutEffect: () => {
        React.useLayoutEffect(() => {});
        return <i />;
      },
    };
  }

  // The same numbers make the same app, but some of it is only there in every other step.
  function createChildren(components, shape, step, depth) {
    const {
      StepContext,
      Reader,
      MemoReader,
      ForwardReader,
      ReaderAround,
      ReaderWithState,
      Slow,
      WithLayoutEffect,
    } = components;
    const createInside = () =>
      createChildren(components, shape, step, depth + 1);
    const createChild = key => {
      const isSame = shape(2) === 0;
      switch (depth < 4 ? shape(13) : shape(9)) {
        case 0:
          return <MemoReader key={key} isSame={isSame} />;
        case 1:
          return <ForwardReader key={key} isSame={isSame} ref={() => {}} />;
        case 2:
          return <ReaderWithState key={key} isSame={isSame} />;
        case 3:
          return <Slow key={key} step={step} />;
        case 4:
          return <WithLayoutEffect key={key} />;
        case 5:
          return <em key={key} title={step} />;
        case 9:
          return (
            <React.Suspense key={key} fallback="Loading">
              {createInside()}
            </React.Suspense>
          );
        case 10:
          return (
            <ReaderAround key={key} isSame={isSame} step={step}>
              {createInside()}
            </ReaderAround>
          );
        case 11:
          return (
            <StepContext key={key} value={step}>
              {createInside()}
            </StepContext>
          );
        case 12:
          return (
            <div key={key} title={shape(2) * step}>
              {createInside()}
            </div>
          );
        default:
          return <Reader key={key} isSame={isSame} />;
      }
    };
    return Array.from({length: 1 + shape(4)}, (_, i) => {
      const isAlwaysThere = shape(4) !== 0;
      const child = createChild(i);
      return isAlwaysThere || (step + i) % 2 === 0 ? child : null;
    });
  }

  async function testApp(seed) {
    const random = createRandom(seed);
    const changesInLayoutEffects = random(4) === 0;
    const store = createStore();
    const setters = new Set();
    const components = createComponents(store, setters);
    let changesInNextLayoutEffect = false;

    const getShownValues = () => {
      const readers = Array.from(container.querySelectorAll('b'));
      return Array.from(new Set(readers.map(node => node.textContent)));
    };
    const App = ({step}) => {
      React.useLayoutEffect(() => {
        expect(getShownValues().length).toBeLessThan(2);
        if (changesInNextLayoutEffect) {
          changesInNextLayoutEffect = false;
          store.change();
        }
      });
      const shape = createRandom(seed + 1000000);
      return <main>{createChildren(components, shape, step, 0)}</main>;
    };

    const errors = [];
    const root = ReactDOMClient.createRoot(container, {
      onUncaughtError: error => errors.push(error),
    });
    let step = 0;
    const startTransition = () => {
      step++;
      React.startTransition(() => root.render(<App step={step} />));
    };
    const finish = async () => {
      for (let i = 0; i < 2; i++) {
        Scheduler.unstable_flushAllWithoutAsserting();
        await waitForMicrotasks();
      }
      Scheduler.unstable_clearLog();
    };

    root.render(<App step={0} />);
    await finish();
    for (let i = 0; i < TRANSITIONS_PER_APP; i++) {
      startTransition();
      await waitForMicrotasks();
      for (let stops = random(5); stops > 0; stops--) {
        Scheduler.unstable_clearLog();
        Scheduler.unstable_flushNumberOfYields(1 + random(3));
        switch (random(6)) {
          case 0:
            store.change();
            break;
          case 1:
            store.change();
            // The transition gets to its commit first, and has to find out by itself.
            Scheduler.unstable_flushAllWithoutAsserting();
            break;
          case 2:
            ReactDOM.flushSync(store.change);
            break;
          case 3:
            if (setters.size > 0) {
              const all = Array.from(setters);
              ReactDOM.flushSync(() =>
                all[random(all.length)](count => count + 1),
              );
            }
            break;
          case 4:
            startTransition();
            break;
        }
        // Without this, the transition goes on before React handles the update.
        if (random(2) === 0) {
          await waitForMicrotasks();
        }
      }
      changesInNextLayoutEffect = changesInLayoutEffects && random(2) === 0;
      await finish();
      expect(errors).toEqual([]);
      const shown = getShownValues();
      expect(shown).toEqual(
        shown.length === 0 ? [] : [String(store.getValue())],
      );
    }
    ReactDOM.flushSync(() => root.unmount());
  }

  for (let seed = START; seed < START + SEEDS; seed++) {
    it(`never shows two values of a store (${seed})`, () => testApp(seed));
  }
});

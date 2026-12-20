/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @emails react-core
 */

'use strict';

// Every test asserts what the issue expects, so a failure means that the
// problem that was reported is there.

let React;
let ReactDOM;
let ReactDOMClient;
let ReactDOMServer;
let Scheduler;
let act;
let container;
let useState;
let useEffect;

const v8 = require('v8');
const vm = require('vm');
v8.setFlagsFromString('--expose_gc');
const collectGarbage = vm.runInNewContext('gc');
const {setImmediate: nextTask} = require('timers');

async function gc() {
  for (let i = 0; i < 5; i++) {
    await new Promise(resolve => nextTask(resolve));
    collectGarbage();
  }
}

describe('issues, part 2', () => {
  let timers = null;
  const realSetTimeout = global.setTimeout;
  const realClearTimeout = global.clearTimeout;

  function load() {
    jest.resetModules();
    React = require('react');
    ReactDOM = require('react-dom');
    ReactDOMClient = require('react-dom/client');
    ReactDOMServer = require('react-dom/server');
    Scheduler = require('scheduler');
    ({act} = require('internal-test-utils'));
    ({useState, useEffect} = React);
  }

  beforeEach(() => {
    load();
    container = document.createElement('div');
    document.body.appendChild(container);
  });

  afterEach(() => {
    global.setTimeout = realSetTimeout;
    global.clearTimeout = realClearTimeout;
    timers = null;
    container.remove();
    container = null;
    jest.restoreAllMocks();
  });

  // The component unmounts the root from its own effect.
  it('#26031 props of a root that a child unmounted', async () => {
    const refs = [];
    let root = ReactDOMClient.createRoot(container);
    function Child({unmount}) {
      useEffect(() => {
        Promise.resolve().then(unmount);
      }, [unmount]);
      return <i />;
    }
    function App({model}) {
      return <Child unmount={() => root.unmount()} />;
    }
    await (async () => {
      const model = {big: true};
      refs.push(new WeakRef(model));
      await act(() => root.render(<App model={model} />));
    })();
    root = null;
    expect(container.innerHTML).toBe('');
    await gc();
    expect(refs.map(ref => ref.deref() !== undefined)).toEqual([false]);
  });

  it('#26089 a root that was updated and unmounted', async () => {
    let root = ReactDOMClient.createRoot(container);
    class App extends React.Component {
      state = {text: 'default'};
      componentDidMount() {
        this.setState({text: 'click me'});
      }
      render() {
        return <div>{this.state.text}</div>;
      }
    }
    await act(() => root.render(<App />));
    expect(container.textContent).toBe('click me');
    const ref = new WeakRef(root._internalRoot);
    await act(() => root.unmount());
    root = null;
    await gc();
    expect(ref.deref()).toBe(undefined);
  });

  ['store', 'flushSync'].forEach(how => {
    it(`#37762 throttled commit next to another root (${how})`, async () => {
      // It warns about calling flushSync in an effect.
      jest.spyOn(console, 'error').mockImplementation(() => {});
      timers = [];
      global.setTimeout = fn => timers.push(fn);
      global.clearTimeout = id => {
        timers[id - 1] = null;
      };
      load();
      global.IS_REACT_ACT_ENVIRONMENT = false;
      let thrown = null;
      const seen = [];
      const observe = () => {
        if (seen[seen.length - 1] !== container.textContent) {
          seen.push(container.textContent);
        }
      };
      function runTimers() {
        for (let i = 0; i < timers.length; i++) {
          const fn = timers[i];
          timers[i] = null;
          try {
            if (fn) {
              fn();
            }
          } catch (error) {
            thrown = thrown || error;
          }
          observe();
        }
      }
      let value = 0;
      const listeners = new Set();
      const store = {
        get: () => value,
        set(next) {
          value = next;
          listeners.forEach(listener => listener());
        },
        subscribe(listener) {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
      };
      function Value({extra}) {
        return (
          <span>
            {React.useSyncExternalStore(store.subscribe, store.get)}
            {extra}
          </span>
        );
      }
      let resolveContent;
      const Lazy = React.lazy(
        () =>
          new Promise(resolve => {
            resolveContent = () => resolve({default: () => <b>content</b>});
          }),
      );
      function A({extra}) {
        return (
          <>
            <Value extra={extra} />
            <React.Suspense fallback="loading">
              <Lazy />
            </React.Suspense>
          </>
        );
      }
      const containerB = document.createElement('div');
      const rootA = ReactDOMClient.createRoot(container);
      const rootB = ReactDOMClient.createRoot(containerB);
      function Writer() {
        useEffect(() => {
          queueMicrotask(observe);
          if (how === 'store') {
            store.set(1);
          } else {
            ReactDOM.flushSync(() => rootA.render(<A extra="!" />));
            observe();
          }
        }, []);
        return 'b';
      }
      const microtasks = () => new Promise(resolve => queueMicrotask(resolve));
      rootA.render(<A />);
      await microtasks();
      Scheduler.unstable_flushAllWithoutAsserting();
      expect(container.textContent).toBe('0loading');
      resolveContent();
      for (let i = 0; i < 5; i++) {
        await microtasks();
      }
      Scheduler.unstable_flushAllWithoutAsserting();
      expect(container.textContent).toBe('0loading');
      expect(timers.filter(Boolean).length).toBe(1);
      rootB.render(<Writer />);
      await microtasks();
      Scheduler.unstable_flushUntilNextPaint();
      runTimers();
      for (let round = 0; round < 5; round++) {
        await microtasks();
        Scheduler.unstable_advanceTime(400);
        Scheduler.unstable_flushAllWithoutAsserting();
        observe();
        runTimers();
      }
      expect(container.textContent).toBe(
        how === 'store' ? '1content' : '0!content',
      );
      expect(thrown).toBe(null);
    });
  });

  it('#37655 suspending twice with use()', async () => {
    const consoleError = jest
      .spyOn(console, 'error')
      .mockImplementation(() => {});
    const contexts = ['a', 'b', 'c', 'd', 'e'].map(v => React.createContext(v));
    const userPromise = Promise.resolve('user');
    const companyPromise = Promise.resolve('company');
    function Page() {
      React.useContext(contexts[0]);
      React.useContext(contexts[1]);
      React.useContext(contexts[2]);
      React.use(userPromise);
      React.useContext(contexts[3]);
      React.use(companyPromise);
      React.useContext(contexts[4]);
      const [n, setN] = useState(0);
      useEffect(() => {
        setN(1);
      }, []);
      return <div>{n}</div>;
    }
    const root = ReactDOMClient.createRoot(container);
    await act(() =>
      root.render(
        <React.Suspense fallback="loading">
          <Page />
        </React.Suspense>,
      ),
    );
    expect(container.textContent).toBe('1');
    expect(consoleError.mock.calls.map(call => String(call[0]))).toEqual([]);
  });

  ['Suspense', 'Activity'].forEach(type => {
    [false, true].forEach(rerendered => {
      it(`#38478 events in a hydrated ${type}${rerendered ? ', after an update' : ''}`, async () => {
        let clicks = 0;
        let update;
        const Boundary = React[type];
        function App() {
          const [, setN] = useState(0);
          update = () => setN(n => n + 1);
          return (
            <button onClick={() => clicks++}>
              <Boundary>Submit</Boundary>
            </button>
          );
        }
        container.innerHTML = ReactDOMServer.renderToString(<App />);
        await act(() => ReactDOMClient.hydrateRoot(container, <App />));
        const button = container.querySelector('button');
        const text = Array.from(button.childNodes).find(n => n.nodeType === 3);
        const font = document.createElement('font');
        font.textContent = 'Soumettre';
        button.replaceChild(font, text);
        if (rerendered) {
          await act(() => update());
        }
        for (let i = 0; i < 2; i++) {
          await act(() =>
            font.dispatchEvent(new MouseEvent('click', {bubbles: true})),
          );
        }
        expect(clicks).toBe(2);
      });
    });
  });

  ['none', 'changes'].forEach(provider => {
    it(`#38696 many memo leaves in a deep tree (provider: ${provider})`, async () => {
      const Ctx = React.createContext(0);
      const Leaf = React.memo(() => null);
      function Level({n}) {
        if (n === 0) {
          return null;
        }
        return (
          <>
            {[1, 2, 3, 4, 5].map(i => (
              <Leaf key={i} />
            ))}
            <Level n={n - 1} />
          </>
        );
      }
      let update;
      function App() {
        const [v, setV] = useState(0);
        update = () => setV(n => n + 1);
        return (
          <Ctx.Provider value={provider === 'changes' ? v : 0}>
            <Level n={200} />
          </Ctx.Provider>
        );
      }
      const root = ReactDOMClient.createRoot(container);
      await act(() => root.render(<App />));
      const times = [];
      for (let i = 0; i < 200; i++) {
        const start = performance.now();
        ReactDOM.flushSync(() => update());
        times.push(performance.now() - start);
      }
      times.sort((a, b) => a - b);
      throw new Error('median ms: ' + times[100].toFixed(2));
    });
  });
});

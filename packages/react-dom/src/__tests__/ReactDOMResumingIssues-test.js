/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @emails react-core
 */

'use strict';

let React;
let ReactDOMClient;
let Scheduler;
let container;
let Suspense;

describe('ReactDOMResumingIssues', () => {
  beforeEach(() => {
    jest.resetModules();
    React = require('react');
    ReactDOMClient = require('react-dom/client');
    Scheduler = require('scheduler');
    Suspense = React.Suspense;
    container = document.createElement('div');
    document.body.appendChild(container);
  });

  afterEach(() => {
    document.body.removeChild(container);
  });

  async function settle(rounds = 20) {
    for (let i = 0; i < rounds; i++) {
      for (let j = 0; j < 5; j++) {
        await null;
      }
      Scheduler.unstable_flushNumberOfYields(1000);
      Scheduler.unstable_advanceTime(100);
      jest.advanceTimersByTime(100);
    }
    Scheduler.unstable_clearLog();
  }

  // Without this, what it waits for commits right away.
  // @gate alwaysThrottleRetries
  it('#37762: a throttled commit that flushes effects which update its root', async () => {
    let value = 0;
    const listeners = new Set();
    function Value() {
      return React.useSyncExternalStore(
        l => {
          listeners.add(l);
          return () => listeners.delete(l);
        },
        () => value,
      );
    }
    let resolve;
    const Lazy = React.lazy(() => new Promise(r => (resolve = r)));
    function Writer() {
      React.useEffect(() => {
        value = 1;
        listeners.forEach(l => l());
      }, []);
      return 'b';
    }
    const containerB = document.createElement('div');
    const rootA = ReactDOMClient.createRoot(container);
    const rootB = ReactDOMClient.createRoot(containerB);
    rootA.render(
      <>
        <Value />
        <Suspense fallback="loading">
          <Lazy />
        </Suspense>
      </>,
    );
    await null;
    Scheduler.unstable_flushAllWithoutAsserting();
    resolve({default: () => 'content'});
    for (let i = 0; i < 5; i++) {
      await null;
    }
    Scheduler.unstable_flushAllWithoutAsserting();
    expect(container.textContent).toBe('0loading');
    rootB.render(<Writer />);
    await null;
    Scheduler.unstable_flushUntilNextPaint();
    jest.advanceTimersByTime(400);
    await settle();
    expect(container.textContent).toBe('1content');
  });

  // Without this, what it waits for commits right away.
  // @gate alwaysThrottleRetries
  it('#37762: the update is above the boundary', async () => {
    let value = 0;
    const listeners = new Set();
    let resolve;
    const Lazy = React.lazy(() => new Promise(r => (resolve = r)));
    let setCount;
    const seen = [];
    function App() {
      const v = React.useSyncExternalStore(
        l => {
          listeners.add(l);
          return () => listeners.delete(l);
        },
        () => value,
      );
      const [count, _setCount] = React.useState(0);
      setCount = _setCount;
      React.useLayoutEffect(() => {
        seen.push(v + ' ' + count);
      });
      return (
        <>
          {v + ' ' + count + ' '}
          <Suspense fallback="loading">
            <Lazy />
          </Suspense>
        </>
      );
    }
    function Writer() {
      React.useEffect(() => {
        value = 1;
        // Both are in the same render.
        setCount(1);
        listeners.forEach(l => l());
      }, []);
      return 'b';
    }
    const containerB = document.createElement('div');
    const rootA = ReactDOMClient.createRoot(container);
    const rootB = ReactDOMClient.createRoot(containerB);
    rootA.render(<App />);
    await null;
    Scheduler.unstable_flushAllWithoutAsserting();
    resolve({default: () => 'content'});
    for (let i = 0; i < 5; i++) {
      await null;
    }
    Scheduler.unstable_flushAllWithoutAsserting();
    expect(container.textContent).toBe('0 0 loading');
    rootB.render(<Writer />);
    await null;
    Scheduler.unstable_flushUntilNextPaint();
    const mutations = [];
    const observer = new MutationObserver(() => {});
    observer.observe(container, {
      childList: true,
      characterData: true,
      subtree: true,
      characterDataOldValue: true,
    });
    jest.advanceTimersByTime(400);
    observer.takeRecords().forEach(r => mutations.push(r.oldValue));
    const right = container.textContent;
    await settle();
    expect({right, end: container.textContent, seen, mutations}).toEqual({
      right: expect.stringMatching(/^1 /),
      end: '1 1 content',
      seen: expect.arrayContaining(['0 0', '1 1']),
      mutations: expect.anything(),
    });
  });

  async function flush() {
    for (let i = 0; i < 5; i++) {
      await null;
    }
    Scheduler.unstable_flushAllWithoutAsserting();
    for (let i = 0; i < 5; i++) {
      await null;
    }
    Scheduler.unstable_flushAllWithoutAsserting();
  }

  // Calls something with the priority of a click.
  function click(callback) {
    container.addEventListener('click', callback, {once: true});
    container.click();
  }

  it('#37967: an update to the same value does not undo one that was made during render', async () => {
    let setValue;
    function Child({flag}) {
      const [value, _setValue] = React.useState(flag);
      const [prevFlag, setPrevFlag] = React.useState(flag);
      setValue = _setValue;
      if (flag !== prevFlag) {
        setPrevFlag(flag);
        setValue(flag);
      }
      return String(value);
    }
    const root = ReactDOMClient.createRoot(container);
    root.render(<Child flag={true} />);
    await flush();

    // The same value, at a higher priority than the update after it.
    click(() => setValue(true));
    root.render(<Child flag={false} />);
    await flush();
    expect(container.textContent).toBe('false');

    // The same value, at a lower priority than the update after it.
    root.render(<Child flag={true} />);
    await flush();
    setValue(true);
    click(() => root.render(<Child flag={false} />));
    await flush();
    expect(container.textContent).toBe('false');
  });

  it('#38408: an update that changes nothing does not undo one that was made during render', async () => {
    let setMessage;
    function Form({response}) {
      const [message, _setMessage] = React.useState('');
      const [seen, setSeen] = React.useState(0);
      setMessage = _setMessage;
      if (response !== seen) {
        setSeen(response);
        setMessage('Required');
      }
      return message;
    }
    const root = ReactDOMClient.createRoot(container);
    root.render(<Form response={0} />);
    await flush();

    click(() => setMessage(current => current));
    React.startTransition(() => root.render(<Form response={1} />));
    await flush();
    expect(container.textContent).toBe('Required');
  });

  [1, 2, 3, 4, 5].forEach(count => {
    it(`#37556: ${count} boundaries that wait for data do not render in a loop`, async () => {
      const entries = Array.from({length: count}, () => {
        const entry = {isReady: false};
        entry.promise = new Promise(resolve => {
          entry.resolve = () => {
            entry.isReady = true;
            resolve();
          };
        });
        return entry;
      });
      let attempts = 0;
      function Tile({entry}) {
        if (!entry.isReady) {
          attempts++;
          if (attempts > 100) {
            // Stop, because otherwise the test would never end.
            return 'Endless loop';
          }
          throw entry.promise;
        }
        return 'ready ';
      }
      function App() {
        const [, update] = React.useState(0);
        React.useEffect(() => update(1), []);
        return entries.map((entry, index) => (
          <Suspense key={index} fallback="loading ">
            <Tile entry={entry} />
          </Suspense>
        ));
      }
      const root = ReactDOMClient.createRoot(container);
      root.render(<App />);
      await settle();
      expect(container.textContent).toBe('loading '.repeat(count));
      expect(attempts).toBeLessThan(count * 5);

      entries.forEach(entry => entry.resolve());
      await settle();
      expect(container.textContent).toBe('ready '.repeat(count));
    });
  });

  // There are only four lanes for retries. With one of these numbers, the last retry
  // has the same one as the earlier attempt.
  // Without this, what it waits for commits right away.
  // @gate alwaysThrottleRetries
  it.each([0, 1, 2, 3])(
    '#38396: a promise from an earlier attempt resolves while a finished retry waits, after %i others',
    async count => {
      function createData() {
        const data = {isReady: false};
        data.promise = new Promise(resolve => {
          data.resolve = () => {
            data.isReady = true;
            resolve();
          };
        });
        return data;
      }
      function Read({data, children}) {
        if (!data.isReady) {
          throw data.promise;
        }
        return children;
      }
      function App({rows}) {
        return rows.map(([id, ...data]) => (
          <Suspense key={id} fallback="loading ">
            <Read data={data[0]}>
              <Read data={data[1] || data[0]}>{id + ' '}</Read>
            </Read>
          </Suspense>
        ));
      }
      const errors = [];
      const root = ReactDOMClient.createRoot(container, {
        onUncaughtError: error => errors.push(error),
      });
      const first = createData();
      const second = createData();

      // The retry of this boundary waits for something else, and then nobody is
      // interested in that anymore.
      root.render(<App rows={[['a', first, second]]} />);
      await settle();
      first.resolve();
      await settle();
      root.render(<App rows={[]} />);
      await settle();

      for (let i = 0; i < count; i++) {
        const data = createData();
        root.render(<App rows={[['b' + i, data]]} />);
        await settle();
        data.resolve();
        await settle();
        expect(container.textContent).toBe('b' + i + ' ');
      }

      const last = createData();
      root.render(<App rows={[['c', last]]} />);
      await flush();
      expect(container.textContent).toBe('loading ');
      last.resolve();
      await flush();
      // It's ready, but the fallback was only just shown.
      expect(container.textContent).toBe('loading ');
      second.resolve();
      await flush();
      await settle();
      expect(container.textContent).toBe('c ');
      expect(errors).toEqual([]);
    },
  );

  it('#24634: siblings that throw while something else updates show the error', async () => {
    let attempts = 0;
    let updateOverlay;
    let errors = 0;
    class ErrorBoundary extends React.Component {
      state = {error: null};
      static getDerivedStateFromError(error) {
        return {error};
      }
      render() {
        return this.state.error === null ? this.props.children : 'Error';
      }
    }
    function Overlay({children}) {
      const [count, setCount] = React.useState(0);
      updateOverlay = setCount;
      return [children, count];
    }
    function Row() {
      attempts++;
      Scheduler.unstable_advanceTime(1);
      // Like an overlay for errors that listens to all of them.
      if (attempts < 5000) {
        Promise.resolve().then(() => updateOverlay(++errors));
      }
      throw new Error('Row');
    }
    const root = ReactDOMClient.createRoot(container, {onCaughtError() {}});
    const rows = Array.from({length: 50}, (_, i) => <Row key={i} />);
    root.render(<Overlay />);
    await flush();
    React.startTransition(() =>
      root.render(
        <Overlay>
          <ErrorBoundary>
            <Suspense fallback="loading">{rows}</Suspense>
          </ErrorBoundary>
        </Overlay>,
      ),
    );
    await settle(50);
    expect(container.textContent).toMatch(/^Error/);
    expect(attempts).toBeLessThan(1000);
  });

  ['startTransition', 'urgent'].forEach(priority => {
    it(`#26886: shows a promise at the root once it resolves (${priority})`, async () => {
      let resolve;
      const promise = new Promise(r => (resolve = r));
      const errors = [];
      const root = ReactDOMClient.createRoot(container, {
        onUncaughtError: error => errors.push(error),
      });
      const render = () => root.render(promise);
      if (priority === 'urgent') {
        render();
      } else {
        React.startTransition(render);
      }
      await settle();
      expect(container.textContent).toBe('');
      resolve(<h1>hi</h1>);
      await settle();
      expect(errors).toEqual([]);
      expect(container.textContent).toBe('hi');
    });
  });

  it('#29855: use() with a deferred value that changes twice in one act()', async () => {
    const {act} = require('internal-test-utils');
    const cache = new Map();
    function load(key) {
      if (!cache.has(key)) {
        cache.set(
          key,
          new Promise(r => setTimeout(() => r('data ' + key), 10)),
        );
      }
      return cache.get(key);
    }
    let attempts = 0;
    function Content({value}) {
      attempts++;
      return React.use(load(value));
    }
    let setValue;
    function App() {
      const [value, _setValue] = React.useState('');
      setValue = _setValue;
      const deferred = React.useDeferredValue(value);
      return (
        <Suspense fallback="loading">
          <Content value={deferred} />
        </Suspense>
      );
    }
    const root = ReactDOMClient.createRoot(container);
    await act(() => root.render(<App />));
    expect(container.textContent).toBe('data ');
    attempts = 0;
    await act(async () => {
      setValue('a');
      await null;
      setValue('ab');
    });
    expect(container.textContent).toBe('data ab');
    expect(attempts).toBeLessThan(20);
  });

  ['use', 'throw'].forEach(kind => {
    it(`#31566: loads the data of siblings if an effect of the parent updates (${kind})`, async () => {
      const cache = new Map();
      function Content({name}) {
        if (!cache.has(name)) {
          cache.set(name, new Promise(() => {}));
        }
        const promise = cache.get(name);
        if (kind === 'use') {
          React.use(promise);
        }
        throw promise;
      }
      function App() {
        const [, setCount] = React.useState(0);
        React.useEffect(() => setCount(1), []);
        return (
          <Suspense fallback="loading">
            <Content name="a" />
            <Content name="b" />
            <Content name="c" />
          </Suspense>
        );
      }
      const root = ReactDOMClient.createRoot(container);
      root.render(<App />);
      await settle();
      expect(container.textContent).toBe('loading');
      expect(Array.from(cache.keys())).toEqual(['a', 'b', 'c']);
    });
  });

  it('#29235, #27573: nested lazy components render once', async () => {
    const renders = [];
    const loads = [];
    function createLazy(depth) {
      const Child = depth > 0 ? createLazy(depth - 1) : null;
      const Component = () => {
        renders.push(depth);
        return (
          <div>
            {depth}
            {Child !== null ? (
              <Suspense fallback="Loading">
                <Child />
              </Suspense>
            ) : null}
          </div>
        );
      };
      return React.lazy(
        () =>
          new Promise(resolve =>
            loads.push(() => resolve({default: Component})),
          ),
      );
    }
    const Lazy = createLazy(3);
    const root = ReactDOMClient.createRoot(container);
    root.render(
      <Suspense fallback="Loading">
        <Lazy />
      </Suspense>,
    );
    await settle();
    while (loads.length > 0) {
      // The next one loads before this one is shown, because React waits a bit.
      loads.shift()();
      await settle(1);
    }
    await settle();
    expect(container.textContent).toBe('3210');
    expect(renders).toEqual([3, 2, 1, 0]);
  });
});

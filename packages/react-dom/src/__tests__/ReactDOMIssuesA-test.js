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
let ReactDOM;
let ReactDOMClient;
let ReactDOMServer;
let Scheduler;
let container;
let Suspense;

describe('ReactDOMIssuesA', () => {
  beforeEach(() => {
    jest.resetModules();
    React = require('react');
    ReactDOM = require('react-dom');
    ReactDOMClient = require('react-dom/client');
    ReactDOMServer = require('react-dom/server');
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

  it('#37682: hydration that suspends does not start over in a loop', async () => {
    let resolve;
    let isServer = true;
    let renders = 0;
    const Real = () => <i>real</i>;
    const Lazy = React.lazy(() => new Promise(r => (resolve = r)));
    function App() {
      if (++renders > 200) {
        throw new Error('Loop');
      }
      const v = React.useDeferredValue('value', 'value');
      return (
        <div>
          <span>{v}</span>
          {isServer ? <Real /> : <Lazy />}
        </div>
      );
    }
    container.innerHTML = ReactDOMServer.renderToString(<App />);
    isServer = false;
    renders = 0;
    React.startTransition(() => {
      ReactDOMClient.hydrateRoot(container, <App />);
    });
    await settle();
    expect(renders).toBeLessThan(10);
    resolve({default: Real});
    await settle();
    expect(renders).toBeLessThan(10);
  });

  it('#38398, #36594: a dehydrated boundary sees a context change', async () => {
    const Route = React.createContext('a');
    function Page() {
      return React.useContext(Route) === 'a' ? <p>page a</p> : <b>page b</b>;
    }
    function Badge() {
      const [count, setCount] = React.useState(0);
      React.useLayoutEffect(() => setCount(1), []);
      return <span>{count}</span>;
    }
    const shell = (
      <header>
        <Suspense fallback={null}>
          <Page />
        </Suspense>
        <Badge />
      </header>
    );
    function Router() {
      const [route, setRoute] = React.useState('a');
      React.useLayoutEffect(() => setRoute('b'), []);
      return <Route.Provider value={route}>{shell}</Route.Provider>;
    }
    container.innerHTML = ReactDOMServer.renderToString(<Router />);
    const errors = [];
    ReactDOMClient.hydrateRoot(container, <Router />, {
      onRecoverableError: error => errors.push(error.message.split('\n')[0]),
    });
    await settle();
    expect(container.textContent).toBe('page b1');
    expect(errors).toEqual([]);
  });

  it('#37809: recovers from an error if the retry has to hydrate', async () => {
    class ErrorBoundary extends React.Component {
      state = {error: null};
      static getDerivedStateFromError(error) {
        return {error};
      }
      render() {
        return this.state.error
          ? `Something went wrong: ${this.state.error.message}`
          : this.props.children;
      }
    }
    let setTheme;
    function Row({items, index}) {
      if (index >= items.length) {
        throw new Error(`index ${index} of ${items.length}`);
      }
      return items[index];
    }
    function List() {
      const [items, setItems] = React.useState(['a']);
      const [index, setIndex] = React.useState(0);
      React.useEffect(() => {
        React.startTransition(() => {
          setItems(['a', 'b', 'c']);
          setTheme('dark');
        });
        setIndex(2);
      }, []);
      return (
        <ErrorBoundary>
          <Row items={items} index={index} />
        </ErrorBoundary>
      );
    }
    const Theme = ({theme}) => <span>{`theme:${theme}`}</span>;
    function Sidebar() {
      const [theme, set] = React.useState('light');
      setTheme = set;
      return (
        <Suspense fallback="Loading...">
          <Theme theme={theme} />
        </Suspense>
      );
    }
    const App = () => (
      <>
        <List />|<Sidebar />
      </>
    );
    container.innerHTML = ReactDOMServer.renderToString(<App />);
    ReactDOMClient.hydrateRoot(container, <App />, {
      onCaughtError() {},
      onRecoverableError() {},
    });
    await settle();
    expect(container.textContent).toBe('c|theme:dark');
  });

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

  it('#29922 (second case): setState in a constructor while hydrating', async () => {
    let renders = 0;
    let isServer = true;
    class CmpWithSetState extends React.Component {
      constructor(props) {
        super(props);
        this.state = {};
        if (!isServer) {
          setTimeout(() => {
            this.setState({foo: 'bar'});
          }, 25);
        }
      }
      render() {
        renders++;
        return <p>CmpWithSetState</p>;
      }
    }
    function Slow() {
      if (!isServer) {
        Scheduler.log('Slow');
        Scheduler.unstable_advanceTime(30);
        jest.advanceTimersByTime(30);
      }
      return 'x';
    }
    const app = (
      <Suspense>
        <CmpWithSetState />
        <Slow />
        <Slow />
      </Suspense>
    );
    container.innerHTML = ReactDOMServer.renderToString(app);
    isServer = false;
    renders = 0;
    ReactDOMClient.hydrateRoot(container, app);
    const original = console.error;
    console.error = () => {};
    for (let i = 0; i < 60; i++) {
      await null;
      Scheduler.unstable_flushNumberOfYields(1);
      Scheduler.unstable_clearLog();
    }
    console.error = original;
    expect(renders).toBeLessThan(5);
  });

  it('#35966: a transition in popstate that suspends does not show the fallback', async () => {
    const cache = new Map([['a', Object.assign(Promise.resolve('a'), {status: 'fulfilled', value: 'a'})]]);
    let resolve;
    cache.set('b', new Promise(r => (resolve = () => r('b'))));
    let setPage;
    function Page({page}) {
      return React.use(cache.get(page));
    }
    function App() {
      const [page, _setPage] = React.useState('a');
      setPage = _setPage;
      return (
        <Suspense fallback="loading">
          <Page page={page} />
        </Suspense>
      );
    }
    ReactDOMClient.createRoot(container).render(<App />);
    await settle();
    expect(container.textContent).toBe('a');
    const onPopState = () => {
      React.startTransition(() => setPage('b'));
    };
    window.addEventListener('popstate', onPopState);
    const event = new Event('popstate');
    const previous = Object.getOwnPropertyDescriptor(window, 'event');
    Object.defineProperty(window, 'event', {configurable: true, get: () => event});
    window.dispatchEvent(event);
    await null;
    await null;
    if (previous) {
      Object.defineProperty(window, 'event', previous);
    } else {
      delete window.event;
    }
    window.removeEventListener('popstate', onPopState);
    await settle();
    const text = Array.from(container.childNodes)
      .filter(n => !n.style || n.style.display !== 'none')
      .map(n => n.textContent)
      .join('');
    expect(text).toBe('a');
    resolve();
    await settle();
    expect(container.textContent).toBe('b');
  });

  it('#38389: a portal whose child settles while it mounts', async () => {
    const Theme = React.createContext('default');
    const Outside = () => String(React.useContext(Theme));
    let setLate;
    const portal = document.createElement('div');
    function App() {
      const [late, _setLate] = React.useState(null);
      setLate = _setLate;
      return (
        <>
          <Theme.Provider value="outer">
            <Theme.Provider value="inner">
              {late && ReactDOM.createPortal(late, portal)}
            </Theme.Provider>
          </Theme.Provider>
          <Outside />
        </>
      );
    }
    const errors = [];
    ReactDOMClient.createRoot(container, {
      onRecoverableError: e => errors.push(e.message),
    }).render(<App />);
    await settle();
    const original = console.error;
    console.error = () => {};
    React.startTransition(() => setLate(Promise.resolve(<b>content</b>)));
    await settle();
    console.error = original;
    expect(errors).toEqual([]);
    expect(portal.textContent).toBe('content');
    expect(container.textContent).toBe('default');
  });
});

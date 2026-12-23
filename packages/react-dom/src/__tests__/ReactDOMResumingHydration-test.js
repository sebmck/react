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
let act;
let assertLog;
let waitFor;
let waitForAll;
let waitForPaint;
let container;

describe('ReactDOMResumingHydration', () => {
  beforeEach(() => {
    jest.resetModules();
    React = require('react');
    ReactDOM = require('react-dom');
    ReactDOMClient = require('react-dom/client');
    ReactDOMServer = require('react-dom/server');
    Scheduler = require('scheduler');
    ({
      act,
      assertLog,
      waitFor,
      waitForAll,
      waitForPaint,
    } = require('internal-test-utils'));
    container = document.createElement('div');
    document.body.appendChild(container);
  });

  afterEach(() => {
    document.body.removeChild(container);
  });

  it('shows new content before a paint if a click updates a boundary that is not hydrated', async () => {
    const data = Promise.resolve();
    function Child({count}) {
      Scheduler.log('Child ' + count);
      React.use(data);
      return <p>{count}</p>;
    }
    function App() {
      const [count, setCount] = React.useState(0);
      Scheduler.log('App ' + count);
      return (
        <>
          <button onClick={() => setCount(count + 1)}>{count}</button>
          <React.Suspense fallback={<i>loading</i>}>
            <Child count={count} />
          </React.Suspense>
        </>
      );
    }
    container.innerHTML = '<button>0</button><!--$--><p>0</p><!--/$-->';
    React.startTransition(() => {
      ReactDOMClient.hydrateRoot(container, <App />);
    });
    await waitForPaint(['App 0']);
    container
      .querySelector('button')
      .dispatchEvent(new MouseEvent('click', {bubbles: true}));
    // Only microtasks. The Scheduler doesn't run before the browser can paint.
    for (let i = 0; i < 10; i++) {
      await null;
    }
    Scheduler.unstable_clearLog();
    expect(container.textContent).toBe('11');
    expect(container.querySelector('p').textContent).toBe('1');
    expect(container.querySelector('i')).toBe(null);
    await act(() => {});
    Scheduler.unstable_clearLog();
  });

  it.each(['Suspense', 'Activity'])(
    'hydrates %s although something interrupts it all the time',
    async kind => {
      const Boundary = React[kind];
      let setFrame;
      let didHydrate = false;
      function Animation() {
        const [frame, _setFrame] = React.useState(0);
        setFrame = _setFrame;
        return <b>{frame}</b>;
      }
      function Row({name}) {
        Scheduler.unstable_advanceTime(10);
        Scheduler.log(name);
        return <i>{name}</i>;
      }
      function Page() {
        React.useEffect(() => {
          didHydrate = true;
        }, []);
        return ['A', 'B', 'C'].map(name => <Row key={name} name={name} />);
      }
      function App() {
        return (
          <>
            <Animation />
            <Boundary>
              <Page />
            </Boundary>
            <Boundary>
              <Row name="D" />
            </Boundary>
          </>
        );
      }
      container.innerHTML = ReactDOMServer.renderToString(<App />);
      Scheduler.unstable_clearLog();
      const row = container.querySelector('i');
      ReactDOMClient.hydrateRoot(container, <App />);

      let frame = 0;
      const interrupt = () => ReactDOM.flushSync(() => setFrame(++frame));
      // It starts over each time.
      await waitFor(['A', 'B']);
      interrupt();
      await waitFor(['A', 'B']);
      interrupt();
      expect(didHydrate).toBe(false);

      Scheduler.unstable_advanceTime(5000);
      // It still pauses before the next one.
      await waitFor(['A'], {additionalLogsAfterAttemptingToYield: ['B', 'C']});
      interrupt();
      await waitForAll(['D']);
      expect(didHydrate).toBe(true);
      expect(container.querySelector('i')).toBe(row);
      expect(container.querySelector('b').textContent).toBe('3');
    },
  );

  it.each(['waits for data', 'throws', 'gets a click', 'arrives later'])(
    'hydrates a boundary that %s while something interrupts it all the time',
    async kind => {
      let resolve;
      const data = new Promise(r => (resolve = r));
      let isClient = false;
      let setFrame;
      let didHydrate = false;
      const errors = [];
      function Animation() {
        const [frame, _setFrame] = React.useState(0);
        setFrame = _setFrame;
        return <b>{frame}</b>;
      }
      function Row({name}) {
        const [count, setCount] = React.useState(0);
        const isHydrating = React.useSyncExternalStore(
          () => () => {},
          () => false,
          () => true,
        );
        Scheduler.unstable_advanceTime(10);
        Scheduler.log(name);
        if (isClient && name === 'B') {
          if (kind === 'waits for data') {
            React.use(data);
          } else if (kind === 'throws' && isHydrating) {
            throw new Error('Only while it hydrates');
          }
        }
        return <i onClick={() => setCount(count + 1)}>{name + count}</i>;
      }
      function Page() {
        React.useEffect(() => {
          didHydrate = true;
        }, []);
        return ['A', 'B', 'C'].map(name => <Row key={name} name={name} />);
      }
      const app = (
        <>
          <Animation />
          <React.Suspense fallback={<u>loading</u>}>
            <Page />
          </React.Suspense>
        </>
      );
      container.innerHTML = ReactDOMServer.renderToString(app);
      Scheduler.unstable_clearLog();
      const rows = Array.from(container.querySelectorAll('i'));
      const start = Array.from(container.childNodes).find(
        node => node.data === '$',
      );
      if (kind === 'arrives later') {
        start.data = '$?';
        rows.forEach(row => row.remove());
      }
      isClient = true;
      ReactDOMClient.hydrateRoot(container, app, {
        onRecoverableError: error => errors.push(error.message),
      });

      const runFrames = async count => {
        for (let i = 0; i < count; i++) {
          await null;
          Scheduler.unstable_flushNumberOfYields(2);
          Scheduler.unstable_clearLog();
          Scheduler.unstable_advanceTime(100);
          ReactDOM.flushSync(() => setFrame(frame => frame + 1));
          Scheduler.unstable_clearLog();
        }
      };
      await runFrames(20);
      if (kind === 'arrives later') {
        start.data = '$';
        const end = start.nextSibling;
        rows.forEach(row => end.before(row));
        start._reactRetry();
      }
      await runFrames(10);
      expect(didHydrate).toBe(false);
      if (kind === 'gets a click') {
        // That hydrates it right away.
        rows[1].click();
        for (let i = 0; i < 10; i++) {
          await null;
        }
        Scheduler.unstable_clearLog();
        expect(rows[1].textContent).toBe('B1');
        expect(didHydrate).toBe(true);
      }
      await runFrames(60);
      resolve();
      await runFrames(60);
      expect(didHydrate).toBe(true);
      expect(errors.length).toBe(kind === 'throws' ? 1 : 0);
      const nextRows = Array.from(container.querySelectorAll('i'));
      expect(nextRows.length).toBe(3);
      if (kind !== 'throws') {
        expect(new Set(nextRows)).toEqual(new Set(rows));
      }
      expect(container.querySelector('u')).toBe(null);
      await act(() => nextRows[2].click());
      Scheduler.unstable_clearLog();
      expect(nextRows[2].textContent).toMatch(/1$/);
    },
  );

  it.each(['nothing', 'a context', 'a click'])(
    'keeps the boundaries that hydrated before an interruption, unless %s changed them',
    async change => {
      const Context = React.createContext('light');
      let setTheme;
      let setFrame;
      function Animation() {
        const [frame, _setFrame] = React.useState(0);
        setFrame = _setFrame;
        return <b>{frame}</b>;
      }
      function Row({name}) {
        const id = React.useId();
        const theme = React.useContext(Context);
        const [count, setCount] = React.useState(0);
        Scheduler.log(name + theme);
        return (
          <button id={id} onClick={() => setCount(count + 1)}>
            {name + theme + count}
          </button>
        );
      }
      const boundaries = ['A', 'B', 'C'].map(name => (
        <React.Suspense key={name}>
          <p>
            <Row name={name} />
          </p>
          <Row name={name.toLowerCase()} />
        </React.Suspense>
      ));
      function App() {
        const [theme, _setTheme] = React.useState('light');
        setTheme = _setTheme;
        return (
          <Context value={theme}>
            <Animation />
            {boundaries}
          </Context>
        );
      }
      const errors = [];
      container.innerHTML = ReactDOMServer.renderToString(<App />);
      Scheduler.unstable_clearLog();
      const buttons = Array.from(container.querySelectorAll('button'));
      const ids = buttons.map(button => button.id);
      ReactDOMClient.hydrateRoot(container, <App />, {
        onRecoverableError: error => errors.push(error.message),
      });

      await waitFor(['Alight', 'alight', 'Blight']);
      if (change === 'nothing') {
        ReactDOM.flushSync(() => setFrame(1));
        // B was in the middle of it, so it starts over. A doesn't.
        await waitForAll(['Blight', 'blight', 'Clight', 'clight']);
      } else if (change === 'a context') {
        React.startTransition(() => setTheme('dark'));
        await act(() => {});
        Scheduler.unstable_clearLog();
        const text = Array.from(
          container.querySelectorAll('button'),
          button => button.textContent,
        );
        expect(text).toEqual(
          ['A', 'a', 'B', 'b', 'C', 'c'].map(name => name + 'dark0'),
        );
      } else {
        await act(() => buttons[0].click());
        Scheduler.unstable_clearLog();
        expect(buttons[0].textContent).toBe('Alight1');
      }
      expect(errors).toEqual([]);
      const nextButtons = Array.from(container.querySelectorAll('button'));
      expect(nextButtons).toEqual(buttons);
      expect(nextButtons.map(button => button.id)).toEqual(ids);
      await act(() => buttons[3].click());
      Scheduler.unstable_clearLog();
      expect(buttons[3].textContent).toMatch(/^b.*1$/);
    },
  );

  it.each([
    ['Suspense', 'Suspense'],
    ['Suspense', 'Activity'],
    ['Activity', 'Suspense'],
    ['Activity', 'Activity'],
  ])(
    'keeps %s with %s in it if that hydrated before an interruption',
    async (outer, inner) => {
      const Outer = React[outer];
      const Inner = React[inner];
      const Context = React.createContext('light');
      let setTheme;
      let setFrame;
      function Animation() {
        const [frame, _setFrame] = React.useState(0);
        setFrame = _setFrame;
        return <b>{frame}</b>;
      }
      function Row({name}) {
        const theme = React.useContext(Context);
        Scheduler.log(name);
        return <i>{name + theme}</i>;
      }
      const boundaries = ['A', 'B', 'C'].map(name => (
        <Outer key={name}>
          <p>
            <Row name={name} />
            <Inner>
              <Row name={'in ' + name} />
            </Inner>
            <Row name={name.toLowerCase()} />
          </p>
        </Outer>
      ));
      function App() {
        const [theme, _setTheme] = React.useState('light');
        setTheme = _setTheme;
        return (
          <Context value={theme}>
            <Animation />
            {boundaries}
          </Context>
        );
      }
      const errors = [];
      container.innerHTML = ReactDOMServer.renderToString(<App />);
      Scheduler.unstable_clearLog();
      const rows = Array.from(container.querySelectorAll('i'));
      ReactDOMClient.hydrateRoot(container, <App />, {
        onRecoverableError: error => errors.push(error.message),
      });

      await waitFor(['A', 'a', 'B']);
      ReactDOM.flushSync(() => setFrame(1));
      await waitFor(['B', 'b', 'C']);
      ReactDOM.flushSync(() => setFrame(2));
      await waitForAll(['C', 'c', 'in A', 'in B', 'in C']);
      expect(Array.from(container.querySelectorAll('i'))).toEqual(rows);

      await act(() => setTheme('dark'));
      Scheduler.unstable_clearLog();
      expect(rows.map(row => row.textContent)).toEqual(
        ['A', 'in A', 'a', 'B', 'in B', 'b', 'C', 'in C', 'c'].map(
          name => name + 'dark',
        ),
      );
      expect(errors).toEqual([]);
    },
  );

  it.each(['nothing', 'a context', 'a click'])(
    'keeps a boundary that failed to hydrate before an interruption, unless %s changed it',
    async change => {
      const Context = React.createContext('light');
      let setTheme;
      let setFrame;
      function Animation() {
        const [frame, _setFrame] = React.useState(0);
        setFrame = _setFrame;
        return <b>{frame}</b>;
      }
      function Row({name}) {
        const theme = React.useContext(Context);
        const [count, setCount] = React.useState(0);
        const isHydrating = React.useSyncExternalStore(
          () => () => {},
          () => false,
          () => true,
        );
        Scheduler.log(name);
        if (isClient && isHydrating && name !== 'C') {
          throw new Error('Only while it hydrates ' + name);
        }
        return (
          <button onClick={() => setCount(count + 1)}>
            {name + theme + count}
          </button>
        );
      }
      const boundaries = ['A', 'B', 'C'].map(name => (
        <React.Suspense key={name}>
          <Row name={name} />
        </React.Suspense>
      ));
      function App() {
        const [theme, _setTheme] = React.useState('light');
        setTheme = _setTheme;
        return (
          <Context value={theme}>
            <Animation />
            {boundaries}
          </Context>
        );
      }
      let isClient = false;
      const errors = [];
      container.innerHTML = ReactDOMServer.renderToString(<App />);
      Scheduler.unstable_clearLog();
      isClient = true;
      ReactDOMClient.hydrateRoot(container, <App />, {
        onRecoverableError: error => errors.push(error.cause.message),
      });

      // The second time, it renders on the client.
      await waitFor(['A', 'A', 'B']);
      let theme = 'light';
      let count = 0;
      if (change === 'nothing') {
        ReactDOM.flushSync(() => setFrame(1));
        // C renders again because it knows by then that it doesn't hydrate anymore.
        await waitForAll(['B', 'B', 'C', 'C']);
      } else if (change === 'a context') {
        theme = 'dark';
        await act(() => setTheme('dark'));
      } else {
        count = 1;
        await act(() => container.querySelector('button').click());
        Scheduler.unstable_clearLog();
        // It wasn't on the page yet, so this only hydrated it.
        await act(() => container.querySelector('button').click());
      }
      Scheduler.unstable_clearLog();
      const text = Array.from(
        container.querySelectorAll('button'),
        button => button.textContent,
      );
      expect(text.slice(1)).toEqual(['B' + theme + 0, 'C' + theme + 0]);
      expect(text[0]).toMatch(new RegExp('^A' + theme + '[' + count + '-9]$'));
      expect(errors.sort()).toEqual([
        'Only while it hydrates A',
        'Only while it hydrates B',
      ]);
    },
  );

  it('renders something new that reads a store after a page was hydrated', async () => {
    function Reader() {
      return React.useSyncExternalStore(
        () => () => {},
        () => 'store',
        () => 'store',
      );
    }
    container.innerHTML = ReactDOMServer.renderToString(<Reader />);
    await act(() => ReactDOMClient.hydrateRoot(container, <Reader />));

    let show;
    function App() {
      const [isShown, setIsShown] = React.useState(false);
      show = setIsShown;
      return isShown ? <Reader /> : null;
    }
    const other = document.createElement('div');
    await act(() => ReactDOMClient.createRoot(other).render(<App />));
    await act(() => React.startTransition(() => show(true)));
    expect(other.textContent).toBe('store');
  });

  it('retries a boundary like every other one if its fallback rendered again', async () => {
    let resolve;
    const data = new Promise(r => (resolve = r));
    function Child({count}) {
      React.use(data);
      return <p>{count}</p>;
    }
    function App() {
      const [count, setCount] = React.useState(0);
      Scheduler.log('App ' + count);
      return (
        <>
          <button onClick={() => setCount(count + 1)}>{count}</button>
          <React.Suspense fallback={<i>loading</i>}>
            <Child count={count} />
          </React.Suspense>
        </>
      );
    }
    container.innerHTML = '<button>0</button><!--$--><p>0</p><!--/$-->';
    React.startTransition(() => {
      ReactDOMClient.hydrateRoot(container, <App />);
    });
    await waitForPaint(['App 0']);
    const flushMicrotasks = async () => {
      for (let i = 0; i < 10; i++) {
        await null;
      }
      Scheduler.unstable_clearLog();
    };
    for (let i = 0; i < 2; i++) {
      container
        .querySelector('button')
        .dispatchEvent(new MouseEvent('click', {bubbles: true}));
      await flushMicrotasks();
    }
    expect(container.textContent).toBe('2loading');
    resolve();
    await flushMicrotasks();
    // Nobody waits for this one, so it doesn't block anything else.
    expect(container.textContent).toBe('2loading');
    await act(() => {});
    Scheduler.unstable_clearLog();
    expect(container.textContent).toBe('22');
  });

  it.each(['before', 'after'])(
    'hydrates HTML that comes %s its hidden Activity is shown again',
    async when => {
      let setMode;
      function Inner() {
        const [count, setCount] = React.useState(0);
        React.useEffect(() => setCount(1), []);
        return <b>{count}</b>;
      }
      const content = (
        <React.Suspense fallback="loading">
          <p>
            <React.Suspense fallback="loading">
              <Inner />
            </React.Suspense>
          </p>
        </React.Suspense>
      );
      function App() {
        const [mode, _setMode] = React.useState('visible');
        setMode = _setMode;
        // Before anything in there hydrates.
        React.useLayoutEffect(() => setMode('hidden'), []);
        return <React.Activity mode={mode}>{content}</React.Activity>;
      }
      Object.defineProperty(document, 'readyState', {
        configurable: true,
        get: () => 'loading',
      });
      container.innerHTML =
        '<!--&--><!--$--><p><!--$?--><template id="B:0"></template>loading' +
        '<!--/$--></p><!--/$--><!--/&-->';
      const paragraph = container.querySelector('p');
      const receiveHTML = () => {
        // Like the script that comes with it.
        const boundary = paragraph.firstChild;
        paragraph.querySelector('template').remove();
        boundary.nextSibling.replaceWith(document.createElement('b'));
        paragraph.querySelector('b').textContent = '0';
        boundary.data = '$';
        if (boundary._reactRetry) {
          boundary._reactRetry();
        }
      };
      await act(() => {
        ReactDOMClient.hydrateRoot(container, <App />);
      });
      expect(paragraph.style.display).toBe('none');
      if (when === 'before') {
        await act(receiveHTML);
        await act(() => setMode('visible'));
      } else {
        await act(() => setMode('visible'));
        await act(receiveHTML);
      }
      delete document.readyState;
      expect(container.querySelector('p')).toBe(paragraph);
      expect(paragraph.style.display).toBe('');
      // Its effect ran.
      expect(paragraph.textContent).toBe('1');
    },
  );

  it('retries a boundary like every other one if its HTML never came', async () => {
    const resolves = {};
    const createData = name =>
      new Promise(resolve => (resolves[name] = () => resolve(name)));
    const contentData = createData('content');
    const transitionData = createData('transition');
    let setCount;
    let setShown;
    function Content({count}) {
      React.use(contentData);
      React.useLayoutEffect(() => Scheduler.log('content'), []);
      return count;
    }
    function Boundary() {
      const [count, _setCount] = React.useState(0);
      setCount = _setCount;
      return (
        <React.Suspense fallback="loading">
          <Content count={count} />
        </React.Suspense>
      );
    }
    function Other() {
      const [isShown, _setShown] = React.useState(false);
      setShown = _setShown;
      React.useLayoutEffect(() => {
        if (isShown) {
          Scheduler.log('transition');
        }
      }, [isShown]);
      return <b>{isShown ? React.use(transitionData) : null}</b>;
    }
    let readyState = 'loading';
    Object.defineProperty(document, 'readyState', {
      configurable: true,
      get: () => readyState,
    });
    container.innerHTML =
      '<p><!--$?--><template id="B:0"></template>loading<!--/$--></p><b></b>';
    await act(() => {
      ReactDOMClient.hydrateRoot(
        container,
        <>
          <p>
            <Boundary />
          </p>
          <Other />
        </>,
      );
    });
    // Its HTML isn't there yet, so it can't hydrate, and shows its own fallback.
    await act(() => ReactDOM.flushSync(() => setCount(1)));
    await act(() => React.startTransition(() => setShown(true)));
    assertLog([]);
    await act(() => {
      resolves.content();
      resolves.transition();
      readyState = 'complete';
      document.dispatchEvent(new Event('DOMContentLoaded'));
    });
    delete document.readyState;
    // Nobody waits for the boundary, so it doesn't go first.
    assertLog(['transition', 'content']);
    expect(container.textContent).toBe('1transition');
  });

  it('retries a boundary like every other one if a retry waits to be shown', async () => {
    const resolves = {};
    const createData = name =>
      new Promise(resolve => (resolves[name] = () => resolve(name)));
    const contentData = createData('content');
    const transitionData = createData('transition');
    const otherData = createData('other');
    let setShown;
    function Content({count}) {
      React.use(contentData);
      React.useLayoutEffect(() => {
        if (count === 1) {
          Scheduler.log('content');
        }
      }, [count]);
      return count;
    }
    // It changes before its boundary can hydrate.
    function Boundary() {
      const [count, setCount] = React.useState(0);
      React.useLayoutEffect(() => setCount(1), []);
      return (
        <React.Suspense fallback="loading">
          <Content count={count} />
        </React.Suspense>
      );
    }
    // The next boundary can only show 300 ms after this one.
    function OtherBoundary() {
      const [isMounted, setMounted] = React.useState(false);
      React.useLayoutEffect(() => setMounted(true), []);
      return isMounted ? (
        <React.Suspense fallback="waiting">
          <Data promise={otherData} />
        </React.Suspense>
      ) : null;
    }
    function Data({promise}) {
      return React.use(promise);
    }
    function Other() {
      const [isShown, _setShown] = React.useState(false);
      setShown = _setShown;
      React.useLayoutEffect(() => {
        if (isShown) {
          Scheduler.log('transition');
        }
      }, [isShown]);
      return <b>{isShown ? <Data promise={transitionData} /> : null}</b>;
    }
    const flushWithoutTimers = async () => {
      for (let i = 0; i < 3; i++) {
        Scheduler.unstable_flushAllWithoutAsserting();
        for (let j = 0; j < 10; j++) {
          await null;
        }
      }
    };
    container.innerHTML = '<p><!--$-->0<!--/$--></p><b></b>';
    React.startTransition(() => {
      ReactDOMClient.hydrateRoot(
        container,
        <>
          <p>
            <Boundary />
          </p>
          <OtherBoundary />
          <Other />
        </>,
      );
    });
    await flushWithoutTimers();
    React.startTransition(() => setShown(true));
    await flushWithoutTimers();
    expect(container.textContent).toBe('loadingwaiting');
    assertLog([]);
    await act(() => {
      resolves.content();
      resolves.transition();
    });
    assertLog(['transition', 'content']);
    expect(container.textContent).toBe('1waitingtransition');
  });

  it('keeps what a transition finished before a boundary had to hydrate', async () => {
    let setTheme;
    const Row = React.memo(function Row({name, theme}) {
      Scheduler.log(name + ' ' + theme);
      return <b>{name + ' ' + theme}</b>;
    });
    function App() {
      const [theme, _setTheme] = React.useState('light');
      setTheme = _setTheme;
      Scheduler.log('App');
      return (
        <div>
          <Row name="first" theme={theme} />
          <Row name="second" theme={theme} />
          <React.Suspense fallback="loading">
            <Row name="boundary" theme={theme} />
          </React.Suspense>
          <Row name="last" theme={theme} />
        </div>
      );
    }
    container.innerHTML = ReactDOMServer.renderToString(<App />);
    const boundary = container.querySelectorAll('b')[2];
    Scheduler.unstable_clearLog();
    ReactDOMClient.hydrateRoot(container, <App />);
    await waitForPaint(['App', 'first light', 'second light', 'last light']);
    // The boundary isn't hydrated yet.
    React.startTransition(() => setTheme('dark'));
    await act(() => {});
    assertLog([
      'App',
      'first dark',
      'second dark',
      'boundary light',
      'boundary dark',
      'last dark',
    ]);
    expect(container.textContent).toBe(
      'first darksecond darkboundary darklast dark',
    );
    expect(container.querySelectorAll('b')[2]).toBe(boundary);
  });

  it('hydrates with the previous context if a transition changed it and was paused', async () => {
    const Context = React.createContext('light');
    const Text = React.memo(function Text() {
      const theme = React.useContext(Context);
      Scheduler.log('Text ' + theme);
      return <b>{theme}</b>;
    });
    let setTheme;
    let setCount;
    const Before = React.memo(function Before() {
      Scheduler.log('Before ' + React.useContext(Context));
      return null;
    });
    const boundary = (
      <React.Suspense fallback="loading">
        <Text />
      </React.Suspense>
    );
    const Parent = React.memo(function Parent() {
      const [count, _setCount] = React.useState(0);
      setCount = _setCount;
      return (
        <div>
          {count}
          <Before />
          {boundary}
        </div>
      );
    });
    function App() {
      const [theme, _setTheme] = React.useState('light');
      setTheme = _setTheme;
      return (
        <Context value={theme}>
          <Parent />
        </Context>
      );
    }
    container.innerHTML = ReactDOMServer.renderToString(<App />);
    const text = container.querySelector('b');
    Scheduler.unstable_clearLog();
    const errors = [];
    ReactDOMClient.hydrateRoot(container, <App />, {
      onRecoverableError: error => errors.push(error.message),
    });
    await waitForPaint(['Before light']);
    React.startTransition(() => setTheme('dark'));
    await waitFor(['Before dark']);
    ReactDOM.flushSync(() => setCount(1));
    await act(() => {});
    Scheduler.unstable_clearLog();
    expect(errors).toEqual([]);
    expect(container.textContent).toBe('1dark');
    expect(container.querySelector('b')).toBe(text);
  });

  it('keeps what someone typed if a transition renders before the data to hydrate is there', async () => {
    const data = new Map();
    function load(name) {
      if (!data.has(name)) {
        data.set(name, Promise.resolve(name));
      }
      return data.get(name);
    }
    let setValue;
    function Field({value}) {
      // So there's another render, which continues with what the transition rendered.
      React.useDeferredValue(value, 'first');
      React.use(load('field ' + value));
      return <input />;
    }
    function Text({value}) {
      return <p>{React.use(load('text ' + value))}</p>;
    }
    function App() {
      const [value, _setValue] = React.useState(0);
      setValue = _setValue;
      return (
        <React.Suspense fallback="loading">
          <Field value={value} />
          <Text value={value} />
        </React.Suspense>
      );
    }
    container.innerHTML = '<!--$--><input><p>text 0</p><!--/$-->';
    const field = container.querySelector('input');
    field.value = 'typed';
    React.startTransition(() => {
      ReactDOMClient.hydrateRoot(container, <App />);
    });
    await waitForPaint([]);
    React.startTransition(() => setValue(1));
    await waitForAll([]);
    expect(container.textContent).toBe('text 1');
    expect(container.querySelector('input')).toBe(field);
    expect(field.value).toBe('typed');
  });

  it('hydrates a boundary that a transition could not finish before', async () => {
    let resolve;
    let setPage;
    const createApp = isServer => {
      const loaded = isServer ? null : new Promise(r => (resolve = r));
      const Page = ({page}) => {
        if (!isServer) {
          // Its code hasn't loaded yet.
          React.use(loaded);
        }
        return <span>page {page}</span>;
      };
      const Header = React.memo(() => <p id={React.useId()}>header</p>);
      return function App() {
        const [page, _setPage] = React.useState('a');
        setPage = _setPage;
        return (
          <div>
            <React.Suspense fallback="loading">
              <Header />
              <h1>Hello, {'world'}</h1>
              <Page page={page} />
            </React.Suspense>
          </div>
        );
      };
    };
    const ServerApp = createApp(true);
    const ClientApp = createApp(false);
    container.innerHTML = ReactDOMServer.renderToString(<ServerApp />);
    const serverHTML = container.innerHTML;
    const nodes = Array.from(container.querySelectorAll('div, p, h1, span'));
    const errors = [];
    ReactDOMClient.hydrateRoot(container, <ClientApp />, {
      onRecoverableError: error => errors.push(error.message),
    });
    await waitForPaint([]);
    // What's next to the page mounts, but there are nodes from the server for it.
    await act(() => React.startTransition(() => setPage('b')));
    expect(container.innerHTML).toBe(serverHTML);
    await act(() => resolve());
    expect(errors).toEqual([]);
    expect(container.textContent).toBe('headerHello, worldpage b');
    expect(Array.from(container.querySelectorAll('div, p, h1, span'))).toEqual(
      nodes,
    );
  });

  describe('while the page is still loading', () => {
    let isLoading;
    let unknownTime;
    let responseStart;
    let now;
    let errors;
    let parent;
    let options;

    beforeEach(() => {
      jest.useFakeTimers({doNotFake: ['setImmediate', 'performance']});
      isLoading = true;
      now = 0;
      errors = [];
      unknownTime = 0;
      responseStart = 20;
      options = {
        onRecoverableError(error) {
          errors.push(error.message);
        },
      };
      Object.defineProperty(document, 'readyState', {
        configurable: true,
        get: () => (isLoading ? 'loading' : 'interactive'),
      });
      Object.defineProperty(performance, 'getEntriesByType', {
        configurable: true,
        value: type =>
          type === 'navigation'
            ? [
                {
                  responseStart,
                  domInteractive: isLoading ? unknownTime : 30,
                },
              ]
            : [],
      });
      Object.defineProperty(performance, 'now', {
        configurable: true,
        value: () => now,
      });
      parent = document.createElement('div');
      document.body.appendChild(parent);
    });

    afterEach(() => {
      jest.useRealTimers();
      delete performance.now;
      delete document.readyState;
      delete performance.getEntriesByType;
      parent.remove();
    });

    function wait(duration) {
      for (let i = 0; i < duration; i += 10) {
        now += 10;
        jest.advanceTimersByTime(10);
      }
    }

    // Returns what the parser does, in steps. It can stop between any two nodes, and
    // in the middle of a text.
    function parse(html) {
      const template = document.createElement('div');
      template.innerHTML = html;
      const steps = [];
      function visit(node, target) {
        node.childNodes.forEach(child => {
          if (child.nodeType === Node.TEXT_NODE) {
            const text = document.createTextNode(child.data.slice(0, 1));
            steps.push(() => target.appendChild(text));
            steps.push(() => text.appendData(child.data.slice(1)));
          } else {
            const clone = child.cloneNode(false);
            steps.push(() => target.appendChild(clone));
            visit(child, clone);
          }
        });
      }
      visit(template, parent);
      return steps;
    }

    async function hydrateWhatHasArrived(expectedLog = []) {
      wait(10);
      await waitForAll(expectedLog);
    }

    async function finishLoading(expectedLog) {
      isLoading = false;
      document.dispatchEvent(new Event('DOMContentLoaded'));
      await hydrateWhatHasArrived(expectedLog);
    }

    // In rare cases, Firefox says 1 for times that it doesn't know yet. The response can also
    // begin at 1, for example from the cache, or at 0 if Firefox hides exact times.
    it.each([
      [0, 20],
      [1, 20],
      [1, 1],
      [1, 0],
    ])(
      'waits for HTML that has not arrived yet, if the page says that it was interactive at %s and began at %s',
      async (time, start) => {
        unknownTime = time;
        responseStart = start;
        const log = [];
        function Title({name}) {
          React.useLayoutEffect(() => {
            log.push(name);
          });
          return <h1>Title</h1>;
        }
        const page = (
          <main>
            <header>
              <Title name="header" />
            </header>
            <React.Suspense fallback="Loading">
              <section>
                <Title name="content" />
              </section>
            </React.Suspense>
            <footer>
              {'first '}
              <b>second</b>
            </footer>
          </main>
        );
        const html =
          '<div>' + ReactDOMServer.renderToString(page) + '</div><hr>';
        const count = parse(html).length;
        for (let i = 1; i <= count; i++) {
          for (let isTransition = 0; isTransition < 2; isTransition++) {
            isLoading = true;
            // Each of these is another page.
            wait(2000);
            log.length = 0;
            parent.textContent = '';
            const steps = parse(html);
            steps.splice(0, i).forEach(step => step());
            const nodes = new Set();
            const collect = () =>
              parent.querySelectorAll('*').forEach(node => nodes.add(node));
            collect();
            let root;
            const hydrate = () => {
              root = ReactDOMClient.hydrateRoot(
                parent.firstChild,
                page,
                options,
              );
            };
            if (isTransition) {
              React.startTransition(hydrate);
            } else {
              hydrate();
            }
            await waitForAll([]);
            while (steps.length > 0) {
              steps.shift()();
              collect();
              if (steps.length % 2 === 0) {
                await hydrateWhatHasArrived();
              }
            }
            await finishLoading();
            expect(errors).toEqual([]);
            expect(log).toEqual(['header', 'content']);
            expect(parent.innerHTML).toBe(html);
            parent
              .querySelectorAll('*')
              .forEach(node => expect(nodes.has(node)).toBe(true));
            await act(() => root.unmount());
          }
        }
      },
    );

    it('starts over if the HTML arrives in the middle of a render', async () => {
      function First() {
        return <i>first</i>;
      }
      function Last() {
        Scheduler.log('Last');
        return <b>last</b>;
      }
      parent.innerHTML = '<div><div><i>first</i></div></div>';
      const element = parent.firstChild.firstChild;
      React.startTransition(() => {
        ReactDOMClient.hydrateRoot(
          parent.firstChild,
          <div>
            <First />
            <Last />
          </div>,
          options,
        );
      });
      // It has already looked for what's after the first element.
      await waitFor(['Last']);
      const last = document.createElement('b');
      last.textContent = 'last';
      element.appendChild(last);
      await finishLoading(['Last']);
      expect(errors).toEqual([]);
      expect(element.lastChild).toBe(last);
    });

    it('waits for the body', async () => {
      const {body} = document;
      document.documentElement.removeChild(body);
      const root = ReactDOMClient.hydrateRoot(
        document,
        <html>
          <head />
          <body>
            <p>content</p>
          </body>
        </html>,
        options,
      );
      await waitForAll([]);
      const newBody = document.createElement('body');
      newBody.innerHTML = '<p>content</p>';
      const p = newBody.firstChild;
      document.documentElement.appendChild(newBody);
      await finishLoading();
      expect(errors).toEqual([]);
      expect(document.querySelector('p')).toBe(p);
      await act(() => root.unmount());
      newBody.remove();
      document.documentElement.appendChild(body);
    });

    it('reports what is really missing', async () => {
      const app = (
        <>
          <i>a</i>
          <b>b</b>
        </>
      );
      // The parser is already further.
      parent.innerHTML = '<p><i>a</i></p><p><i>a</i></p>';
      const [first, last] = parent.children;
      ReactDOMClient.hydrateRoot(first, app, options);
      await waitForAll([]);
      expect(errors.length).toBe(1);
      expect(first.innerHTML).toBe('<i>a</i><b>b</b>');

      // Here it can still come.
      ReactDOMClient.hydrateRoot(last, app, options);
      await waitForAll([]);
      expect(errors.length).toBe(1);
      await finishLoading();
      expect(errors.length).toBe(2);
      expect(last.innerHTML).toBe('<i>a</i><b>b</b>');
    });

    it('does not warn about half of an inner HTML', async () => {
      parent.innerHTML = '<p><i>a</i></p>';
      const p = parent.firstChild;
      const html = {__html: '<i>a</i><b>b</b>'};
      ReactDOMClient.hydrateRoot(
        parent,
        <p dangerouslySetInnerHTML={html} />,
        options,
      );
      await waitForAll([]);
      p.appendChild(document.createElement('b')).textContent = 'b';
      await finishLoading();
      expect(errors).toEqual([]);
      expect(parent.firstChild).toBe(p);
      expect(p.innerHTML).toBe(html.__html);
    });

    it('does not wait forever if nothing more arrives', async () => {
      parent.innerHTML = '<p><i>a</i></p>';
      const app = (
        <>
          <i>a</i>
          <b>b</b>
        </>
      );
      ReactDOMClient.hydrateRoot(parent.firstChild, app, options);
      await waitForAll([]);
      wait(2900);
      await waitForAll([]);
      expect(errors).toEqual([]);

      wait(200);
      await waitForAll([]);
      expect(errors.length).toBe(1);
      expect(parent.innerHTML).toBe('<p><i>a</i><b>b</b></p>');
      expect(jest.getTimerCount()).toBe(0);
    });

    it('does not wait forever if the page keeps growing, and tries less and less often', async () => {
      function App() {
        Scheduler.log('render');
        return (
          <>
            <i>a</i>
            <b>b</b>
          </>
        );
      }
      parent.innerHTML = '<i>a</i>';
      ReactDOMClient.hydrateRoot(parent, <App />, options);
      let attempts = 0;
      for (let i = 0; i < 1300; i++) {
        parent.appendChild(document.createElement('hr'));
        wait(10);
        await act(() => {});
        attempts += Scheduler.unstable_clearLog().length;
      }
      expect(errors.length).toBe(1);
      expect(attempts).toBeLessThan(100);
      expect(parent.querySelectorAll('b').length).toBe(1);
      expect(jest.getTimerCount()).toBe(0);
    });
  });
});

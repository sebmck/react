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
let waitForAll;

describe('ReactResumingFallback', () => {
  beforeEach(() => {
    jest.resetModules();
    React = require('react');
    ReactNoop = require('react-noop-renderer');
    Scheduler = require('scheduler');
    ({act, assertLog, waitFor, waitForAll} = require('internal-test-utils'));
  });

  it('checks a store again that something behind a fallback has read', async () => {
    let value = 0;
    const subscribe = () => () => {};
    const seen = [];
    let resolve;
    const data = new Promise(_resolve => (resolve = _resolve));
    function Reader() {
      const current = React.useSyncExternalStore(subscribe, () => value);
      Scheduler.log('Reader');
      React.useLayoutEffect(() => {
        seen.push(current);
      });
      return current;
    }
    function Data() {
      const result = React.use(data);
      Scheduler.log('Data');
      return result;
    }
    const reader = <Reader />;
    const root = ReactNoop.createRoot();
    await act(() =>
      root.render(
        <React.Suspense fallback="loading">
          {reader}
          <Data />
          <b />
        </React.Suspense>,
      ),
    );
    Scheduler.unstable_clearLog();
    expect(root).toMatchRenderedOutput('loading');
    await act(async () => {
      resolve('data');
      await waitFor([...[], 'Data']);
      // The reader was kept. Nothing has subscribed yet, so only React can notice.
      value = 1;
    });
    Scheduler.unstable_clearLog();
    expect(seen).toEqual([1]);
  });

  // What's behind the outer fallback never got on the page. So if a component in there showed the
  // initial value, nothing on the page knew that the real one is still to come.
  ['urgent', 'normal'].forEach(priority => {
    [0, 1000].forEach(waited => {
      it(`shows a deferred value that waited behind two fallbacks, ${priority}, after ${waited} ms`, async () => {
        const never = new Promise(() => {});
        let resolve;
        const data = new Promise(_resolve => (resolve = _resolve));
        const Data = ({isWaiting}) => (isWaiting ? React.use(data) : 'nothing');
        const Never = () => React.use(never);
        function Preview() {
          const text = React.useDeferredValue('full', 'preview');
          return <p>{text === 'preview' ? <Never /> : text}</p>;
        }
        let setIsNew;
        function App() {
          const [isNew, set] = React.useState(false);
          setIsNew = set;
          return (
            <React.Suspense fallback="outer">
              <Data isWaiting={isNew} />
              <React.Suspense fallback="inner">
                {isNew ? <Preview /> : 'old'}
              </React.Suspense>
            </React.Suspense>
          );
        }
        const root = ReactNoop.createRoot();
        await act(() => root.render(<App />));
        expect(root).toMatchRenderedOutput('nothingold');
        await act(() => {
          if (priority === 'urgent') {
            ReactNoop.flushSync(() => setIsNew(true));
          } else {
            setIsNew(true);
          }
        });
        await act(() => {
          Scheduler.unstable_advanceTime(waited);
          jest.advanceTimersByTime(waited);
        });
        await act(() => resolve('data'));
        await act(() => {
          Scheduler.unstable_advanceTime(1000);
          jest.advanceTimersByTime(1000);
        });
        expect(root).toMatchRenderedOutput(
          <>
            data<p>full</p>
          </>,
        );
      });
    });
  });

  it('shows a deferred value if the retry for its boundary was paused', async () => {
    const never = new Promise(() => {});
    let resolve;
    const data = new Promise(_resolve => (resolve = _resolve));
    const Data = () => React.use(data);
    const Never = () => {
      Scheduler.log('Never');
      return React.use(never);
    };
    function Preview() {
      const text = React.useDeferredValue('full', 'preview');
      Scheduler.log(text);
      return <p>{text === 'preview' ? <Never /> : text}</p>;
    }
    let setCount;
    function Counter() {
      const [count, set] = React.useState(0);
      setCount = set;
      return count;
    }
    let setIsNew;
    function Page() {
      const [isNew, set] = React.useState(false);
      setIsNew = set;
      return (
        <React.Suspense fallback="loading">
          {isNew ? (
            <div key="new">
              <Data />
              <Preview />
            </div>
          ) : null}
        </React.Suspense>
      );
    }
    const root = ReactNoop.createRoot();
    await act(() =>
      root.render(
        <>
          <Counter />
          <Page />
        </>,
      ),
    );
    await act(async () => {
      ReactNoop.flushSync(() => setIsNew(true));
      expect(root).toMatchRenderedOutput('0loading');
      // Before React could render what's next to it.
      resolve('data');
      await waitFor(['preview']);
      ReactNoop.flushSync(() => setCount(1));
      expect(root).toMatchRenderedOutput('1loading');
    });
    Scheduler.unstable_clearLog();
    expect(root).toMatchRenderedOutput(
      <>
        1
        <div>
          data<p>full</p>
        </div>
      </>,
    );
  });

  it('does not lose a deferred value if a context marked the component before', async () => {
    const Theme = React.createContext('light');
    const resolvers = {};
    const requests = {};
    const load = name =>
      requests[name] ||
      (requests[name] = new Promise(resolve => (resolvers[name] = resolve)));
    const Data = ({name}) => (name === null ? null : React.use(load(name)));
    const Reader = React.memo(({page}) => {
      const theme = React.useContext(Theme);
      return `${theme} ${page} ${React.useDeferredValue(page)} `;
    });
    let setPage;
    let setTheme;
    function Page() {
      const [page, _setPage] = React.useState('first');
      setPage = _setPage;
      const isNext = page === 'second';
      return (
        <>
          <Data name={isNext ? 'page' : null} />
          <React.Suspense fallback="loading">
            <Reader page={page} />
            <Data name={isNext ? 'content' : null} />
          </React.Suspense>
        </>
      );
    }
    const pageElement = <Page />;
    function App() {
      const [theme, _setTheme] = React.useState('light');
      setTheme = _setTheme;
      return <Theme value={theme}>{pageElement}</Theme>;
    }
    const root = ReactNoop.createRoot();
    await act(() => root.render(<App />));
    expect(root).toMatchRenderedOutput('light first first ');
    await act(() => ReactNoop.flushSync(() => setPage('second')));
    await act(() => ReactNoop.flushSync(() => setTheme('dark')));
    await act(() => {
      resolvers.page(null);
      resolvers.content(null);
    });
    expect(root).toMatchRenderedOutput('dark second second ');
  });

  [
    'element',
    'component',
    'element that changes',
    'component that changes',
  ].forEach(around => {
    it(`finishes an update of an action inside of an ${around} behind a fallback`, async () => {
      let finishAction;
      let startAction;
      function Counter() {
        const [state, setState] = React.useState('none');
        startAction = () =>
          React.startTransition(async () => {
            setState('done');
            await new Promise(resolve => (finishAction = resolve));
          });
        return state;
      }
      const counter = <Counter />;
      const Data = ({data}) => (data === null ? null : React.use(data));
      const Section = ({children}) => <section>{children}</section>;
      const App = ({data, version}) => {
        const props = around.includes('changes') ? {title: version} : null;
        return (
          <React.Suspense fallback="loading">
            <p>
              {around.includes('element') ? (
                <section {...props}>{counter}</section>
              ) : (
                <Section {...props}>{counter}</Section>
              )}
              <Data data={data} />
            </p>
          </React.Suspense>
        );
      };
      const previousEnvironment = global.IS_REACT_ACT_ENVIRONMENT;
      global.IS_REACT_ACT_ENVIRONMENT = false;
      try {
        const root = ReactNoop.createRoot();
        const flush = async () => {
          for (let i = 0; i < 4; i++) {
            await null;
            await null;
            Scheduler.unstable_flushAllWithoutAsserting();
          }
        };
        let resolve;
        const data = new Promise(_resolve => (resolve = _resolve));
        root.render(<App data={null} version="1" />);
        await flush();
        root.render(<App data={data} version="2" />);
        await flush();
        startAction();
        await flush();
        resolve('data');
        await flush();
        finishAction();
        await flush();
        jest.advanceTimersByTime(1000);
        await flush();
        jest.advanceTimersByTime(1000);
        await flush();
        expect(root.getChildrenAsJSX().props.children[0].props.children).toBe(
          'done',
        );
      } finally {
        global.IS_REACT_ACT_ENVIRONMENT = previousEnvironment;
      }
    });
  });

  it('shows an update of a page that was finished before its action was done', async () => {
    let finishAction;
    let startAction;
    let setOther;
    function Counter() {
      const [state, setState] = React.useState('none');
      startAction = () =>
        React.startTransition(async () => {
          setState('done');
          await new Promise(resolve => (finishAction = resolve));
        });
      Scheduler.log('Counter ' + state);
      return state;
    }
    function Slow({name}) {
      Scheduler.log(name);
      return null;
    }
    function Other() {
      const [count, setCount] = React.useState(0);
      setOther = setCount;
      return <i>{count}</i>;
    }
    const counter = <Counter />;
    // It renders with pauses. A transition would wait until the action is done.
    const App = ({mode: nextMode}) => {
      const mode = React.useDeferredValue(nextMode);
      return (
        <>
          <React.Activity mode={mode}>
            <p title={mode}>{counter}</p>
          </React.Activity>
          <Slow name={'first ' + mode} />
          <Slow name={'second ' + mode} />
          <Other />
        </>
      );
    };
    const previousEnvironment = global.IS_REACT_ACT_ENVIRONMENT;
    global.IS_REACT_ACT_ENVIRONMENT = false;
    try {
      const root = ReactNoop.createRoot();
      const flush = async () => {
        for (let i = 0; i < 4; i++) {
          await null;
          await null;
          Scheduler.unstable_flushAllWithoutAsserting();
        }
        Scheduler.unstable_clearLog();
      };
      root.render(<App mode="visible" />);
      await flush();
      root.render(<App mode="hidden" />);
      await flush();
      startAction();
      await flush();
      Scheduler.unstable_clearLog();

      root.render(<App mode="visible" />);
      // The page is finished, and left out the counter. Then something interrupts.
      await waitFor(['first hidden', 'second hidden', 'first visible']);
      ReactNoop.flushSync(() => setOther(1));
      finishAction();
      await null;
      await null;
      let commits = 0;
      while (Scheduler.unstable_hasPendingWork() && commits < 20) {
        Scheduler.unstable_flushUntilNextPaint();
        await null;
        await null;
        const page = root.getChildrenAsJSX().props.children[0];
        if (!page.props.hidden) {
          commits++;
          if (page.props.children === 'done') {
            break;
          }
        }
      }
      Scheduler.unstable_clearLog();
      expect(root).toMatchRenderedOutput(
        <>
          <p>done</p>
          <i>1</i>
        </>,
      );
      // It may show the old state first, but only in one commit.
      expect(commits).toBeLessThanOrEqual(2);
    } finally {
      global.IS_REACT_ACT_ENVIRONMENT = previousEnvironment;
    }
  });

  it('finishes an action that started while its component was behind a fallback', async () => {
    let finishAction;
    let startAction;
    function Action() {
      const [state, run, isPending] = React.useActionState(async (_, next) => {
        await new Promise(resolve => (finishAction = resolve));
        return next;
      }, 'none');
      startAction = () => React.startTransition(() => run('done'));
      return isPending ? 'pending' : state;
    }
    const Data = ({data}) => (data === null ? null : React.use(data));
    const App = ({data}) => (
      <React.Suspense fallback="loading">
        <p>
          <Action />
          <Data data={data} />
        </p>
      </React.Suspense>
    );
    // Without `act`, because that doesn't wait before it shows content after a fallback.
    const previousEnvironment = global.IS_REACT_ACT_ENVIRONMENT;
    global.IS_REACT_ACT_ENVIRONMENT = false;
    try {
      const root = ReactNoop.createRoot();
      const flush = async () => {
        for (let i = 0; i < 4; i++) {
          await null;
          await null;
          Scheduler.unstable_flushAllWithoutAsserting();
        }
      };
      let resolve;
      const data = new Promise(_resolve => (resolve = _resolve));
      root.render(<App data={null} />);
      await flush();
      root.render(<App data={data} />);
      await flush();
      expect(root).toMatchRenderedOutput(
        <>
          <p hidden={true}>none</p>
          loading
        </>,
      );
      startAction();
      await flush();
      // The content is ready, but it's too early to show it. Then the action is done.
      resolve('data');
      await flush();
      finishAction();
      await flush();
      jest.advanceTimersByTime(1000);
      await flush();
      jest.advanceTimersByTime(1000);
      await flush();
      expect(root).toMatchRenderedOutput(<p>donedata</p>);
    } finally {
      global.IS_REACT_ACT_ENVIRONMENT = previousEnvironment;
    }
  });

  // @gate enableSuspenseThrottleConfig
  it('updates a hidden Activity right away if a retry in it had to wait', async () => {
    const never = new Promise(() => {});
    let setIsWaiting;
    let setMode;
    let setCount;
    function Data({isWaiting}) {
      return isWaiting ? React.use(never) : 'data';
    }
    function Page() {
      const [isWaiting, _setIsWaiting] = React.useState(false);
      const [count, _setCount] = React.useState(0);
      setIsWaiting = _setIsWaiting;
      setCount = _setCount;
      return (
        <>
          <i>{count}</i>
          <React.Suspense fallback="loading">
            <b>
              <Data isWaiting={isWaiting} />
            </b>
          </React.Suspense>
        </>
      );
    }
    function App() {
      const [mode, _setMode] = React.useState('visible');
      setMode = _setMode;
      return (
        <React.Activity mode={mode}>
          <Page />
        </React.Activity>
      );
    }
    const root = ReactNoop.createRoot();
    await act(() => root.render(<App />));
    jest.advanceTimersByTime(1000);
    Scheduler.unstable_advanceTime(1000);

    // From here on, no time passes. The retry finishes, but only commits once the
    // fallback was there for a while.
    ReactNoop.flushSync(() => setIsWaiting(true));
    await waitForAll([]);
    // Now there's nothing to wait for anymore.
    ReactNoop.flushSync(() => setMode('hidden'));
    await waitForAll([]);
    setCount(1);
    await waitForAll([]);
    expect(root.getChildrenAsJSX().props.children[0]).toEqual(
      <i hidden={true}>1</i>,
    );
  });

  // The deferred value is a lane on the component, and so is a context that changed. What's
  // kept behind a fallback may only forget the second one.
  it.each(['before', 'after'])(
    'updates a deferred value of a component that reads a context and mounted %s something that waits',
    async place => {
      const Theme = React.createContext('light');
      const resolvers = {};
      const requests = {};
      const load = name =>
        requests[name] ||
        (requests[name] = new Promise(resolve => (resolvers[name] = resolve)));
      const Data = ({name}) => React.use(load(name));
      function Reader() {
        const theme = React.useContext(Theme);
        const text = React.useDeferredValue('new', 'initial');
        return `${theme} ${text} `;
      }
      const root = ReactNoop.createRoot();
      await act(() =>
        root.render(
          <React.Suspense fallback="loading page">
            <Data name="page" />
            <React.Suspense fallback="loading">
              {place === 'before' ? <Reader /> : null}
              <Data name="content" />
              {place === 'after' ? <Reader /> : null}
            </React.Suspense>
          </React.Suspense>,
        ),
      );
      expect(root).toMatchRenderedOutput('loading page');
      await act(() => resolvers.page('page '));
      expect(root).toMatchRenderedOutput('page loading');
      await act(() => resolvers.content('content'));
      expect(root).toMatchRenderedOutput(
        place === 'before'
          ? 'page light new content'
          : 'page contentlight new ',
      );
    },
  );

  it('shows what mounted in an element that was created again before it suspended', async () => {
    let resolve;
    const promise = new Promise(_resolve => (resolve = _resolve));
    let isWaiting = false;
    function Data() {
      return isWaiting ? React.use(promise) : 'no data';
    }
    function Slow({name}) {
      Scheduler.log(name);
      return null;
    }
    const kept = <b>kept</b>;
    let setText;
    let setIsOpen;
    function App() {
      const [text, _setText] = React.useState('');
      const [isOpen, _setIsOpen] = React.useState(false);
      setText = _setText;
      setIsOpen = _setIsOpen;
      return (
        <>
          <i>{text}</i>
          {isOpen ? (
            <section>
              <React.Suspense fallback="loading">
                {kept}
                <Data />
              </React.Suspense>
            </section>
          ) : null}
          {isOpen ? [1, 2, 3].map(i => <Slow key={i} name={i} />) : null}
        </>
      );
    }
    const root = ReactNoop.createRoot();
    await act(() => root.render(<App />));
    React.startTransition(() => setIsOpen(true));
    // The section is finished now, with everything in it.
    await waitFor([1, 2]);
    isWaiting = true;
    // This creates it again, but not what's in the boundary.
    ReactNoop.flushSync(() => setText('typed'));
    await act(() => {});
    Scheduler.unstable_clearLog();
    expect(root).toMatchRenderedOutput(
      <>
        <i>typed</i>
        <section>loading</section>
      </>,
    );
    await act(() => resolve('data'));
    expect(root).toMatchRenderedOutput(
      <>
        <i>typed</i>
        <section>
          <b>kept</b>data
        </section>
      </>,
    );
  });

  // @gate enableSuspenseList
  it('continues with the rows of a list that it went through again', async () => {
    const {Suspense, unstable_SuspenseList: SuspenseList} = React;
    const resolvers = [];
    const cache = new Map();
    const setters = {};
    function Row({name}) {
      const [step, setStep] = React.useState(0);
      setters[name] = setStep;
      const content = name + step;
      Scheduler.log(content);
      if (step > 0) {
        if (!cache.has(content)) {
          cache.set(content, new Promise(r => resolvers.push(r)));
        }
        React.use(cache.get(content));
      }
      return <b>{content}</b>;
    }
    const createRow = name => (
      <Suspense key={name} fallback="loading">
        <Row name={name} />
      </Suspense>
    );
    let setText;
    function Text() {
      const [text, _setText] = React.useState('');
      setText = _setText;
      return <i>{text}</i>;
    }
    const root = ReactNoop.createRoot();
    await act(() =>
      root.render(
        <>
          <Text />
          <SuspenseList revealOrder="backwards" tail="visible">
            {createRow('C')}
            <Suspense key="inner" fallback="loading">
              <SuspenseList revealOrder="together">
                {createRow('A')}
                {createRow('B')}
              </SuspenseList>
            </Suspense>
          </SuspenseList>
        </>,
      ),
    );
    Scheduler.unstable_clearLog();
    // This one waits already.
    await act(() => setters.B(1));
    Scheduler.unstable_clearLog();
    await act(async () => {
      React.startTransition(() => {
        setters.A(1);
        setters.C(1);
      });
      // All of them suspend, so the outer list goes through its rows again.
      await waitFor(['A1', 'B1', 'C1', 'A1']);
      ReactNoop.flushSync(() => setText('typed'));
      resolvers.forEach(resolve => resolve());
    });
    Scheduler.unstable_clearLog();
    // In development, the commit also checks that every fiber belongs to its tree.
    expect(root).toMatchRenderedOutput(
      <>
        <i>typed</i>
        <b>A1</b>
        <b>B1</b>
        <b>C1</b>
      </>,
    );
  });

  it('keeps what mounted next to something that suspended', async () => {
    let resolve;
    const data = new Promise(_resolve => (resolve = _resolve));
    let created = 0;
    const ids = [];
    function Sibling({name}) {
      const [id] = React.useState(() => ++created);
      Scheduler.log('Sibling ' + name);
      React.useEffect(() => {
        Scheduler.log('mount ' + name);
      }, [name]);
      ids.push(id);
      return <b>{name}</b>;
    }
    function Data() {
      return <i>{React.use(data)}</i>;
    }
    const root = ReactNoop.createRoot();
    await act(() =>
      root.render(
        <React.Suspense fallback="loading">
          <Sibling name="before" />
          <section>
            <Sibling name="inside" />
            <Data />
          </section>
          <Sibling name="after" />
        </React.Suspense>,
      ),
    );
    Scheduler.unstable_clearLog();
    expect(root).toMatchRenderedOutput('loading');
    await act(() => resolve('data'));
    assertLog(['mount before', 'mount inside', 'mount after']);
    expect(root).toMatchRenderedOutput(
      <>
        <b>before</b>
        <section>
          <b>inside</b>
          <i>data</i>
        </section>
        <b>after</b>
      </>,
    );
    // Without this, their state is created again, and what was in it is lost.
    expect(created).toBe(3);
  });

  describe('while a boundary waits', () => {
    let resolvers;
    let created;
    const promises = new Map();
    beforeEach(() => {
      resolvers = {};
      created = 0;
      promises.clear();
    });

    function read(name) {
      if (!promises.has(name)) {
        promises.set(
          name,
          new Promise(resolve => {
            resolvers[name] = () => resolve(name);
          }),
        );
      }
      return React.use(promises.get(name));
    }
    function Data({name}) {
      return <i>{read(name)}</i>;
    }
    // Shows how many of them were created.
    function Stateful({label}) {
      const [id] = React.useState(() => ++created);
      return <b>{label + id}</b>;
    }

    it('keeps mounts under separate parents when a sync update suspends', async () => {
      const root = ReactNoop.createRoot();
      function App({show}) {
        return (
          <React.Suspense fallback="loading">
            <section>{show && <Stateful label="left" />}</section>
            <aside>{show && <Stateful label="right" />}</aside>
            {show && <Data name="data" />}
          </React.Suspense>
        );
      }
      await act(() => root.render(<App show={false} />));
      ReactNoop.flushSync(() => root.render(<App show={true} />));
      expect(created).toBe(2);
      // The sync render can't resume, but the retry can reuse both mounts.
      await act(() => resolvers.data());
      expect(created).toBe(2);
      expect(root).toMatchRenderedOutput(
        <>
          <section>
            <b>left1</b>
          </section>
          <aside>
            <b>right2</b>
          </aside>
          <i>data</i>
        </>,
      );
    });

    it('renders what reads a context again if that changed', async () => {
      const Theme = React.createContext('light');
      const Themed = React.memo(function Themed() {
        return <b>{React.useContext(Theme)}</b>;
      });
      const boundary = (
        <React.Suspense fallback="loading">
          <section>
            <Themed />
          </section>
          <Stateful label="state" />
          <Data name="data" />
        </React.Suspense>
      );
      const root = ReactNoop.createRoot();
      await act(() => root.render(<Theme value="light">{boundary}</Theme>));
      expect(root).toMatchRenderedOutput('loading');
      await act(() => root.render(<Theme value="dark">{boundary}</Theme>));
      await act(() => resolvers.data());
      expect(root).toMatchRenderedOutput(
        <>
          <section>
            <b>dark</b>
          </section>
          <b>{'state' + created}</b>
          <i>data</i>
        </>,
      );
    });

    it('restores shadowed providers for siblings kept behind a fallback', async () => {
      const Theme = React.createContext('default');
      const Locale = React.createContext('en');
      function Label() {
        const label = React.useContext(Theme) + React.useContext(Locale);
        Scheduler.log(label);
        return <b>{label}</b>;
      }
      const page = (
        <React.Suspense fallback="loading">
          <Label />
          <Theme value="light">
            <Label />
            <Locale value="fr">
              <Label />
              <Theme value="dark">
                <Label />
              </Theme>
            </Locale>
            <Label />
          </Theme>
          <Data name="data" />
        </React.Suspense>
      );
      const root = ReactNoop.createRoot();
      await act(() => root.render(<Theme value="outer">{page}</Theme>));
      assertLog(['outeren', 'lighten', 'lightfr', 'darkfr', 'lighten']);
      expect(root).toMatchRenderedOutput('loading');
      await act(() => resolvers.data());
      assertLog([]);
      expect(root).toMatchRenderedOutput(
        <>
          <b>outeren</b>
          <b>lighten</b>
          <b>lightfr</b>
          <b>darkfr</b>
          <b>lighten</b>
          <i>data</i>
        </>,
      );
    });

    it('uses the newest props', async () => {
      const App = ({label}) => (
        <React.Suspense fallback="loading">
          <Stateful label={label} />
          <section>
            <Stateful label="same" />
          </section>
          <Data name="data" />
        </React.Suspense>
      );
      const root = ReactNoop.createRoot();
      await act(() => root.render(<App label="first" />));
      await act(() => root.render(<App label="second" />));
      expect(root).toMatchRenderedOutput('loading');
      await act(() => resolvers.data());
      const [first, section] = root.getChildrenAsJSX().props.children;
      expect(first.props.children).toMatch(/^second/);
      expect(section.props.children.props.children).toMatch(/^same/);
    });

    it('only schedules removal of the fallback when the retry succeeds', async () => {
      function Fallback() {
        React.useEffect(() => {
          Scheduler.log('mount');
          return () => Scheduler.log('unmount');
        }, []);
        return 'loading';
      }
      let update;
      function App() {
        const [value, setValue] = React.useState(0);
        update = setValue;
        return (
          <React.Suspense fallback={<Fallback />}>
            <Data name="data" />
            <b>{value}</b>
          </React.Suspense>
        );
      }
      const root = ReactNoop.createRoot();
      await act(() => root.render(<App />));
      assertLog(['mount']);
      ReactNoop.flushSync(() => update(1));
      expect(root).toMatchRenderedOutput('loading');
      assertLog([]);
      // No passive task for the fallback. The retry will be scheduled
      // separately in a microtask.
      expect(Scheduler.unstable_hasPendingWork()).toBe(false);
      await act(() => resolvers.data());
      assertLog(['unmount']);
      expect(root).toMatchRenderedOutput(
        <>
          <i>data</i>
          <b>1</b>
        </>,
      );
    });

    it('keeps state in nested boundaries', async () => {
      const root = ReactNoop.createRoot();
      await act(() =>
        root.render(
          <React.Suspense fallback="outer">
            <Stateful label="a" />
            <React.Suspense fallback="inner">
              <Stateful label="b" />
              <Data name="second" />
            </React.Suspense>
            <Data name="first" />
          </React.Suspense>,
        ),
      );
      expect(root).toMatchRenderedOutput('outer');
      await act(() => resolvers.first());
      await act(() => resolvers.second());
      expect(created).toBe(2);
      expect(root.getChildrenAsJSX().props.children.length).toBe(4);
    });

    it.each(['first', 'second'])(
      'uses the latest sibling after interrupting a nested retry, resolving %s first',
      async first => {
        const commits = [];
        function Row({value}) {
          Scheduler.log(value);
          React.useLayoutEffect(() => {
            commits.push(value);
          }, [value]);
          return <b>{value}</b>;
        }
        const inner = (
          <React.Suspense fallback="inner">
            <Data name="second" />
          </React.Suspense>
        );
        let update;
        function App() {
          const [value, setValue] = React.useState('old');
          update = setValue;
          return (
            <React.Suspense fallback="outer">
              <Data name="first" />
              {inner}
              <Row value={value} />
              <hr />
            </React.Suspense>
          );
        }
        const root = ReactNoop.createRoot();
        ReactNoop.flushSync(() => root.render(<App />));
        expect(root).toMatchRenderedOutput('outer');
        // Interrupt the prerender after both boundaries suspended, but
        // before the row and its remaining siblings finished.
        await waitFor(['old']);
        await act(() => ReactNoop.flushSync(() => update('new')));
        expect(Scheduler.unstable_clearLog()).toContain('new');
        expect(commits).toEqual([]);
        expect(root).toMatchRenderedOutput('outer');
        await act(() => resolvers[first]());
        if (first === 'second') {
          expect(root).toMatchRenderedOutput('outer');
          expect(commits).toEqual([]);
        }
        await act(() => resolvers[first === 'first' ? 'second' : 'first']());
        Scheduler.unstable_clearLog();
        expect(commits).toEqual(['new']);
        expect(root).toMatchRenderedOutput(
          <>
            <i>first</i>
            <i>second</i>
            <b>new</b>
            <hr />
          </>,
        );
      },
    );

    it('does not wait for data in a nested boundary that is there already', async () => {
      let resolve;
      const data = new Promise(_resolve => (resolve = _resolve));
      function Fallback() {
        React.useLayoutEffect(() => {
          Scheduler.log('show inner fallback');
        }, []);
        return 'loading inner';
      }
      function Inner() {
        return (
          <React.Suspense fallback={<Fallback />}>
            <Stateful label="inner" />
            <i>{data}</i>
          </React.Suspense>
        );
      }
      const root = ReactNoop.createRoot();
      await act(() =>
        root.render(
          <React.Suspense fallback="loading">
            <i>{data}</i>
            <Inner />
          </React.Suspense>,
        ),
      );
      expect(root).toMatchRenderedOutput('loading');
      await act(() => {
        resolve('data');
        const then = data.then;
        data.then = function () {
          Scheduler.log('wait');
          return then.apply(this, arguments);
        };
      });
      assertLog([]);
      expect(root).toMatchRenderedOutput(
        <>
          <i>data</i>
          <b>{'inner' + created}</b>
          <i>data</i>
        </>,
      );
      expect(created).toBe(1);
    });

    it('never shows an outdated store value in what was kept', async () => {
      let value = 'old';
      function Reader() {
        const current = React.useSyncExternalStore(
          () => () => {},
          () => value,
        );
        React.useLayoutEffect(() => {
          Scheduler.log('show ' + current);
        });
        return <b>{current}</b>;
      }
      const root = ReactNoop.createRoot();
      // React doesn't check stores before the commit if a render is urgent.
      await act(() =>
        ReactNoop.flushSync(() =>
          root.render(
            <React.Suspense fallback="loading">
              <Reader />
              <Data name="data" />
            </React.Suspense>,
          ),
        ),
      );
      expect(root).toMatchRenderedOutput('loading');
      // Nothing is subscribed yet, so React isn't told.
      value = 'new';
      await act(() => resolvers.data());
      assertLog(['show new']);
      expect(root).toMatchRenderedOutput(
        <>
          <b>new</b>
          <i>data</i>
        </>,
      );
    });

    // React waits a bit before it commits another fallback. Fast requests are done
    // before that.
    it('keeps what mounted if the data arrives early', async () => {
      function Row({name}) {
        Scheduler.log(name);
        return <b>{name}</b>;
      }
      const root = ReactNoop.createRoot();
      ReactNoop.flushSync(() =>
        root.render(
          <React.Suspense fallback="loading">
            <Data name="data" />
            <Row name="a" />
            <Row name="b" />
          </React.Suspense>,
        ),
      );
      expect(root).toMatchRenderedOutput('loading');
      await waitForAll(['a', 'b']);
      resolvers.data();
      for (let i = 0; i < 5; i++) {
        await null;
      }
      await waitForAll([]);
      jest.advanceTimersByTime(1000);
      Scheduler.unstable_advanceTime(1000);
      await waitForAll([]);
      expect(root).toMatchRenderedOutput(
        <>
          <i>data</i>
          <b>a</b>
          <b>b</b>
        </>,
      );
    });

    it('waits for one thing after another', async () => {
      const root = ReactNoop.createRoot();
      const names = ['one', 'two', 'three'];
      await act(() =>
        root.render(
          <React.Suspense fallback="loading">
            {names.map(name => (
              <section key={name}>
                <Stateful label={name} />
                <Data name={name} />
              </section>
            ))}
          </React.Suspense>,
        ),
      );
      for (let i = 0; i < names.length; i++) {
        expect(root).toMatchRenderedOutput('loading');
        // They may only be requested once the one before is there.
        await act(() => resolvers[names[i]]());
      }
      expect(created).toBe(3);
      expect(root.getChildrenAsJSX().props.children.length).toBe(3);
    });

    it('unmounts what was kept if the boundary goes away', async () => {
      const root = ReactNoop.createRoot();
      const log = [];
      function Effect() {
        React.useEffect(() => {
          log.push('mount');
          return () => log.push('unmount');
        }, []);
        return null;
      }
      const boundary = (
        <React.Suspense fallback="loading">
          <Effect />
          <Data name="data" />
        </React.Suspense>
      );
      await act(() => root.render(boundary));
      await act(() => root.render(null));
      await act(() => resolvers.data());
      expect(log).toEqual([]);
      await act(() => root.render(boundary));
      expect(root).toMatchRenderedOutput(<i>data</i>);
      expect(log).toEqual(['mount']);
    });

    describe('in a boundary that showed something before', () => {
      // Each shows another way for new content to get next to what's there.
      const cases = {
        'replaces everything': step => (step === 0 ? <hr /> : <New />),
        'goes next to what was there': step => (
          <section>
            <Stateful label="old" />
            {step === 0 ? null : <New />}
          </section>
        ),
        'goes into components that were there': step => (
          <Layout>
            <Layout>{step === 0 ? <hr /> : <New />}</Layout>
          </Layout>
        ),
        'has another key': step =>
          step === 0 ? <New key="0" isReady={true} /> : <New key="1" />,
      };
      function Layout({children}) {
        return (
          <section>
            <hr />
            {children}
          </section>
        );
      }
      function New({isReady}) {
        return (
          <article>
            <Stateful label="new" />
            {isReady ? null : <Data name="data" />}
            <Stateful label="next" />
          </article>
        );
      }
      const updates = {
        urgent: fn => ReactNoop.flushSync(fn),
        default: fn => fn(),
        transition: fn => React.startTransition(fn),
      };
      Object.keys(cases).forEach(name => {
        it.each(Object.keys(updates))(
          `keeps what mounted if it ${name}, with an update that is %s`,
          async priority => {
            function App({step}) {
              return (
                <React.Suspense fallback="loading">
                  {cases[name](step)}
                </React.Suspense>
              );
            }
            const root = ReactNoop.createRoot();
            await act(() => root.render(<App step={0} />));
            const before = created;
            await act(() =>
              updates[priority](() => root.render(<App step={1} />)),
            );
            await act(() => resolvers.data());
            const expected = ReactNoop.createRoot();
            const createdByUpdate = created - before;
            await act(() => expected.render(<App step={1} />));
            expect(createdByUpdate).toBe(2);
            const html = JSON.stringify(root.getChildrenAsJSX());
            expect(html.replace(/\d+/g, '')).toBe(
              JSON.stringify(expected.getChildrenAsJSX()).replace(/\d+/g, ''),
            );
          },
        );
      });

      it('keeps mounts in a later sibling while resuming a nested boundary', async () => {
        function App({load}) {
          return (
            <React.Suspense fallback="outer">
              <React.Suspense fallback="inner">
                {load && <Stateful label="inside" />}
                {load && <Data name="first" />}
              </React.Suspense>
              <section>{load && <Stateful label="after" />}</section>
              {load && <Data name="second" />}
            </React.Suspense>
          );
        }
        const root = ReactNoop.createRoot();
        await act(() => root.render(<App load={false} />));
        await act(() => root.render(<App load={true} />));
        expect(created).toBe(2);
        await act(() => resolvers.second());
        expect(root).toMatchRenderedOutput(
          <>
            inner
            <section>
              <b>after2</b>
            </section>
            <i>second</i>
          </>,
        );
        await act(() => resolvers.first());
        expect(created).toBe(2);
        expect(root).toMatchRenderedOutput(
          <>
            <b>inside1</b>
            <i>first</i>
            <section>
              <b>after2</b>
            </section>
            <i>second</i>
          </>,
        );
      });

      it('uses the context of a provider that was there and changed since', async () => {
        const Theme = React.createContext('outside');
        const themed = <Themed />;
        function Themed() {
          return <b>{React.useContext(Theme)}</b>;
        }
        function App({step, theme}) {
          return (
            <Theme value="outside">
              <React.Suspense fallback="loading">
                <Theme value={theme}>
                  <section>
                    {step === 0 ? null : themed}
                    {step === 0 ? null : <Data name="data" />}
                  </section>
                </Theme>
              </React.Suspense>
            </Theme>
          );
        }
        const root = ReactNoop.createRoot();
        await act(() => root.render(<App step={0} theme="light" />));
        await act(() => root.render(<App step={1} theme="outside" />));
        expect(root).toMatchRenderedOutput(
          <>
            <section hidden={true} />
            loading
          </>,
        );
        await act(() => root.render(<App step={1} theme="dark" />));
        await act(() => resolvers.data());
        expect(root).toMatchRenderedOutput(
          <section>
            <b>dark</b>
            <i>data</i>
          </section>,
        );
      });

      it('uses the newest state of what was there', async () => {
        let setText;
        function Old({children}) {
          const [text, _setText] = React.useState('a');
          setText = _setText;
          return (
            <section>
              {text}
              {children}
            </section>
          );
        }
        function App({step}) {
          return (
            <React.Suspense fallback="loading">
              <Old>{step === 0 ? null : <New />}</Old>
            </React.Suspense>
          );
        }
        const root = ReactNoop.createRoot();
        await act(() => root.render(<App step={0} />));
        await act(() => root.render(<App step={1} />));
        await act(() => setText('b'));
        await act(() => resolvers.data());
        expect(root).toMatchRenderedOutput(
          <section>
            b
            <article>
              <b>new1</b>
              <i>data</i>
              <b>next2</b>
            </article>
          </section>,
        );
      });

      it('goes back to what was there if it does not need the data anymore', async () => {
        const log = [];
        function Effect({name}) {
          React.useEffect(() => {
            log.push('mount ' + name);
            return () => log.push('unmount ' + name);
          }, [name]);
          return null;
        }
        function App({step}) {
          return (
            <React.Suspense fallback="loading">
              <section>
                <Effect name="old" />
                {step === 0 ? null : (
                  <>
                    <Effect name="new" />
                    <Data name="data" />
                  </>
                )}
              </section>
            </React.Suspense>
          );
        }
        const root = ReactNoop.createRoot();
        await act(() => root.render(<App step={0} />));
        await act(() => root.render(<App step={1} />));
        await act(() => root.render(<App step={0} />));
        await act(() => resolvers.data());
        expect(root).toMatchRenderedOutput(<section />);
        expect(log).toEqual(['mount old']);
        await act(() => root.render(<App step={1} />));
        expect(log).toEqual(['mount old', 'mount new']);
      });
    });

    it('compares what is kept with the provider that was kept around it', async () => {
      const Theme = React.createContext('outside');
      const Themed = () => <b>{React.useContext(Theme)}</b>;
      // Nothing in here has to render again, except for the theme.
      const shared = (
        <p>
          <Themed />
        </p>
      );
      const App = ({theme}) => (
        <React.Suspense fallback="loading">
          <Theme value={theme}>
            <Data name="data" />
            {shared}
            <Data name="more" />
          </Theme>
        </React.Suspense>
      );
      const root = ReactNoop.createRoot();
      const render = theme =>
        act(() =>
          ReactNoop.flushSync(() => root.render(<App theme={theme} />)),
        );
      await render('outside');
      await render('dark');
      await render('dark');
      await act(() => resolvers.data());
      await act(() => resolvers.more());
      expect(root).toMatchRenderedOutput(
        <>
          <i>data</i>
          <p>
            <b>dark</b>
          </p>
          <i>more</i>
        </>,
      );
    });

    // The first value is the same as outside of the provider, or another one.
    it.each([
      ['outside', 'urgent', false],
      ['outside', 'default', false],
      ['light', 'urgent', false],
      ['light', 'default', false],
      ['outside', 'urgent', true],
      ['outside', 'default', true],
    ])(
      'reads the newest value of a provider that was kept too, first %s, in %s updates, after other content: %s',
      async (firstTheme, priority, hasContent) => {
        const Theme = React.createContext('outside');
        const Themed = React.memo(() => <b>{React.useContext(Theme)}</b>);
        const shared = <Themed />;
        function App({theme}) {
          return (
            <React.Suspense fallback="loading">
              {hasContent ? <hr /> : null}
              {theme === null ? null : (
                <Theme value={theme}>
                  <Data name="data" />
                  <Themed />
                  <p>{shared}</p>
                </Theme>
              )}
            </React.Suspense>
          );
        }
        const root = ReactNoop.createRoot();
        const render = theme =>
          act(() => {
            const update = () => root.render(<App theme={theme} />);
            if (priority === 'urgent') {
              ReactNoop.flushSync(update);
            } else {
              update();
            }
          });
        if (hasContent) {
          await render(null);
        }
        await render(firstTheme);
        await render('dark');
        // It suspends again before it gets to what reads the theme.
        await render('dark');
        const fallback = 'loading';
        expect(root).toMatchRenderedOutput(
          hasContent ? (
            <>
              <hr hidden={true} />
              {fallback}
            </>
          ) : (
            fallback
          ),
        );
        await act(() => resolvers.data());
        const themed = (
          <p>
            <b>dark</b>
          </p>
        );
        expect(root).toMatchRenderedOutput(
          hasContent ? (
            <>
              <hr />
              <i>data</i>
              <b>dark</b>
              {themed}
            </>
          ) : (
            <>
              <i>data</i>
              <b>dark</b>
              {themed}
            </>
          ),
        );
      },
    );
  });
});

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
let startTransition;
let useState;
let Suspense;

// Features that the randomized test doesn't cover, when a transition that uses
// them is interrupted.
describe('ReactResumingFeatures', () => {
  let set;

  beforeEach(() => {
    jest.resetModules();
    React = require('react');
    ReactNoop = require('react-noop-renderer');
    Scheduler = require('scheduler');
    ({startTransition, useState, Suspense} = React);
    ({act, assertLog, waitFor, waitForAll} = require('internal-test-utils'));
    set = {};
  });

  function Text({text}) {
    Scheduler.log(text);
    return text;
  }

  function Input() {
    const [value, setValue] = useState('');
    set.input = setValue;
    return `[${value}]`;
  }

  // Renders nothing until the page is opened in a transition.
  async function setup(renderPage) {
    function Page() {
      const [page, setPage] = useState(0);
      set.page = setPage;
      return page === 0 ? null : renderPage(page);
    }
    const root = ReactNoop.createRoot();
    await act(() =>
      root.render(
        <>
          <Input />
          <Page />
        </>,
      ),
    );
    Scheduler.unstable_clearLog();
    return root;
  }

  it('continues inside of a portal', async () => {
    const container = {rootID: 'portal', children: [], pendingChildren: []};
    const root = await setup(() => (
      <>
        {ReactNoop.createPortal(
          <>
            <Text text="A" />
            <Text text="B" />
          </>,
          container,
          null,
        )}
        <Text text="C" />
      </>
    ));
    startTransition(() => set.page(1));
    await waitFor(['A']);
    ReactNoop.flushSync(() => set.input('x'));
    await waitForAll(['B', 'C']);
    expect(root).toMatchRenderedOutput('[x]C');
    expect(container.children.map(child => child.text)).toEqual(['A', 'B']);
  });

  it('lets an error boundary handle an error after a pause', async () => {
    class ErrorBoundary extends React.Component {
      state = {error: null};
      static getDerivedStateFromError(error) {
        return {error};
      }
      render() {
        return this.state.error !== null ? (
          <Text text={'Caught: ' + this.state.error.message} />
        ) : (
          this.props.children
        );
      }
    }
    function Throws() {
      Scheduler.log('throw');
      throw new Error('Oops');
    }
    const root = await setup(() => (
      <>
        <Text text="A" />
        <ErrorBoundary>
          <Text text="B" />
          <Throws />
        </ErrorBoundary>
        <Text text="C" />
      </>
    ));
    startTransition(() => set.page(1));
    await waitFor(['A', 'B']);
    ReactNoop.flushSync(() => set.input('x'));
    await act(() => {});
    Scheduler.unstable_clearLog();
    expect(root).toMatchRenderedOutput('[x]ACaught: OopsC');
    // It still works after that.
    ReactNoop.flushSync(() => set.input('xy'));
    expect(root).toMatchRenderedOutput('[xy]ACaught: OopsC');
  });

  it('continues next to an error that a boundary handled', async () => {
    class ErrorBoundary extends React.Component {
      state = {error: null};
      static getDerivedStateFromError(error) {
        return {error};
      }
      render() {
        return this.state.error !== null
          ? 'Caught: ' + this.state.error.message
          : this.props.children;
      }
    }
    function Throws() {
      throw new Error('Oops');
    }
    const root = await setup(() => (
      <>
        <ErrorBoundary>
          <Throws />
        </ErrorBoundary>
        <Text text="A" />
        <Text text="B" />
        <Text text="C" />
      </>
    ));
    startTransition(() => set.page(1));
    await waitFor(['A']);
    ReactNoop.flushSync(() => set.input('1'));
    await waitFor(['B']);
    ReactNoop.flushSync(() => set.input('2'));
    // At the end, React tries again without pausing, like after every error.
    await waitForAll(['C', 'A', 'B', 'C']);
    expect(root).toMatchRenderedOutput('[2]Caught: OopsABC');
  });

  it('tries again after an error that was handled next to missing data', async () => {
    class ErrorBoundary extends React.Component {
      state = {hasError: false};
      static getDerivedStateFromError() {
        return {hasError: true};
      }
      render() {
        return this.state.hasError ? 'Caught' : this.props.children;
      }
    }
    let isBroken = true;
    function Widget() {
      if (isBroken) {
        throw new Error('Oops');
      }
      return 'Works';
    }
    let resolve;
    const promise = new Promise(_resolve => {
      resolve = _resolve;
    });
    function Data() {
      return React.use(promise);
    }
    const root = ReactNoop.createRoot();
    await act(() =>
      root.render(
        <Suspense fallback="Loading">
          <ErrorBoundary>
            <Widget />
          </ErrorBoundary>
          <Data />
        </Suspense>,
      ),
    );
    expect(root).toMatchRenderedOutput('Loading');
    isBroken = false;
    await act(() => resolve('Data'));
    expect(root).toMatchRenderedOutput('WorksData');
  });

  // @gate enableSuspenseList
  it('continues inside of a row of a list', async () => {
    const root = await setup(() => (
      <React.unstable_SuspenseList revealOrder="forwards" tail="visible">
        <Suspense fallback="Loading...">
          <Text text="A" />
        </Suspense>
        <Suspense fallback="Loading...">
          <Text text="B" />
          <Text text="C" />
          <Text text="D" />
        </Suspense>
      </React.unstable_SuspenseList>
    ));
    startTransition(() => set.page(1));
    await waitFor(['A', 'B']);
    ReactNoop.flushSync(() => set.input('1'));
    await waitFor(['C']);
    ReactNoop.flushSync(() => set.input('2'));
    await waitForAll(['D']);
    expect(root).toMatchRenderedOutput('[2]ABCD');
  });

  it('keeps ids unique', async () => {
    const ids = [];
    function Id() {
      const id = React.useId();
      Scheduler.log('Id');
      React.useLayoutEffect(() => {
        ids.push(id);
      }, [id]);
      return null;
    }
    await setup(() => [1, 2, 3, 4].map(key => <Id key={key} />));
    startTransition(() => set.page(1));
    await waitFor(['Id', 'Id']);
    ReactNoop.flushSync(() => set.input('x'));
    await act(() => {});
    Scheduler.unstable_clearLog();
    expect(ids.length).toBe(4);
    expect(new Set(ids).size).toBe(4);
  });

  it('uses the latest function in an effect event', async () => {
    const seen = [];
    function Component({page}) {
      const onEffect = React.useEffectEvent(() => seen.push(page));
      React.useEffect(() => {
        onEffect();
      }, [page]);
      return <Text text={'page' + page} />;
    }
    await setup(page => (
      <>
        <Component page={page} />
        <Text text={'rest' + page} />
      </>
    ));
    for (let page = 1; page <= 3; page++) {
      startTransition(() => set.page(page));
      await waitFor(['page' + page]);
      ReactNoop.flushSync(() => set.input('x' + page));
      await act(() => {});
      Scheduler.unstable_clearLog();
    }
    expect(seen).toEqual([1, 2, 3]);
  });

  it('continues after a lazy component loads', async () => {
    let load;
    const Lazy = React.lazy(
      () =>
        new Promise(resolve => {
          load = () => resolve({default: Text});
        }),
    );
    const root = await setup(() => (
      <>
        <Text text="A" />
        <Lazy text="Lazy" />
        <Text text="B" />
      </>
    ));
    await act(() => startTransition(() => set.page(1)));
    assertLog(['A', 'B']);
    ReactNoop.flushSync(() => set.input('x'));
    expect(root).toMatchRenderedOutput('[x]');
    await act(() => load());
    assertLog(['Lazy']);
    expect(root).toMatchRenderedOutput('[x]ALazyB');
  });

  // The comparison ignores the input, like one that ignores an inline event handler. It's
  // only told about props that are on the page, so what was interrupted can't count.
  describe('if the comparison of a memo component ignores a prop', () => {
    let compared;
    let Row;

    beforeEach(() => {
      compared = [];
      Row = React.memo(
        ({text, input}) => <Text text={text + input} />,
        (prev, next) => {
          compared.push(prev.text + prev.input);
          return prev.text === next.text;
        },
      );
    });

    async function interrupt(renderRows) {
      function App() {
        const [state, setState] = useState({input: 'x', page: 0});
        set.state = setState;
        return renderRows(state);
      }
      const root = ReactNoop.createRoot();
      await act(() => root.render(<App />));
      Scheduler.unstable_clearLog();
      startTransition(() => set.state(s => ({...s, page: 1})));
      await waitFor(['A1x', 'B1x']);
      ReactNoop.flushSync(() => set.state(s => ({...s, input: 'y'})));
      Scheduler.unstable_clearLog();
      await waitForAll(['A1y', 'B1y', 'C1y']);
      // None of these were ever on the page.
      expect(compared.filter(props => props.endsWith('1x'))).toEqual([]);
      return root;
    }

    it('updates with the latest value', async () => {
      const root = await interrupt(({input, page}) =>
        ['A', 'B', 'C'].map(name => (
          <Row key={name} text={name + page} input={input} />
        )),
      );
      expect(root).toMatchRenderedOutput('A1yB1yC1y');
    });

    it('updates with the latest value inside of other elements', async () => {
      const root = await interrupt(({input, page}) => (
        <div>
          {['A', 'B', 'C'].map(name => (
            <p key={name}>
              <Row text={name + page} input={input} />
            </p>
          ))}
        </div>
      ));
      expect(root).toMatchRenderedOutput(
        <div>
          <p>A1y</p>
          <p>B1y</p>
          <p>C1y</p>
        </div>,
      );
    });

    it('mounts with the latest value', async () => {
      const root = await interrupt(({input, page}) =>
        page === 0
          ? null
          : ['A', 'B', 'C'].map(name => (
              <Row key={name} text={name + page} input={input} />
            )),
      );
      expect(root).toMatchRenderedOutput('A1yB1yC1y');
    });
  });

  it('keeps a memo component with its own comparison if its props are the same', async () => {
    const Row = React.memo(
      ({text}) => <Text text={text} />,
      (prev, next) => prev.text === next.text,
    );
    function App() {
      const [state, setState] = useState({input: '', page: 0});
      set.state = setState;
      return ['A', 'B', 'C'].map(name => (
        <Row key={name} text={name + state.page} />
      ));
    }
    const root = ReactNoop.createRoot();
    await act(() => root.render(<App />));
    Scheduler.unstable_clearLog();
    startTransition(() => set.state(s => ({...s, page: 1})));
    await waitFor(['A1', 'B1']);
    ReactNoop.flushSync(() => set.state(s => ({...s, input: 'x'})));
    Scheduler.unstable_clearLog();
    await waitForAll(['C1']);
    expect(root).toMatchRenderedOutput('A1B1C1');
  });

  it('renders again if a store changed that was read while an Activity appears', async () => {
    let value = 0;
    const seen = [];
    // Nothing is subscribed while it's hidden, so only React can notice the change.
    const subscribe = () => () => {};
    function Reader() {
      const current = React.useSyncExternalStore(subscribe, () => value);
      Scheduler.log('Reader ' + current);
      React.useLayoutEffect(() => {
        seen.push(current);
      });
      return current;
    }
    function App() {
      const [isVisible, setIsVisible] = useState(true);
      set.isVisible = setIsVisible;
      return (
        <>
          <React.Activity mode={isVisible ? 'visible' : 'hidden'}>
            <Reader />
          </React.Activity>
          <Text text={'Slow ' + isVisible} />
        </>
      );
    }
    const root = ReactNoop.createRoot();
    await act(() =>
      root.render(
        <>
          <Input />
          <App />
        </>,
      ),
    );
    Scheduler.unstable_clearLog();
    seen.length = 0;
    await act(async () => {
      // What's in it doesn't get to render before it appears again. So that includes the
      // lane of this update, which is a synchronous one.
      ReactNoop.flushSync(() => set.isVisible(false));
      assertLog(['Slow false']);
      startTransition(() => set.isVisible(true));
      await waitFor(['Reader 0']);
      ReactNoop.flushSync(() => set.input('x'));
      value = 1;
    });
    Scheduler.unstable_clearLog();
    // The old value doesn't get on the page again.
    expect(seen).toEqual([1]);
  });

  // @gate enableSuspenseList
  it('renders a suspended row of a list once more, not again and again', async () => {
    const never = new Promise(() => {});
    function Data() {
      Scheduler.log('Data');
      return React.use(never);
    }
    function Content() {
      const [count, setCount] = useState(0);
      set.count = setCount;
      return <Text text={'Content ' + count} />;
    }
    function Row() {
      const [isWaiting, setIsWaiting] = useState(false);
      set.isWaiting = setIsWaiting;
      return (
        <Suspense fallback="Loading">
          <Content />
          {isWaiting ? <Data /> : null}
        </Suspense>
      );
    }
    function Slow({name}) {
      const [count, setCount] = useState(0);
      set[name] = setCount;
      return <Text text={name + count} />;
    }
    const root = ReactNoop.createRoot();
    await act(() =>
      root.render(
        <>
          <React.unstable_SuspenseList revealOrder="forwards" tail="visible">
            <Row />
            <div />
          </React.unstable_SuspenseList>
          <Slow name="A" />
          <Slow name="B" />
        </>,
      ),
    );
    Scheduler.unstable_clearLog();
    await act(async () => {
      startTransition(() => {
        set.count(1);
        set.A(1);
        set.B(1);
      });
      await waitFor(['Content 1', 'A1']);
      // The row suspends, while the paused render still has its content.
      ReactNoop.flushSync(() => set.isWaiting(true));
      Scheduler.unstable_clearLog();
      // A1 was finished already.
      await waitForAll(['Content 1', 'Data', 'B1']);
    });
    assertLog([]);
  });

  it('keeps what finished in a boundary that would show its fallback', async () => {
    const resolve = {};
    const promises = {};
    function Data({name}) {
      if (promises[name] === undefined) {
        promises[name] = new Promise(r => (resolve[name] = () => r(name)));
      }
      return <Text text={React.use(promises[name])} />;
    }
    function App() {
      const [page, setPage] = useState(0);
      set.page = setPage;
      return (
        <>
          <Input />
          <Suspense fallback={<Text text="Loading" />}>
            <Text text={'A' + page} />
            {page === 1 ? <Data name="1" /> : null}
            <Text text={'B' + page} />
            {page === 1 ? <Data name="2" /> : null}
            <Text text={'C' + page} />
          </Suspense>
        </>
      );
    }
    const root = ReactNoop.createRoot();
    await act(() => root.render(<App />));
    assertLog(['A0', 'B0', 'C0']);
    // The boundary is already on the screen, so the transition waits.
    await act(() => startTransition(() => set.page(1)));
    Scheduler.unstable_clearLog();
    expect(root).toMatchRenderedOutput('[]A0B0C0');
    ReactNoop.flushSync(() => set.input('x'));
    Scheduler.unstable_clearLog();
    await act(() => resolve[2]());
    const second = Scheduler.unstable_clearLog();
    expect(root).toMatchRenderedOutput('[x]A0B0C0');
    await act(() => resolve[1]());
    const last = Scheduler.unstable_clearLog();
    expect(second.filter(text => text !== 'Loading')).toEqual(['2']);
    expect(last).toEqual(['1']);
    expect(root).toMatchRenderedOutput('[x]A11B12C1');
  });

  it('lets go of paused work when the root renders something else', async () => {
    const root = await setup(() => (
      <>
        <Text text="A" />
        <Text text="B" />
      </>
    ));
    startTransition(() => set.page(1));
    await waitFor(['A']);
    ReactNoop.flushSync(() => set.input('x'));
    ReactNoop.flushSync(() => root.render('done'));
    await waitForAll([]);
    expect(root).toMatchRenderedOutput('done');
  });

  describe('what is kept behind a fallback', () => {
    function createData() {
      let resolve;
      const promise = new Promise(r => (resolve = r));
      return {
        Data: () => <i>{React.use(promise)}</i>,
        resolve: () => resolve('data'),
      };
    }

    it('is dropped if the boundary shows something else', async () => {
      const {Data, resolve} = createData();
      let created = 0;
      const Stateful = React.memo(() => {
        const [id] = React.useState(() => ++created);
        return <b>{id}</b>;
      });
      const App = ({isOpen}) => (
        <React.Suspense fallback="loading">
          {isOpen ? (
            <>
              <Stateful />
              <Data />
            </>
          ) : null}
        </React.Suspense>
      );
      const root = ReactNoop.createRoot();
      await act(() => root.render(<App isOpen={true} />));
      await act(() => root.render(<App isOpen={false} />));
      expect(root).toMatchRenderedOutput(null);
      const before = created;
      await act(() => resolve());
      await act(() => root.render(<App isOpen={true} />));
      // It was closed since, so this is a new one.
      expect(created).toBe(before + 1);
    });

    it('is not shown with an update that it never got', async () => {
      const {Data, resolve} = createData();
      let store = 'old';
      const listeners = new Set();
      class Subscribed extends React.Component {
        state = {value: store};
        UNSAFE_componentWillMount() {
          this.listener = () => this.setState({value: store});
          listeners.add(this.listener);
        }
        componentDidMount() {
          mounted.push(this.state.value);
        }
        render() {
          return <b>{this.state.value}</b>;
        }
      }
      const mounted = [];
      const root = ReactNoop.createRoot();
      await act(() =>
        root.render(
          <React.Suspense fallback="loading">
            <Subscribed />
            <Data />
          </React.Suspense>,
        ),
      );
      if (__DEV__) {
        // It says that an update to something that hasn't mounted is lost.
        spyOnDev(console, 'error').mockImplementation(() => {});
      }
      await act(() => {
        store = 'new';
        listeners.forEach(listener => listener());
      });
      if (__DEV__) {
        console.error.mockRestore();
      }
      await act(() => resolve());
      expect(mounted).toEqual(['new']);
      expect(root).toMatchRenderedOutput(
        <>
          <b>new</b>
          <i>data</i>
        </>,
      );
    });

    it('renders again after an error', async () => {
      const first = createData();
      const second = createData();
      let source = 'old';
      let shouldThrow = false;
      const Reads = () => <b>{source}</b>;
      const Throws = () => {
        if (shouldThrow) {
          shouldThrow = false;
          throw new Error('Changed while it rendered');
        }
        return null;
      };
      // It mounts once the data is there.
      const First = () => (
        <>
          {first.Data()}
          <Throws />
        </>
      );
      const root = ReactNoop.createRoot();
      await act(() =>
        root.render(
          <>
            <React.Suspense fallback="loading">
              <First />
            </React.Suspense>
            <React.Suspense fallback="loading">
              <Reads />
              <second.Data />
            </React.Suspense>
          </>,
        ),
      );
      // It says that it could recover.
      const spy = jest.spyOn(console, 'error').mockImplementation(() => {});
      await act(() => {
        source = 'new';
        shouldThrow = true;
        first.resolve();
        second.resolve();
      });
      spy.mockRestore();
      expect(root).toMatchRenderedOutput(
        <>
          <i>data</i>
          <b>new</b>
          <i>data</i>
        </>,
      );
    });
  });

  // @gate enableProfilerTimer && enableProfilerCommitHooks
  it('profiles each render once if it was paused', async () => {
    const calls = {onRender: [], onCommit: [], onPostCommit: []};
    const setters = {};
    const Slow = ({name, ms}) => {
      Scheduler.unstable_advanceTime(ms);
      Scheduler.log(name);
      React.useLayoutEffect(() => {
        Scheduler.unstable_advanceTime(3);
      }, [name]);
      React.useEffect(() => {
        Scheduler.unstable_advanceTime(30);
      }, [name]);
      return name;
    };
    const Urgent = React.memo(() => {
      const [count, setCount] = React.useState(0);
      setters.count = setCount;
      Scheduler.unstable_advanceTime(1);
      React.useLayoutEffect(() => {
        Scheduler.unstable_advanceTime(2);
      }, [count]);
      React.useEffect(() => {
        Scheduler.unstable_advanceTime(20);
      }, [count]);
      return count;
    });
    function App() {
      const [page, setPage] = React.useState(0);
      setters.page = setPage;
      return (
        <React.Profiler
          id="app"
          onRender={(id, phase, actual, base) =>
            calls.onRender.push([actual, base])
          }
          onCommit={(id, phase, duration) => calls.onCommit.push(duration)}
          onPostCommit={(id, phase, duration) =>
            calls.onPostCommit.push(duration)
          }>
          <div>
            <Slow name={'a' + page} ms={5} />
            <Urgent />
          </div>
          <Slow name={'b' + page} ms={7} />
          <Slow name={'c' + page} ms={3} />
        </React.Profiler>
      );
    }
    const root = ReactNoop.createRoot();
    await act(() => root.render(<App />));
    Scheduler.unstable_clearLog();
    calls.onRender = [];
    calls.onCommit = [];
    calls.onPostCommit = [];
    await act(async () => {
      startTransition(() => setters.page(1));
      await waitFor(['a1', 'b1']);
      // The div had finished, and completes again because of this.
      ReactNoop.flushSync(() => setters.count(1));
    });
    Scheduler.unstable_clearLog();
    expect(calls).toEqual({
      onRender: [
        [1, 16],
        [15, 16],
      ],
      onCommit: [2, 9],
      onPostCommit: [20, 90],
    });
  });
});

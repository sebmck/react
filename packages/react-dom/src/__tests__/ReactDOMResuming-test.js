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
let startTransition;
let useState;
let Activity;
let Suspense;

// A transition is paused, and what interrupts it is an event or hydration.
describe('ReactDOMResuming', () => {
  let container;

  beforeEach(() => {
    jest.resetModules();
    React = require('react');
    ReactDOM = require('react-dom');
    ReactDOMClient = require('react-dom/client');
    ReactDOMServer = require('react-dom/server');
    Scheduler = require('scheduler');
    ({startTransition, useState, Activity, Suspense} = React);
    ({act, assertLog, waitFor, waitForAll} = require('internal-test-utils'));
    container = document.createElement('div');
    document.body.appendChild(container);
  });

  afterEach(() => {
    document.body.removeChild(container);
  });

  const boundaries = {
    Suspense: ({children}) => (
      <Suspense fallback="Loading">{children}</Suspense>
    ),
    Activity: ({children}) => <Activity>{children}</Activity>,
  };

  Object.keys(boundaries).forEach(name => {
    it(`hydrates ${name} for a click while a transition is paused`, async () => {
      const Boundary = boundaries[name];
      let setPage;
      function Text({text}) {
        Scheduler.log(text);
        return <i>{text}</i>;
      }
      function Button() {
        const [clicks, setClicks] = useState(0);
        Scheduler.log('Button' + clicks);
        return <button onClick={() => setClicks(c => c + 1)}>{clicks}</button>;
      }
      const dehydrated = (
        <Boundary>
          <Button />
        </Boundary>
      );
      function Page() {
        const [page, _setPage] = useState(0);
        setPage = _setPage;
        return ['A', 'B', 'C'].map(key => <Text key={key} text={key + page} />);
      }
      function App() {
        return (
          <>
            <p>
              <Page />
            </p>
            {dehydrated}
          </>
        );
      }
      container.innerHTML = ReactDOMServer.renderToString(<App />);
      Scheduler.unstable_clearLog();
      const button = container.getElementsByTagName('button')[0];
      const text = () => container.getElementsByTagName('p')[0].textContent;

      await act(async () => {
        ReactDOMClient.hydrateRoot(container, <App />);
        // Hydrates the shell, but not the boundary.
        await waitFor(['A0', 'B0', 'C0']);

        startTransition(() => setPage(1));
        await waitFor(['A1']);
        expect(text()).toBe('A0B0C0');
        button.click();
        await null;
        // The click hydrates the boundary first, then updates it.
        expect(button.textContent).toBe('1');
        expect(text()).toBe('A0B0C0');
        assertLog(['Button0', 'Button1']);
        button.click();
        await null;
        expect(button.textContent).toBe('2');
        assertLog(['Button2']);
        await waitForAll(['B1', 'C1']);
      });
      expect(text()).toBe('A1B1C1');
      // It's the server's node, and still works.
      expect(container.getElementsByTagName('button')[0]).toBe(button);
      expect(button.textContent).toBe('2');
      await act(() => button.click());
      assertLog(['Button3']);
      expect(button.textContent).toBe('3');
    });
  });

  it('handles every click while a transition is paused', async () => {
    let setPage;
    function Text({text}) {
      Scheduler.log(text);
      return <i>{text}</i>;
    }
    function Button({page}) {
      const [clicks, setClicks] = useState(0);
      return (
        <button onClick={() => setClicks(c => c + 1)}>
          {clicks}:{page}
        </button>
      );
    }
    function App() {
      const [page, _setPage] = useState(0);
      setPage = _setPage;
      return (
        <div>
          <Button page={page} />
          {['A', 'B', 'C'].map(key => (
            <Text key={key} text={key + page} />
          ))}
        </div>
      );
    }
    const root = ReactDOMClient.createRoot(container);
    await act(() => root.render(<App />));
    assertLog(['A0', 'B0', 'C0']);
    const button = container.getElementsByTagName('button')[0];

    await act(async () => {
      // The transition has already rendered the button.
      startTransition(() => setPage(1));
      await waitFor(['A1']);
      for (let clicks = 1; clicks <= 4; clicks++) {
        button.click();
        await null;
        expect(button.textContent).toBe(clicks + ':0');
      }
      await waitForAll(['B1', 'C1']);
    });
    expect(button.textContent).toBe('4:1');
    await act(() => button.click());
    expect(button.textContent).toBe('5:1');
  });

  it('keeps finished parts of a page if typing renders what is above it', async () => {
    const created = [];
    const createElement = document.createElement;
    const spy = jest
      .spyOn(document, 'createElement')
      .mockImplementation(function (type) {
        created.push(type);
        return createElement.apply(document, arguments);
      });
    const Row = React.memo(function Row({text}) {
      const [clicks, setClicks] = useState(0);
      Scheduler.log(text);
      return (
        <button onClick={() => setClicks(clicks + 1)}>
          {text}:{clicks}
        </button>
      );
    });
    function Page() {
      return (
        <main>
          <section>
            <Row text="A" />
            <Row text="B" />
          </section>
          <section>
            <Row text="C" />
            <Row text="D" />
          </section>
        </main>
      );
    }
    let setApp;
    function App() {
      const [app, _setApp] = useState({input: '', page: 0});
      setApp = _setApp;
      return (
        <>
          <p>{app.input}</p>
          {app.page === 1 && <Page />}
        </>
      );
    }
    const root = ReactDOMClient.createRoot(container);
    await act(() => root.render(<App />));
    created.length = 0;

    await act(async () => {
      startTransition(() => setApp(app => ({...app, page: 1})));
      await waitFor(['A', 'B', 'C']);
      ReactDOM.flushSync(() => setApp(app => ({...app, input: 'x'})));
      expect(container.innerHTML).toBe('<p>x</p>');
      // Continue for a bit, so that it's interrupted a second time.
      await waitFor(['D']);
      ReactDOM.flushSync(() => setApp(app => ({...app, input: 'xy'})));
      expect(container.innerHTML).toBe('<p>xy</p>');
      await waitForAll([]);
    });
    spy.mockRestore();
    expect(created.filter(type => type === 'button').length).toBe(4);
    const buttons = container.querySelectorAll('button');
    expect(buttons.length).toBe(4);
    for (let i = 0; i < buttons.length; i++) {
      await act(() => buttons[i].click());
      assertLog([['A', 'B', 'C', 'D'][i]]);
    }
    expect(container.textContent).toBe('xyA:1B:1C:1D:1');
    await act(() => setApp(app => ({...app, page: 0})));
    expect(container.innerHTML).toBe('<p>xy</p>');
  });

  // What the transition shows in the app.
  const getSections = ({Row, value}) => [
    <section key={1}>
      <Row text="A" value={value} />
      <Row text="B" value={value} />
    </section>,
    <section key={2}>
      <Row text="C" value={value} />
      <Row text="D" value={value} />
      <Row text="E" value={value} />
    </section>,
  ];
  const pages = {
    'a page that replaces another one': (page, Row, Page) =>
      page === 1 ? <Page /> : <i>old</i>,
    'a page that is added': (page, Row, Page) => page === 1 && <Page />,
    'a page of elements': (page, Row) =>
      page === 1 && <article>{getSections({Row, value: 0})}</article>,
    'a page with memo': (page, Row, Page, MemoPage) =>
      page === 1 ? <MemoPage /> : null,
    'a page of a router': (page, Row, Page, MemoPage, Router) => (
      <Router index={page} />
    ),
  };

  async function interruptPage(page, isClass, yields) {
    const FunctionRow = React.memo(({text, value}) => {
      const [clicks] = useState(0);
      Scheduler.log(text);
      return <button>{text + value + clicks}</button>;
    });
    class ClassRow extends React.PureComponent {
      state = {clicks: 0};
      render() {
        const {text, value} = this.props;
        Scheduler.log(text);
        return <button>{text + value + this.state.clicks}</button>;
      }
    }
    const Row = isClass ? ClassRow : FunctionRow;
    const Page = () => <article>{getSections({Row, value: 0})}</article>;
    const MemoPage = React.memo(Page);
    const Router = ({index}) => (index === 1 ? <Page /> : <i>old</i>);
    let setApp;
    const App = () => {
      const [state, _setApp] = useState({input: '', page: 0});
      setApp = next => _setApp(app => ({...app, ...next}));
      return (
        <>
          <p>{state.input}</p>
          {pages[page](state.page, Row, Page, MemoPage, Router)}
        </>
      );
    };
    const root = ReactDOMClient.createRoot(container);
    await act(() => root.render(<App />));
    Scheduler.unstable_clearLog();
    const log = [];
    const takeLog = () => log.push(...Scheduler.unstable_clearLog());
    const renderUntil = async text => {
      await null;
      while (!log.includes(text) && Scheduler.unstable_hasPendingWork()) {
        Scheduler.unstable_flushNumberOfYields(yields);
        takeLog();
      }
    };
    await act(async () => {
      startTransition(() => setApp({page: 1}));
      await renderUntil('C');
      ReactDOM.flushSync(() => setApp({input: 'x'}));
      await renderUntil('D');
      ReactDOM.flushSync(() => setApp({input: 'xy'}));
      await renderUntil('E');
    });
    takeLog();
    expect(container.querySelector('p').textContent).toBe('xy');
    expect(container.querySelectorAll('button').length).toBe(5);
    await act(() => root.unmount());
    return log.join('');
  }

  Object.keys(pages).forEach(page => {
    [false, true].forEach(isClass => {
      it(`keeps finished ${isClass ? 'classes' : 'functions'} of ${page}`, async () => {
        // Nothing in it renders twice, however far it got before it was interrupted.
        for (let yields = 1; yields < 4; yields++) {
          expect(await interruptPage(page, isClass, yields)).toBe('ABCDE');
        }
      });
    });
  });

  it('selects the right option if the default changed during a pause', async () => {
    const Choice = React.memo(function Choice({value}) {
      return <option value={value}>{value}</option>;
    });
    function Text({text}) {
      Scheduler.log(text);
      return text;
    }
    let setApp;
    function App() {
      const [app, _setApp] = useState({preset: 'two', page: 0});
      setApp = _setApp;
      return (
        app.page === 1 && (
          <>
            <select defaultValue={app.preset}>
              <Choice value="one" />
              <Choice value="two" />
            </select>
            <Text text="A" />
            <Text text="B" />
          </>
        )
      );
    }
    const root = ReactDOMClient.createRoot(container);
    await act(() => root.render(<App />));
    await act(async () => {
      startTransition(() => setApp(app => ({...app, page: 1})));
      await waitFor(['A']);
      ReactDOM.flushSync(() => setApp(app => ({...app, preset: 'one'})));
      await waitForAll(['A', 'B']);
    });
    const [one, two] = container.querySelectorAll('option');
    expect(container.querySelector('select').value).toBe('one');
    expect([one.defaultSelected, two.defaultSelected]).toEqual([true, false]);
  });

  it('shows that a form is pending if its status mounts in a paused render', async () => {
    const {useFormStatus} = require('react-dom');
    let setShown;
    let finishAction;
    function Status() {
      const {pending} = useFormStatus();
      Scheduler.log(pending ? 'pending' : 'idle');
      return <i>{pending ? 'pending' : 'idle'}</i>;
    }
    function Later() {
      Scheduler.log('Later');
      return null;
    }
    function Fields() {
      const [shown, _setShown] = useState(false);
      setShown = _setShown;
      return React.useDeferredValue(shown) ? (
        <>
          <Status />
          <Later />
          <Later />
        </>
      ) : null;
    }
    const formRef = React.createRef();
    const action = () => new Promise(resolve => (finishAction = resolve));
    const root = ReactDOMClient.createRoot(container);
    await act(() =>
      root.render(
        <form ref={formRef} action={action}>
          <Fields />
        </form>,
      ),
    );

    await act(async () => {
      setShown(true);
      await waitFor(['idle', 'Later']);
      formRef.current.requestSubmit();
    });
    Scheduler.unstable_clearLog();
    expect(container.textContent).toBe('pending');
    await act(() => finishAction());
    Scheduler.unstable_clearLog();
    expect(container.textContent).toBe('idle');
  });

  // With many children, React goes straight to the only one that has work. If an
  // earlier attempt had worked on others, those must not be used.
  it('inserts in the right place if a long list goes back to what it was', async () => {
    const set = {};
    function Row({label}) {
      Scheduler.log('Row ' + label);
      return label === 'first' ? <li>first</li> : null;
    }
    function Slow({name}) {
      Scheduler.log('Slow ' + name);
      return null;
    }
    function Counter() {
      const [count, setCount] = useState(0);
      set.count = setCount;
      return count === 0 ? null : <li>{`/${count}/`}</li>;
    }
    const fillers = Array.from({length: 40}, (_, i) => <li key={i}>.</li>);
    const counter = <Counter key="counter" />;
    function App() {
      const [label, setLabel] = useState('first');
      set.label = setLabel;
      return (
        <ul>
          {[
            ...fillers,
            counter,
            <Row key="row" label={label} />,
            <Slow key="slow1" name="1" />,
            <Slow key="slow2" name="2" />,
          ]}
        </ul>
      );
    }
    const root = ReactDOMClient.createRoot(container);
    await act(() => root.render(<App />));
    Scheduler.unstable_clearLog();
    await act(async () => {
      startTransition(() => {
        set.count(1);
        set.label('second');
      });
      await waitFor(['Row second', 'Slow 1']);
      ReactDOM.flushSync(() => set.label('first'));
    });
    const dots = '.'.repeat(40);
    expect(container.textContent).toBe(dots + '/1/first');
    await act(() => set.count(2));
    expect(container.textContent).toBe(dots + '/2/first');
    Scheduler.unstable_clearLog();
  });

  describe('with many parents around what a paused render has to keep track of', () => {
    const COUNT = 50;
    const set = {};

    // Interrupts a transition, and returns how often `method` was called for that. Times
    // would depend on the machine.
    async function countCalls(prototype, method, depth, renderItem, expected) {
      function Slow({name, page}) {
        Scheduler.log('Slow ' + name);
        return null;
      }
      function App() {
        const [page, setPage] = useState(0);
        const [text, setText] = useState('');
        set.page = setPage;
        set.text = setText;
        let items = Array.from({length: COUNT}, (_, i) =>
          renderItem(i, page, text),
        );
        for (let i = 0; i < depth; i++) {
          items = <div>{items}</div>;
        }
        return (
          <>
            {items}
            <Slow name="1" page={page} />
            <Slow name="2" page={page} />
          </>
        );
      }
      const root = ReactDOMClient.createRoot(container);
      await act(() => root.render(<App />));
      Scheduler.unstable_clearLog();
      let calls;
      await act(async () => {
        startTransition(() => set.page(1));
        await waitFor(['Slow 1']);
        const spy = jest.spyOn(prototype, method);
        try {
          ReactDOM.flushSync(() => set.text('typed'));
          calls = spy.mock.calls.length;
        } finally {
          spy.mockRestore();
        }
      });
      Scheduler.unstable_clearLog();
      expect(container.textContent).toBe(expected.repeat(COUNT));
      await act(() => root.unmount());
      return calls;
    }

    it('only goes to each of them once for all classes that render', async () => {
      class Item extends React.Component {
        render() {
          return this.props.text + this.props.page;
        }
      }
      const renderItem = (i, page, text) => (
        <Item key={i} page={page} text={text} />
      );
      const count = depth =>
        countCalls(WeakMap.prototype, 'get', depth, renderItem, 'typed1');
      const calls = await count(20);
      expect(calls).toBeGreaterThan(0);
      expect((await count(80)) - calls).toBeLessThan(60 * 10);
    });

    it('only goes to each of them once for all boundaries that suspended', async () => {
      let resolve;
      let promise;
      function Data() {
        return React.use(promise);
      }
      const renderItem = (i, page, text) => (
        <Suspense key={i} fallback={text + page}>
          {page === 1 ? <Data /> : null}
        </Suspense>
      );
      const count = async depth => {
        promise = new Promise(r => (resolve = r));
        const result = await countCalls(
          // It remembers which parents it was at.
          Set.prototype,
          'add',
          depth,
          renderItem,
          // The transition still waits.
          '',
        );
        await act(() => resolve(''));
        return result;
      };
      const calls = await count(20);
      expect(calls).toBeGreaterThan(0);
      expect((await count(80)) - calls).toBeLessThan(60 * 10);
    });
  });

  // Reads the children of a fragment in every effect, and compares them with the page.
  function createFragmentReader() {
    let instance = null;
    const seen = [];
    function read(when) {
      const nodes = [];
      const observer = {
        observe: node => nodes.push(node.id),
        unobserve() {},
      };
      instance.observeUsing(observer);
      instance.unobserveUsing(observer);
      const onPage = Array.from(container.querySelectorAll('[id]'));
      seen.push([when, nodes.join(' '), onPage.map(n => n.id).join(' ')]);
    }
    return {
      seen,
      useRead() {
        React.useLayoutEffect(() => read('layout'));
        React.useEffect(() => read('passive'));
      },
      ref: node => {
        instance = node;
      },
    };
  }

  function expectSameAsPage(seen) {
    expect(seen.map(([when, fragment]) => [when, fragment])).toEqual(
      seen.map(([when, , page]) => [when, page]),
    );
  }

  it('reads the new nodes in effects after a transition that suspended', async () => {
    let resolve;
    const promise = new Promise(r => (resolve = r));
    const reader = createFragmentReader();
    const Data = ({wait}) => (wait ? React.use(promise) : null);
    function Page({page}) {
      reader.useRead();
      return (
        <React.Fragment ref={reader.ref}>
          {page === 0 ? <b id="old" /> : <i id="new" />}
        </React.Fragment>
      );
    }
    let setPage;
    function App() {
      const [page, _setPage] = useState(0);
      setPage = _setPage;
      return (
        <Suspense fallback="Loading">
          <Page page={page} />
          <Data wait={page === 1} />
        </Suspense>
      );
    }
    const root = ReactDOMClient.createRoot(container);
    await act(() => root.render(<App />));
    reader.seen.length = 0;
    await act(() => startTransition(() => setPage(1)));
    expect(container.innerHTML).toBe('<b id="old"></b>');
    await act(() => resolve('data'));
    expect(container.innerHTML).toBe('<i id="new"></i>data');
    expect(reader.seen.length).toBe(2);
    expectSameAsPage(reader.seen);
  });

  it('reads the new nodes in effects if an update interrupted the transition', async () => {
    const reader = createFragmentReader();
    const Item = React.memo(({id}) => {
      Scheduler.log(id);
      return <span id={id} />;
    });
    const set = {};
    function App() {
      const [items, setItems] = useState(['a', 'b', 'c', 'd']);
      const [input, setInput] = useState('');
      set.items = setItems;
      set.input = setInput;
      reader.useRead();
      return (
        <div title={input}>
          <React.Fragment ref={reader.ref}>
            {items.map(id => (
              <Item key={id} id={id} />
            ))}
          </React.Fragment>
        </div>
      );
    }
    const root = ReactDOMClient.createRoot(container);
    await act(() => root.render(<App />));
    Scheduler.unstable_clearLog();
    reader.seen.length = 0;
    await act(async () => {
      startTransition(() => set.items(['a', 'x', 'y', 'd']));
      await waitFor(['x']);
      ReactDOM.flushSync(() => set.input('typing'));
    });
    Scheduler.unstable_clearLog();
    await act(async () => {
      startTransition(() => set.items(['a', 'z', 'w', 'x']));
      await waitFor(['z']);
      startTransition(() => set.items(['a', 'z', 'x']));
    });
    Scheduler.unstable_clearLog();
    expect(container.textContent).toBe('');
    expect(reader.seen.length).toBeGreaterThan(3);
    expectSameAsPage(reader.seen);
  });

  it('updates the status of a form in what was mounted while its action finished', async () => {
    let setShow;
    let setText;
    let finish;
    function Status() {
      return ReactDOM.useFormStatus().pending ? 'pending' : 'idle';
    }
    function Row() {
      const [show, _setShow] = useState(false);
      setShow = _setShow;
      return show ? <Status /> : null;
    }
    function Text({text}) {
      Scheduler.log(text);
      return null;
    }
    function Texts() {
      const [text, _setText] = useState('A');
      setText = _setText;
      return (
        <>
          <Text text={text + 1} />
          <Text text={text + 2} />
        </>
      );
    }
    async function action() {
      await new Promise(resolve => (finish = resolve));
      startTransition(() => setText('B'));
    }
    const root = ReactDOMClient.createRoot(container);
    await act(() =>
      root.render(
        <>
          <form action={action}>
            <p>
              <Row />
            </p>
            <div>
              <Status />
            </div>
          </form>
          <Texts />
        </>,
      ),
    );
    assertLog(['A1', 'A2']);
    await act(() => container.querySelector('form').requestSubmit());
    finish();
    await waitFor(['B1']);
    ReactDOM.flushSync(() => setShow(true));
    expect(container.textContent).toBe('pendingpending');
    await waitForAll(['B2']);
    expect(container.textContent).toBe('idleidle');
  });

  // @gate enableSuspenseList
  it('commits a transition once if a SuspenseList in it was finished before', async () => {
    let commits = 0;
    global.__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
      supportsFiber: true,
      inject: () => 1,
      onCommitFiberRoot: () => commits++,
      onPostCommitFiberRoot() {},
      onCommitFiberUnmount() {},
      onScheduleFiberRoot() {},
    };
    try {
      jest.resetModules();
      React = require('react');
      ReactDOM = require('react-dom');
      ReactDOMClient = require('react-dom/client');
      Scheduler = require('scheduler');
      ({act, waitFor} = require('internal-test-utils'));
      const List = React.unstable_SuspenseList;
      const set = {};
      const never = new Promise(() => {});
      const Counter = ({name}) => {
        const [count, setCount] = React.useState(0);
        set[name] = setCount;
        Scheduler.log(name + count);
        return name + count + ' ';
      };
      const Inner = React.memo(() => (
        <List revealOrder="together">
          <Counter name="Inner" />
          <i />
        </List>
      ));
      const Data = () => React.use(never);
      const Row = () => {
        const [isWaiting, setIsWaiting] = React.useState(false);
        set.isWaiting = setIsWaiting;
        return (
          <React.Suspense fallback="Loading ">
            {isWaiting ? <Data /> : <Counter name="Row" />}
          </React.Suspense>
        );
      };
      const root = ReactDOMClient.createRoot(container);
      await act(() =>
        root.render(
          <>
            <Counter name="Before" />
            <List revealOrder="together">
              <Inner />
              <Row />
            </List>
            <Counter name="After" />
          </>,
        ),
      );
      Scheduler.unstable_clearLog();
      await act(() => set.isWaiting(true));
      Scheduler.unstable_clearLog();
      await act(async () => {
        React.startTransition(() => {
          set.isWaiting(false);
          set.Inner(1);
          set.After(1);
        });
        await waitFor(['Inner1', 'Row0']);
        ReactDOM.flushSync(() => set.Before(1));
        commits = 0;
      });
      Scheduler.unstable_clearLog();
      expect(container.textContent).toBe('Before1 Inner1 Row0 After1 ');
      expect(commits).toBe(1);
    } finally {
      delete global.__REACT_DEVTOOLS_GLOBAL_HOOK__;
    }
  });
});

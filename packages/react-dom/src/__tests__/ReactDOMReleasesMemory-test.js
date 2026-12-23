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
let Scheduler;
let act;
let assertLog;
let getFieldName;
let container;
let portal;
let Context;

// With two fibers per node, the one that isn't current still had what was
// rendered before, until the node updated again (#16087).
describe('ReactDOMReleasesMemory', () => {
  beforeEach(() => {
    jest.resetModules();
    React = require('react');
    ReactDOM = require('react-dom');
    ReactDOMClient = require('react-dom/client');
    Scheduler = require('scheduler');
    ({act, assertLog, getFieldName} = require('internal-test-utils'));
    container = document.createElement('div');
    portal = document.createElement('div');
    Context = React.createContext(0);
  });

  // Whether something can still be found through the fibers of the container.
  function isReachable(target, ignored = []) {
    const key = Object.keys(container).find(name =>
      name.startsWith('__reactContainer'),
    );
    const seen = new Set([container[key]]);
    const found = [container[key]];
    while (found.length > 0) {
      const object = found.pop();
      if (object === target) {
        return true;
      }
      const values = [];
      const properties = Object.getOwnPropertyDescriptors(object);
      Object.keys(properties).forEach(name => {
        // What's only there in development, and what's outside of the tree.
        if (
          !name.startsWith('_debug') &&
          name !== 'ownerDocument' &&
          !ignored.some(it => getFieldName(object, it) === name)
        ) {
          values.push(properties[name].value);
        }
      });
      if (object instanceof Map || object instanceof Set) {
        object.forEach((value, mapKey) => values.push(value, mapKey));
      }
      values.forEach(value => {
        if (
          (typeof value === 'object' || typeof value === 'function') &&
          value !== null &&
          !(value instanceof Node) &&
          !(value instanceof Window) &&
          !seen.has(value)
        ) {
          seen.add(value);
          found.push(value);
        }
      });
    }
    return false;
  }

  it('releases the previous state and props (#14380, #31705)', async () => {
    let setData;
    function Child({data}) {
      return <b>{data.name}</b>;
    }
    const first = {name: 'first'};
    const second = {name: 'second'};
    function App() {
      const [data, _setData] = React.useState(first);
      setData = _setData;
      return <Child data={data} />;
    }
    const root = ReactDOMClient.createRoot(container);
    await act(() => root.render(<App />));
    expect(isReachable(first)).toBe(true);
    await act(() => setData(second));
    expect(container.textContent).toBe('second');
    expect(isReachable(second)).toBe(true);
    expect(isReachable(first)).toBe(false);
  });

  it('releases rows that were removed (#13702)', async () => {
    let setRows;
    function Row({row}) {
      return <li>{row.id}</li>;
    }
    const rows = [{id: 1}, {id: 2}, {id: 3}];
    function App() {
      const [current, _setRows] = React.useState(rows);
      setRows = _setRows;
      return (
        <ul>
          {current.map(row => (
            <Row key={row.id} row={row} />
          ))}
        </ul>
      );
    }
    const root = ReactDOMClient.createRoot(container);
    await act(() => root.render(<App />));
    await act(() => setRows([rows[0]]));
    expect(container.textContent).toBe('1');
    expect(rows.map(value => isReachable(value))).toEqual([true, false, false]);
  });

  it('releases rows that a component further down removed', async () => {
    let setRows;
    function Row({row}) {
      return <li>{row.id}</li>;
    }
    const rows = [{id: 1}, {id: 2}, {id: 3}];
    function List() {
      const [current, _setRows] = React.useState(rows);
      setRows = _setRows;
      return (
        <ul>
          {current.map(row => (
            <Row key={row.id} row={row} />
          ))}
        </ul>
      );
    }
    const App = () => (
      <main>
        <List />
      </main>
    );
    const root = ReactDOMClient.createRoot(container);
    await act(() => root.render(<App />));
    await act(() => setRows([rows[0]]));
    expect(container.textContent).toBe('1');
    expect(rows.map(value => isReachable(value))).toEqual([true, false, false]);
  });

  [false, true].forEach(hasEffect => {
    const name = hasEffect ? 'something with an effect' : 'an element';
    it(`releases ${name} each time a component hides it`, async () => {
      let show;
      const log = [];
      const Content = ({value}) => {
        React.useEffect(() => {
          log.push('effect ' + value);
          return () => log.push('cleanup ' + value);
        }, [value]);
        return <b>{value}</b>;
      };
      const App = () => {
        const [shown, setShown] = React.useState(0);
        show = setShown;
        return (
          <div>
            {shown > 0 && (
              <section title={shown}>
                {hasEffect ? <Content value={shown} /> : <b>{shown}</b>}
              </section>
            )}
          </div>
        );
      };
      const root = ReactDOMClient.createRoot(container);
      await act(() => root.render(<App />));
      for (let i = 1; i < 4; i++) {
        await act(() => show(i));
        const section = container.querySelector('section');
        const fiber =
          section[
            Object.keys(section).find(key => key.startsWith('__reactFiber'))
          ];
        const props = getFieldName(fiber, 'memoizedProps');
        expect(fiber[props].title).toBe(i);
        log.length = 0;
        await act(() => show(0));
        expect(container.innerHTML).toBe('<div></div>');
        expect(log).toEqual(hasEffect ? ['cleanup ' + i] : []);
        // React lets go of it, also if the root has nothing to commit after that.
        expect(fiber.child).toBe(null);
        expect(fiber[props]).toBe(null);
      }
    });
  });

  it('releases what an unmounted component had created (#30727)', async () => {
    let setShown;
    let created;
    function Child({onCreate}) {
      React.useImperativeHandle(onCreate, () => {
        created = {name: 'created'};
        return created;
      }, []);
      return null;
    }
    function App() {
      const [isShown, _setShown] = React.useState(false);
      setShown = _setShown;
      const [value, setValue] = React.useState(null);
      return (
        <div>
          {isShown ? <Child onCreate={setValue} /> : null}
          {value === null ? 'none' : value.name}
        </div>
      );
    }
    const root = ReactDOMClient.createRoot(container);
    await act(() => root.render(<App />));
    await act(() => setShown(true));
    expect(container.textContent).toBe('created');
    expect(isReachable(created)).toBe(true);
    await act(() => setShown(false));
    expect(container.textContent).toBe('none');
    expect(isReachable(created)).toBe(false);
  });

  it('releases the dependencies of an effect that ran again (#14057)', async () => {
    let setItems;
    const all = [];
    function create() {
      const items = {count: all.length};
      all.push(items);
      return items;
    }
    function Child({items}) {
      React.useEffect(() => () => {}, [items]);
      return items.count;
    }
    function App() {
      const [items, _setItems] = React.useState(create);
      setItems = _setItems;
      return <Child items={items} />;
    }
    const root = ReactDOMClient.createRoot(container);
    await act(() => root.render(<App />));
    for (let i = 0; i < 3; i++) {
      const items = create();
      await act(() => setItems(items));
    }
    expect(container.textContent).toBe('3');
    expect(all.map(value => isReachable(value))).toEqual([
      false,
      false,
      false,
      true,
    ]);
  });

  it('does not render again if the state is the same (#18098)', async () => {
    let setCount;
    function App() {
      const [count, _setCount] = React.useState(0);
      setCount = _setCount;
      Scheduler.log('render ' + count);
      return count;
    }
    const root = ReactDOMClient.createRoot(container);
    await act(() => root.render(<App />));
    assertLog(['render 0']);
    await act(() => setCount(1));
    assertLog(['render 1']);
    await act(() => setCount(1));
    assertLog([]);
    await act(() => setCount(count => count));
    assertLog([]);
  });

  it('releases updates that return the same state (#21706, #28981)', async () => {
    let setCount;
    function App() {
      const [count, _setCount] = React.useState(0);
      setCount = _setCount;
      return count;
    }
    const root = ReactDOMClient.createRoot(container);
    await act(() => root.render(<App />));
    const update = count => count;
    update.data = {};
    await act(() => setCount(update));
    expect(isReachable(update)).toBe(false);
  });

  it('does not render again if an effect sets the same state (#26936)', async () => {
    let setCount;
    function App() {
      const [count, _setCount] = React.useState(0);
      const [other, setOther] = React.useState(0);
      setCount = _setCount;
      React.useEffect(() => {
        setOther(other);
      }, [count, other]);
      Scheduler.log('render ' + count);
      return count;
    }
    const root = ReactDOMClient.createRoot(container);
    await act(() => root.render(<App />));
    assertLog(['render 0']);
    await act(() => setCount(1));
    assertLog(['render 1']);
  });

  it('keeps an update that is only the same as in an unfinished render', async () => {
    const {waitFor, waitForAll} = require('internal-test-utils');
    let setFlag;
    let setValue;
    function Slow({name}) {
      Scheduler.log(name);
      return null;
    }
    function Child({flag}) {
      const [value, _setValue] = React.useState(flag);
      const [previousFlag, setPreviousFlag] = React.useState(flag);
      setValue = _setValue;
      if (flag !== previousFlag) {
        setPreviousFlag(flag);
        _setValue(flag);
      }
      return String(value);
    }
    function App() {
      const [flag, _setFlag] = React.useState(true);
      setFlag = _setFlag;
      return (
        <>
          <Child flag={flag} />
          <Slow flag={flag} name="a" />
          <Slow flag={flag} name="b" />
        </>
      );
    }
    global.IS_REACT_ACT_ENVIRONMENT = false;
    const root = ReactDOMClient.createRoot(container);
    root.render(<App />);
    await waitForAll(['a', 'b']);
    React.startTransition(() => setFlag(false));
    await waitFor(['a']);
    // The unfinished render has set it to false as well, but isn't on the
    // screen.
    ReactDOM.flushSync(() => setValue(false));
    expect(container.textContent).toBe('false');
  });

  it('releases a render that was abandoned once its parent renders again', async () => {
    const {waitFor} = require('internal-test-utils');
    let setApp;
    const Child = React.memo(({data}) => {
      Scheduler.log(data.name);
      return (
        <p>
          <b title={data.name}>
            <i>{data.name}</i>
          </b>
        </p>
      );
    });
    // With this, it has another fiber around it.
    const Compared = React.memo(
      ({data}) => <u title={data.name} />,
      (previous, next) => previous.data === next.data,
    );
    const Stateful = React.memo(({data}) => {
      React.useState(0);
      React.useEffect(() => {}, [data]);
      return (
        <article>
          <Child data={data} />
          <Compared data={data} />
        </article>
      );
    });
    const Slow = () => {
      Scheduler.log('Slow');
      return null;
    };
    const first = {name: 'first'};
    const abandoned = [];
    function App() {
      const [app, _setApp] = React.useState({data: first, count: 0});
      setApp = _setApp;
      return (
        <div title={app.count}>
          <Child data={app.data} />
          <section>
            <Stateful data={app.data} />
          </section>
          <Slow />
          <Slow />
        </div>
      );
    }
    const root = ReactDOMClient.createRoot(container);
    await act(() => root.render(<App />));
    Scheduler.unstable_clearLog();
    for (let i = 0; i < 3; i++) {
      const data = {name: 'second' + i};
      abandoned.push(data);
      await act(async () => {
        React.startTransition(() => setApp({data, count: i}));
        await waitFor([data.name, data.name, 'Slow']);
        ReactDOM.flushSync(() => setApp({data: first, count: i}));
      });
      Scheduler.unstable_clearLog();
    }
    await act(() => setApp({data: first, count: 10}));
    Scheduler.unstable_clearLog();
    expect(container.textContent).toBe('firstfirst');
    expect(abandoned.map(value => isReachable(value))).toEqual([
      false,
      false,
      false,
    ]);
  });

  // An update goes through all of these without a fiber.
  [
    ['a portal', children => ReactDOM.createPortal(children, portal)],
    ['StrictMode', children => <React.StrictMode>{children}</React.StrictMode>],
    [
      'a provider',
      children => <Context.Provider value={0}>{children}</Context.Provider>,
    ],
    [
      'a Suspense boundary',
      children => <React.Suspense>{children}</React.Suspense>,
    ],
    [
      'an Activity boundary',
      children => <React.Activity>{children}</React.Activity>,
    ],
  ].forEach(([name, wrap]) => {
    it('releases what an abandoned render has inside of ' + name, async () => {
      const {waitFor} = require('internal-test-utils');
      let setApp;
      const Child = ({data}) => {
        Scheduler.log(data.name);
        return <b title={data.name}>{data.name}</b>;
      };
      const Parent = React.memo(({data}) => (
        <article>{wrap(<Child data={data} />)}</article>
      ));
      const Slow = () => {
        Scheduler.log('Slow');
        return null;
      };
      const first = {name: 'first'};
      const abandoned = {name: 'abandoned'};
      function App() {
        const [app, _setApp] = React.useState({data: first, count: 0});
        setApp = _setApp;
        return (
          <div title={app.count}>
            <Parent data={app.data} />
            <Slow />
            <Slow />
          </div>
        );
      }
      const root = ReactDOMClient.createRoot(container);
      await act(() => root.render(<App />));
      Scheduler.unstable_clearLog();
      await act(async () => {
        React.startTransition(() => setApp({data: abandoned, count: 1}));
        await waitFor(['abandoned', 'Slow']);
        ReactDOM.flushSync(() => setApp({data: first, count: 1}));
      });
      Scheduler.unstable_clearLog();
      await act(() => setApp({data: first, count: 2}));
      Scheduler.unstable_clearLog();
      expect(container.querySelector('div').title).toBe('2');
      expect(isReachable(abandoned)).toBe(false);
    });
  });

  // What the reconciler keeps in its own variables can't be found from the container.
  it('releases what an interrupted transition rendered before a newer one', async () => {
    const {waitFor} = require('internal-test-utils');
    let setData;
    let setText;
    function Row({data}) {
      const [clicks] = React.useState(0);
      Scheduler.log(data.name);
      return <li>{data.name + clicks}</li>;
    }
    function List() {
      const [data, _setData] = React.useState({name: 'first'});
      setData = _setData;
      return (
        <ul>
          <Row data={data} />
          <Row data={data} />
          <Row data={data} />
        </ul>
      );
    }
    function Input() {
      const [text, _setText] = React.useState('');
      setText = _setText;
      return <input value={text} readOnly={true} />;
    }
    const root = ReactDOMClient.createRoot(container);
    await act(() =>
      root.render(
        <>
          <Input />
          <List />
        </>,
      ),
    );
    Scheduler.unstable_clearLog();
    await act(async () => {
      const replaced = [];
      for (let i = 0; i < 4; i++) {
        const data = {name: 'next' + i};
        replaced.push(data);
        React.startTransition(() => setData(data));
        await waitFor([data.name, data.name]);
        ReactDOM.flushSync(() => setText('typed' + i));
      }
      // The updates themselves are still in the queue. What they rendered isn't.
      const rendered = replaced.map(data =>
        isReachable(data, ['queue', 'baseQueue']),
      );
      expect(rendered).toEqual([false, false, false, true]);
    });
    Scheduler.unstable_clearLog();
    expect(container.textContent).toBe('next30next30next30');
  });

  it('releases elements that were created before a sibling needed a fiber', async () => {
    require('v8').setFlagsFromString('--expose_gc');
    const collectGarbage = require('vm').runInNewContext('gc');
    const {setImmediate} = require('timers');
    const created = [];
    const createElement = document.createElement;
    document.createElement = function (...args) {
      const node = createElement.apply(this, args);
      created.push(new WeakRef(node));
      return node;
    };
    let setOpen;
    try {
      const App = () => {
        const [isOpen, _setOpen] = React.useState(false);
        setOpen = _setOpen;
        return (
          <p>
            {isOpen ? <b>first</b> : null}
            {/* Another key needs a fiber. */}
            <i key={isOpen ? 'open' : 'closed'}>second</i>
          </p>
        );
      };
      const root = ReactDOMClient.createRoot(container);
      await act(() => root.render(<App />));
      await act(() => setOpen(true));
      expect(container.innerHTML).toBe('<p><b>first</b><i>second</i></p>');
      await act(() => root.unmount());
    } finally {
      delete document.createElement;
      setOpen = null;
    }
    // Weak references are kept until the current task is done.
    for (let i = 0; i < 5; i++) {
      await new Promise(resolve => setImmediate(resolve));
      collectGarbage();
    }
    const kept = created.map(ref => ref.deref()).filter(Boolean);
    expect(kept.map(node => node.outerHTML)).toEqual([]);
  });

  it('releases the previous elements of what an update only changed inside', async () => {
    const getProps = node =>
      node[Object.keys(node).find(name => name.startsWith('__reactProps'))];
    let memoRenders = 0;
    const Memo = React.memo(function Memo() {
      memoRenders++;
      return (
        <em>
          <i>same</i>
        </em>
      );
    });
    let setInside;
    const Inside = () => {
      const [value, setValue] = React.useState('old');
      setInside = setValue;
      return <i>{value}</i>;
    };
    const App = ({value, element}) => (
      <ul>
        <li>
          <b>
            <i>{value}</i>
          </b>
        </li>
        <Memo />
        {/* This has an update, so what's around it gets a fiber. */}
        <li>
          <p>
            <i>{value}</i>
            <Inside />
          </p>
        </li>
        <li>{element}</li>
      </ul>
    );
    const root = ReactDOMClient.createRoot(container);
    const element = <s>given</s>;
    await act(() => root.render(<App value="old" element={element} />));
    const memoProps = getProps(container.querySelector('em'));
    const sameProps = getProps(container.querySelector('s'));
    await act(() => {
      root.render(<App value="new" element={element} />);
      setInside('new');
    });
    expect(container.textContent).toBe('newsamenewnewgiven');
    // Nothing points to an element from before the update.
    const outdated = Array.from(container.querySelectorAll('*')).filter(node =>
      JSON.stringify(getProps(node), (name, value) =>
        name.startsWith('_') ? undefined : value,
      ).includes('old'),
    );
    expect(outdated.map(node => node.outerHTML)).toEqual([]);
    // What didn't render keeps its props.
    expect(memoRenders).toBe(1);
    expect(getProps(container.querySelector('em'))).toBe(memoProps);
    expect(getProps(container.querySelector('s'))).toBe(sameProps);
  });

  it('releases the previous state right after only one component updated', async () => {
    require('v8').setFlagsFromString('--expose_gc');
    const collectGarbage = require('vm').runInNewContext('gc');
    const {setImmediate} = require('timers');
    let setState;
    const App = () => {
      const [state, _setState] = React.useState(null);
      setState = _setState;
      return <b>{state && state.text}</b>;
    };
    const root = ReactDOMClient.createRoot(container);
    ReactDOM.flushSync(() => root.render(<App />));
    const states = [];
    for (let i = 0; i < 3; i++) {
      const state = {text: 'text ' + i};
      states.push(new WeakRef(state));
      ReactDOM.flushSync(() => setState(state));
      expect(container.textContent).toBe('text ' + i);
    }
    for (let i = 0; i < 5; i++) {
      await new Promise(resolve => setImmediate(resolve));
      collectGarbage();
    }
    expect(states.map(ref => ref.deref() !== undefined)).toEqual([
      false,
      false,
      true,
    ]);
  });

  // In development, something else still has the promise.
  (__DEV__ ? ['an error'] : ['an error', 'a promise']).forEach(kind => {
    it(`releases ${kind} that a component threw in its own update`, async () => {
      require('v8').setFlagsFromString('--expose_gc');
      const collectGarbage = require('vm').runInNewContext('gc');
      const {setImmediate} = require('timers');
      let thrown = null;
      let update;
      const Child = () => {
        const [isWaiting, setWaiting] = React.useState(false);
        update = setWaiting;
        if (isWaiting) {
          if (kind === 'an error') {
            thrown = thrown || new Error('expected');
            throw thrown;
          }
          thrown = thrown || new Promise(() => {});
          React.use(thrown);
        }
        return <i>child</i>;
      };
      class Catches extends React.Component {
        state = {hasFailed: false};
        static getDerivedStateFromError() {
          return {hasFailed: true};
        }
        render() {
          return this.state.hasFailed ? 'failed' : this.props.children;
        }
      }
      const root = ReactDOMClient.createRoot(container, {onCaughtError() {}});
      await act(() =>
        root.render(
          <main>
            <Catches>
              <React.Suspense fallback="waits">
                <Child />
              </React.Suspense>
            </Catches>
          </main>,
        ),
      );
      await act(() => update(true));
      expect(container.textContent).toMatch(/failed|waits/);
      await act(() => root.unmount());
      const ref = new WeakRef(thrown);
      thrown = update = null;
      for (let i = 0; i < 5; i++) {
        await new Promise(resolve => setImmediate(resolve));
        collectGarbage();
      }
      expect(ref.deref()).toBe(undefined);
    });
  });

  it('finishes a suspended root update after unmounting during an action', async () => {
    let finish;
    const gate = new Promise(resolve => (finish = resolve));
    const root = ReactDOMClient.createRoot(container);
    const internal = root._internalRoot;
    const pending = getFieldName(internal, 'pendingLanes');
    await act(() => root.render('before'));
    await act(() => {
      React.startTransition(async () => {
        root.render('after');
        await gate;
      });
    });
    expect(container.textContent).toBe('before');
    expect(internal[pending]).not.toBe(0);
    await act(() => root.unmount());
    expect(container.textContent).toBe('');
    await act(() => finish());
    expect(container.textContent).toBe('');
    expect(internal[pending]).toBe(0);
  });

  it('releases unmounted roots while shared promises are still pending', async () => {
    require('v8').setFlagsFromString('--expose_gc');
    const collectGarbage = require('vm').runInNewContext('gc');
    const {setImmediate} = require('timers');
    let resolveFirst;
    let resolveSecond;
    const first = new Promise(resolve => (resolveFirst = resolve));
    const second = new Promise(resolve => (resolveSecond = resolve));
    function Read({data}) {
      return React.use(data);
    }
    const page = (
      <>
        <React.Suspense fallback="a">
          <Read data={first} />
        </React.Suspense>
        <React.Suspense fallback="b">
          <Read data={second} />
        </React.Suspense>
      </>
    );
    function mountAndUnmount() {
      const node = document.createElement('div');
      const root = ReactDOMClient.createRoot(node);
      ReactDOM.flushSync(() => root.render(page));
      expect(node.textContent).toBe('ab');
      const boundary = root._internalRoot.current.child;
      const removed = [
        new WeakRef(node),
        new WeakRef(boundary),
        new WeakRef(boundary.sibling),
      ];
      root.unmount();
      return removed;
    }

    const root = ReactDOMClient.createRoot(container);
    await act(() => root.render(page));
    const removed = mountAndUnmount();
    await act(() => root.render(null));
    await act(() => root.render(page));
    expect(container.textContent).toBe('ab');
    for (let i = 0; i < 5; i++) {
      await new Promise(resolve => setImmediate(resolve));
      collectGarbage();
    }
    expect(removed.map(ref => ref.deref() !== undefined)).toEqual([
      false,
      false,
      false,
    ]);

    await act(() => resolveSecond('B'));
    expect(container.textContent).toBe('aB');
    await act(() => resolveFirst('A'));
    expect(container.textContent).toBe('AB');
    await act(() => root.unmount());
  });

  it('releases what mounted next to something that suspended once the boundary is gone', async () => {
    require('v8').setFlagsFromString('--expose_gc');
    const collectGarbage = require('vm').runInNewContext('gc');
    const {setImmediate} = require('timers');
    // Something like a cache keeps it, and it never resolves.
    const promise = new Promise(() => {});
    const states = [];
    const Sibling = () => {
      React.useState(() => {
        const state = {};
        states.push(new WeakRef(state));
        return state;
      });
      return <b>sibling</b>;
    };
    const Waits = () => React.use(promise);
    const root = ReactDOMClient.createRoot(container);
    await act(() =>
      root.render(
        <React.Suspense fallback="loading">
          <Sibling />
          <Waits />
        </React.Suspense>,
      ),
    );
    expect(container.textContent).toBe('loading');
    expect(states.length).toBeGreaterThan(0);
    await act(() => root.render(null));
    await act(() => root.render(<i />));
    for (let i = 0; i < 5; i++) {
      await new Promise(resolve => setImmediate(resolve));
      collectGarbage();
    }
    expect(states.map(ref => ref.deref()).filter(Boolean)).toEqual([]);
    expect(promise).toBeInstanceOf(Promise);
  });

  it('releases what a transition rendered in a row that it did not get to again', async () => {
    const {waitFor} = require('internal-test-utils');
    const objects = [0, 1, 2, 3].map(i => ({name: 'data' + i}));
    const setRef = () => {};
    const Log = ({name}) => {
      Scheduler.log(name);
      return null;
    };
    // The refs are for them to have a fiber. React only looks at the time after some of them.
    const createElements = (data, key) =>
      Array.from({length: 20}, (_, i) => (
        <b key={key + i} ref={setRef} data-value={data}>
          {data.name}
        </b>
      ));
    const Row = ({name, data}) => (
      <li>
        <Log name={`${name} ${data.name} first`} />
        {createElements(data, 'a')}
        <Log name={`${name} ${data.name} second`} />
        {createElements(data, 'b')}
      </li>
    );
    let setData;
    let setText;
    function App() {
      const [data, _setData] = React.useState(objects[0]);
      setData = _setData;
      return (
        <ul>
          <Row name="A" data={data} />
          <Row name="B" data={data} />
          {/* So that there's still something to do when it pauses. */}
          <Row name="C" data={data} />
        </ul>
      );
    }
    function Input() {
      const [text, _setText] = React.useState('');
      setText = _setText;
      return <i>{text}</i>;
    }
    const root = ReactDOMClient.createRoot(container);
    await act(() =>
      root.render(
        <>
          <Input />
          <App />
        </>,
      ),
    );
    Scheduler.unstable_clearLog();
    await act(async () => {
      // This pauses between the elements of the second row.
      React.startTransition(() => setData(objects[1]));
      await waitFor(['A data1 first', 'A data1 second']);
      await waitFor(['B data1 first']);
      await waitFor(['B data1 second']);
      ReactDOM.flushSync(() => setText('typed'));
      // This one doesn't get that far.
      React.startTransition(() => setData(objects[2]));
      await waitFor(['A data2 first']);
      ReactDOM.flushSync(() => setText('typed more'));
      React.startTransition(() => setData(objects[3]));
    });
    Scheduler.unstable_clearLog();
    expect(container.querySelector('li:last-child').textContent).toBe(
      'data3'.repeat(40),
    );
    // In development, elements point to the fiber that created them.
    expect(isReachable(objects[1], ['_owner'])).toBe(false);
    expect(isReachable(objects[2], ['_owner'])).toBe(false);
  });

  it('releases what a class rendered with before', async () => {
    const {waitFor} = require('internal-test-utils');
    let setData;
    class Row extends React.Component {
      render() {
        Scheduler.log(this.props.data.name);
        return <b title={this.props.data.name}>{this.props.data.name}</b>;
      }
    }
    const Slow = () => {
      Scheduler.log('Slow');
      return null;
    };
    const objects = [0, 1, 2, 3, 4].map(i => ({name: 'data' + i}));
    function App() {
      const [data, _setData] = React.useState(objects[0]);
      setData = _setData;
      return (
        <div>
          <p>
            <Row data={data} />
          </p>
          <Slow />
          <Slow />
        </div>
      );
    }
    const root = ReactDOMClient.createRoot(container);
    const update = async callback => {
      await act(callback);
      Scheduler.unstable_clearLog();
    };
    await update(() => root.render(<App />));
    await update(() => setData(objects[1]));
    await update(() => setData(objects[2]));
    expect(container.textContent).toBe('data2');
    expect(objects.map(value => isReachable(value))).toEqual([
      false,
      false,
      true,
      false,
      false,
    ]);

    // And if a render is abandoned.
    await update(async () => {
      React.startTransition(() => setData(objects[3]));
      await waitFor(['data3', 'Slow']);
      ReactDOM.flushSync(() => setData(objects[2]));
    });
    await update(() => setData(objects[4]));
    expect(objects.map(value => isReachable(value))).toEqual([
      false,
      false,
      false,
      false,
      true,
    ]);
  });

  it('releases everything that removed nodes had, if something else still has the nodes', async () => {
    require('v8').setFlagsFromString('--expose_gc');
    const collectGarbage = require('vm').runInNewContext('gc');
    const {setImmediate} = require('timers');
    const datas = [];
    function Row({id}) {
      const data = {id};
      datas.push(new WeakRef(data));
      return (
        <section onClick={() => data}>
          <p>
            <b onClick={() => data}>{id}</b>
          </p>
        </section>
      );
    }
    const App = ({ids}) => (
      <main>
        {ids.map(id => (
          <Row key={id} id={id} />
        ))}
        <i onClick={() => datas.length}>
          {ids.length > 1 ? <u onClick={() => ids} /> : null}
        </i>
      </main>
    );
    const root = ReactDOMClient.createRoot(container);
    await act(() => root.render(<App ids={['a', 'b']} />));
    const nodes = Array.from(container.querySelectorAll('section, p, b, u'));
    // Some in an update, with the elements in them, and the rest together with the root.
    await act(() => root.render(<App ids={['a']} />));
    await act(() => root.unmount());
    expect(nodes.length).toBe(7);
    nodes.forEach(node => {
      const values = Object.keys(node)
        .filter(name => name.startsWith('__react'))
        .map(name => node[name]);
      expect(values.filter(value => value !== undefined)).toEqual([]);
    });
    // Weak references are kept until the current task is done.
    for (let i = 0; i < 5; i++) {
      await new Promise(resolve => setImmediate(resolve));
      collectGarbage();
    }
    expect(datas.map(ref => ref.deref()).filter(Boolean)).toEqual([]);
  });

  it('releases the props and elements of updated rows when removed', async () => {
    require('v8').setFlagsFromString('--expose_gc');
    const collectGarbage = require('vm').runInNewContext('gc');
    const {setImmediate} = require('timers');
    const updated = [];
    function Row(props) {
      const element = <b>{props.value}</b>;
      if (props.value === 1) {
        updated.push(new WeakRef(props), new WeakRef(element));
      }
      return element;
    }
    function App({value}) {
      return (
        <section>
          {Array.from({length: 20}, (_, i) => (
            <Row key={i} value={value} />
          ))}
        </section>
      );
    }
    const root = ReactDOMClient.createRoot(container);
    await act(() => root.render(<App value={0} />));
    await act(() => root.render(<App value={1} />));
    expect(container.textContent).toBe('1'.repeat(20));
    expect(updated.length).toBe(40);
    // Leave the last update's records unused so they can't drop references
    // just because another component rendered.
    await act(() => root.render(<div />));
    for (let i = 0; i < 5; i++) {
      await new Promise(resolve => setImmediate(resolve));
      collectGarbage();
    }
    expect(updated.filter(ref => ref.deref() !== undefined)).toHaveLength(0);
    await act(() => root.unmount());
  });

  it('releases the last elements that were created', async () => {
    require('v8').setFlagsFromString('--expose_gc');
    const collectGarbage = require('vm').runInNewContext('gc');
    const {setImmediate} = require('timers');
    const created = [];
    const createElement = document.createElement;
    document.createElement = function (...args) {
      const node = createElement.apply(this, args);
      created.push(new WeakRef(node));
      return node;
    };
    try {
      const root = ReactDOMClient.createRoot(container);
      await act(() =>
        root.render(
          <p>
            <b>first</b>
            <i>second</i>
          </p>,
        ),
      );
      expect(container.innerHTML).toBe('<p><b>first</b><i>second</i></p>');
      await act(() => root.unmount());
    } finally {
      delete document.createElement;
    }
    // Weak references are kept until the current task is done.
    for (let i = 0; i < 5; i++) {
      await new Promise(resolve => setImmediate(resolve));
      collectGarbage();
    }
    expect(created.length).toBe(3);
    const kept = created.map(ref => ref.deref()).filter(Boolean);
    expect(kept.map(node => node.outerHTML)).toEqual([]);
  });

  // Each way that something can be removed. Nothing renders after the last time, because that
  // could release what a commit forgot.
  describe('releases each element that was removed', () => {
    const TIMES = 100;
    // Something can stay until the next update. That isn't a leak, because it's never more.
    const MAX_KEPT = 3;

    function RowWithEffects() {
      const ref = React.useRef(null);
      const [state] = React.useState(() => ({}));
      React.useLayoutEffect(() => () => {}, [state]);
      React.useEffect(() => () => {}, [state]);
      return (
        <section ref={ref}>
          <p ref={() => () => {}}>row</p>
        </section>
      );
    }

    const CONTENTS = {
      elements: () => (
        <section key="content">
          <p>row</p>
        </section>
      ),
      'a row with effects and refs': () => <RowWithEffects key="content" />,
    };

    const Slow = () => {
      Scheduler.log('Slow');
      return null;
    };
    const Throws = () => {
      throw new Error('expected');
    };

    // Shows what `render` returns for its only state.
    let setters;
    function Part({index, render}) {
      const [value, setValue] = React.useState('nothing');
      setters[index] = setValue;
      return <div>{render(value)}</div>;
    }
    const setAll = value => setters.forEach(set => set(value));

    const flushSync = callback => ReactDOM.flushSync(callback);
    const updateInAct = callback => act(callback);
    const startTransition = callback =>
      act(() => React.startTransition(callback));
    const startAndInterrupt = callback =>
      act(async () => {
        const {waitFor} = require('internal-test-utils');
        React.startTransition(callback);
        await waitFor(['Slow']);
        // It continues after this.
        ReactDOM.flushSync(() => setters[1](value => value + '.'));
        Scheduler.unstable_clearLog();
      });

    // `render` says what's on the page for each state. `remove` has the states that remove the
    // content, one after the other.
    const showContent = (value, content) =>
      value === 'content' ? content() : null;
    const WAYS = {
      'flushSync in one component': {update: flushSync},
      'setState in one component': {update: updateInAct},
      'a transition in one component': {update: startTransition},
      'an update of two components': {update: flushSync, parts: 2},
      'an update of the root': {update: flushSync, isRoot: true},
      'a transition that was interrupted': {
        update: startAndInterrupt,
        render: (value, content) => [
          showContent(value, content),
          <Slow key="1" value={value} />,
          <Slow key="2" value={value} />,
        ],
        others: <Part index={1} render={value => value} />,
      },
      'a long list': {
        update: flushSync,
        render: (value, content) =>
          Array.from({length: 40}, (_, i) =>
            i === 35 ? showContent(value, content) : <i key={i}>{i}</i>,
          ),
      },
      'an error': {
        update: flushSync,
        render: (value, content) =>
          value === 'nothing' ? null : (
            <Boundary>
              {content()}
              {value === 'error' ? <Throws /> : null}
            </Boundary>
          ),
        remove: ['error'],
      },
      'a Suspense boundary that hid it': {
        update: updateInAct,
        render: (value, content) =>
          value === 'nothing' ? null : (
            <React.Suspense fallback="loading">
              {content()}
              {value === 'waiting' ? <Waits /> : null}
            </React.Suspense>
          ),
        remove: ['waiting', 'nothing'],
      },
      'an Activity that hid it': {
        update: updateInAct,
        render: (value, content) =>
          value === 'nothing' ? null : (
            <React.Activity mode={value === 'hidden' ? 'hidden' : 'visible'}>
              {content()}
            </React.Activity>
          ),
        remove: ['hidden', 'nothing'],
      },
    };

    const promise = new Promise(() => {});
    const Waits = () => React.use(promise);
    let Boundary;

    beforeEach(() => {
      setters = [];
      Boundary = class extends React.Component {
        state = {hasError: false};
        static getDerivedStateFromError() {
          return {hasError: true};
        }
        render() {
          return this.state.hasError ? 'caught' : this.props.children;
        }
      };
    });

    Object.keys(WAYS).forEach(way => {
      Object.keys(CONTENTS).forEach(name => {
        it(`with ${way}: ${name}`, async () => {
          const {
            update,
            render = showContent,
            remove = ['nothing'],
            parts = 1,
            isRoot = false,
            others = null,
          } = WAYS[way];
          const renderPart = value => render(value, CONTENTS[name]);
          const root = ReactDOMClient.createRoot(container, {
            onCaughtError() {},
          });
          const getApp = value => (
            <main>
              {isRoot
                ? renderPart(value)
                : Array.from({length: parts}, (_, i) => (
                    <Part key={i} index={i} render={renderPart} />
                  ))}
              {others}
            </main>
          );
          await act(() => root.render(getApp('nothing')));
          Scheduler.unstable_clearLog();
          const show = async value => {
            await update(() =>
              isRoot
                ? root.render(getApp(value))
                : others !== null
                  ? setters[0](value)
                  : setAll(value),
            );
            Scheduler.unstable_clearLog();
          };

          const refs = [];
          for (let i = 0; i < TIMES; i++) {
            await show('content');
            const shown = container.querySelectorAll('section');
            expect(shown.length).toBe(parts);
            shown.forEach(node => refs.push(new WeakRef(node)));
            for (let j = 0; j < remove.length; j++) {
              await show(remove[j]);
            }
            expect(container.querySelector('section')).toBe(null);
            if (way === 'an error' && i < TIMES - 1) {
              // The boundary only shows it again if it's a new one.
              await show('nothing');
            }
          }

          require('v8').setFlagsFromString('--expose_gc');
          const collectGarbage = require('vm').runInNewContext('gc');
          const {setImmediate} = require('timers');
          // Weak references are kept until the current task is done.
          for (let i = 0; i < 5; i++) {
            await new Promise(resolve => setImmediate(resolve));
            collectGarbage();
          }
          const kept = refs.filter(ref => ref.deref() !== undefined);
          expect(kept.length).toBeLessThanOrEqual(MAX_KEPT * parts);
        });
      });
    });
  });
});

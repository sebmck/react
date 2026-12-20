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
let Scheduler;
let act;
let assertLog;
let container;
let useState;
let useEffect;
let useLayoutEffect;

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

async function alive(refs) {
  await gc();
  return refs.map(ref => ref.deref() !== undefined);
}

describe('issues', () => {
  beforeEach(() => {
    jest.resetModules();
    React = require('react');
    ReactDOM = require('react-dom');
    ReactDOMClient = require('react-dom/client');
    Scheduler = require('scheduler');
    ({act, assertLog} = require('internal-test-utils'));
    ({useState, useEffect, useLayoutEffect} = React);
    container = document.createElement('div');
    document.body.appendChild(container);
  });

  afterEach(() => {
    container.remove();
    container = null;
    jest.restoreAllMocks();
  });

  async function render(element) {
    const root = ReactDOMClient.createRoot(container);
    await act(() => root.render(element));
    return root;
  }

  describe('iterators', () => {
    beforeEach(() => {
      jest.spyOn(console, 'error').mockImplementation(() => {});
    });
    const rows = () =>
      new Map(
        ['a', 'b', 'c'].map(name => [name, <b key={name}>{name}</b>]),
      ).values();

    it('#20707, #12995 first render', async () => {
      await render(<div>{rows()}</div>);
      expect(container.textContent).toBe('abc');
    });

    it('#12995 a generator, in a component that updates itself', async () => {
      let update;
      class Container extends React.Component {
        render() {
          update = () => this.setState({});
          return <div>{this.props.children}</div>;
        }
      }
      function* renderChildren() {
        for (let i = 0; i < 10; i++) {
          yield i;
        }
      }
      await render(<Container>{renderChildren()}</Container>);
      expect(container.textContent).toBe('0123456789');
      await act(() => update());
      expect(container.textContent).toBe('0123456789');
    });

    it('#20707 passed through a component with state', async () => {
      let update;
      function List({items}) {
        const [count, setCount] = useState(0);
        update = () => setCount(count + 1);
        return (
          <>
            <i>{count}</i>
            <div>{items}</div>
          </>
        );
      }
      await render(<List items={rows()} />);
      expect(container.textContent).toBe('0abc');
      await act(() => update());
      expect(container.textContent).toBe('1abc');
    });

    [
      ['returned by a component', ({items}) => items],
      [
        'returned in a fragment',
        ({items, count}) => (
          <>
            {items}
            <i>{count}</i>
          </>
        ),
      ],
      [
        'returned in a changed element',
        ({items, count}) => <div title={count}>{items}</div>,
      ],
    ].forEach(([name, renderList]) => {
      it(`#20707 ${name}`, async () => {
        let update;
        function List({items}) {
          const [count, setCount] = useState(0);
          update = () => setCount(count + 1);
          return renderList({items, count});
        }
        await render(<List items={rows()} />);
        expect(container.textContent).toContain('abc');
        await act(() => update());
        expect(container.textContent).toContain('abc');
      });
    });

    it('#11864 generator component, StrictMode', async () => {
      let update;
      function* Component() {
        yield <b key="a">a</b>;
        yield <b key="b">b</b>;
      }
      function App() {
        const [, setCount] = useState(0);
        update = () => setCount(1);
        return <Component />;
      }
      await render(
        <React.StrictMode>
          <App />
        </React.StrictMode>,
      );
      expect(container.textContent).toBe('ab');
      await act(() => update());
      expect(container.textContent).toBe('ab');
    });
  });

  describe('same state', () => {
    function click(name) {
      return act(() =>
        container
          .querySelector('#' + name)
          .dispatchEvent(new MouseEvent('click', {bubbles: true})),
      );
    }

    it('#28779, #30558, #34061, #22940, #14866, #17048', async () => {
      function Child() {
        Scheduler.log('Child');
        return null;
      }
      function App() {
        const [state, setState] = useState(false);
        Scheduler.log('App ' + state);
        return (
          <button id="b" onClick={() => setState(true)}>
            <Child />
          </button>
        );
      }
      await render(<App />);
      assertLog(['App false', 'Child']);
      await click('b');
      assertLog(['App true', 'Child']);
      await click('b');
      assertLog([]);
    });

    it('#21884 another state of the same component', async () => {
      function App() {
        const [, setLoading] = useState(true);
        const [count, setCount] = useState(0);
        Scheduler.log('log ' + count);
        return (
          <>
            <button id="test" onClick={() => setCount(pre => pre + 1)} />
            <button id="load" onClick={() => setLoading(true)} />
          </>
        );
      }
      await render(<App />);
      assertLog(['log 0']);
      await click('load');
      assertLog([]);
      await click('test');
      assertLog(['log 1']);
      await click('load');
      assertLog([]);
    });

    it('#28287 an updater that returns the same', async () => {
      function App() {
        const [state, setState] = useState(0);
        Scheduler.log('App ' + state);
        return (
          <>
            <button id="same" onClick={() => setState(s => s + 0)} />
            <button id="more" onClick={() => setState(s => s + 1)} />
          </>
        );
      }
      await render(<App />);
      assertLog(['App 0']);
      await click('more');
      assertLog(['App 1']);
      await click('same');
      assertLog([]);
    });

    it('#26936 same state in an effect', async () => {
      function App() {
        const [a, setA] = useState(1);
        const [b, setB] = useState(1);
        useEffect(() => {
          setB(b);
        }, [a]);
        Scheduler.log(`render ${a} ${b}`);
        return <button id="a" onClick={() => setA(a + 1)} />;
      }
      await render(<App />);
      assertLog(['render 1 1']);
      await click('a');
      assertLog(['render 2 1']);
    });

    it('#25511 same state in a layout effect', async () => {
      let load;
      function App() {
        const [state, setState] = useState('loading');
        useLayoutEffect(() => {
          setState('loading');
          load = () => setState('data');
        }, []);
        Scheduler.log('state ' + state);
        return state;
      }
      await render(<App />);
      assertLog(['state loading']);
      await act(() => load());
      assertLog(['state data']);
    });

    it('keeps an update that is only the same as in an unfinished render', async () => {
      global.IS_REACT_ACT_ENVIRONMENT = false;
      const {waitFor, waitForAll} = require('internal-test-utils');
      let setFlag;
      let setValue;
      let setOther;
      function Slow({name}) {
        Scheduler.log(name);
        return null;
      }
      function Child({flag}) {
        const [value, _setValue] = useState(flag);
        const [other, _setOther] = useState(0);
        const [prevFlag, setPrevFlag] = useState(flag);
        setValue = _setValue;
        setOther = _setOther;
        if (flag !== prevFlag) {
          setPrevFlag(flag);
          _setValue(flag);
        }
        return `${String(value)} ${other}`;
      }
      function App() {
        const [flag, _setFlag] = useState(true);
        setFlag = _setFlag;
        return (
          <>
            <Child flag={flag} />
            <Slow flag={flag} name="a" />
            <Slow flag={flag} name="b" />
          </>
        );
      }
      const root = ReactDOMClient.createRoot(container);
      root.render(<App />);
      await waitForAll(['a', 'b']);
      React.startTransition(() => setFlag(false));
      await waitFor(['a']);
      // The unfinished render has set it to false as well.
      setValue(false);
      // But that's never shown.
      React.startTransition(() => setFlag(true));
      await null;
      Scheduler.unstable_flushAllWithoutAsserting();
      Scheduler.unstable_clearLog();
      setOther(1);
      await null;
      Scheduler.unstable_flushAllWithoutAsserting();
      expect(container.textContent).toBe('false 1');
    });

    it('#28725 set something else and back', async () => {
      function App() {
        const [state, setState] = useState(0);
        Scheduler.log('App ' + state);
        return (
          <button
            id="b"
            onClick={() => {
              setState(0);
              setState(1);
              setState(0);
            }}
          />
        );
      }
      await render(<App />);
      assertLog(['App 0']);
      await click('b');
      assertLog([]);
    });

    it('#37967 update during render, with the same value queued', async () => {
      let setFlag;
      function Child({flag}) {
        const [value, setValue] = useState(flag);
        const [prevFlag, setPrevFlag] = useState(flag);
        Scheduler.log(`Child ${flag} ${prevFlag} ${value}`);
        if (flag !== prevFlag) {
          setPrevFlag(flag);
          setValue(flag);
        }
        return (
          <button id="b" onClick={() => setValue(true)}>
            {String(value)}
          </button>
        );
      }
      function App() {
        const [flag, _setFlag] = useState(true);
        setFlag = _setFlag;
        return <Child flag={flag} />;
      }
      await render(<App />);
      Scheduler.unstable_clearLog();
      await click('b');
      assertLog([]);
      await act(() => setFlag(false));
      Scheduler.unstable_clearLog();
      expect(container.textContent).toBe('false');
    });

    it('#37967 the other direction', async () => {
      let expand;
      function Sheet({open}) {
        const [index, setIndex] = useState(1);
        const [wasOpen, setWasOpen] = useState(open);
        if (wasOpen !== open) {
          setWasOpen(open);
          setIndex(open ? 1 : 0);
        }
        expand = () => {
          if (open) {
            setIndex(2);
          }
        };
        return <p>{index}</p>;
      }
      function App() {
        const [open, setOpen] = useState(true);
        return (
          <>
            <button id="close" onClick={() => setOpen(false)} />
            <Sheet open={open} />
          </>
        );
      }
      await render(<App />);
      for (let i = 0; i < 4; i++) {
        await act(() => expand());
      }
      await click('close');
      expect(container.textContent).toBe('0');
    });

    [true, false].forEach(same => {
      it(`#38428 updates in separate tasks (${same ? 'same value' : 'effect'})`, async () => {
        const {setTimeout: later} = require('timers');
        global.IS_REACT_ACT_ENVIRONMENT = false;
        const errors = [];
        const onError = event => {
          errors.push(event.error.message);
          event.preventDefault();
        };
        window.addEventListener('error', onError);
        const stores = Array.from({length: 70}, () => {
          let loaded = false;
          const listeners = new Set();
          return {
            subscribe(listener) {
              listeners.add(listener);
              return () => listeners.delete(listener);
            },
            getSnapshot: () => loaded,
            load() {
              loaded = true;
              listeners.forEach(listener => listener());
            },
          };
        });
        function Placeholder() {
          const [visible, setVisible] = useState(true);
          useEffect(() => {
            setVisible(true);
          }, []);
          return visible ? <span>...</span> : null;
        }
        function Content({store, onStatusChange}) {
          const loaded = React.useSyncExternalStore(
            store.subscribe,
            store.getSnapshot,
          );
          useLayoutEffect(() => {
            if (loaded) {
              onStatusChange('loaded');
            }
          }, [loaded, onStatusChange]);
          return loaded ? <b>content</b> : null;
        }
        function RowSame({store}) {
          const [, setStatus] = useState('loading');
          return (
            <div>
              <Content store={store} onStatusChange={setStatus} />
              <Placeholder />
            </div>
          );
        }
        function RowEffect({store}) {
          const loaded = React.useSyncExternalStore(
            store.subscribe,
            store.getSnapshot,
          );
          const [status, setStatus] = useState('loading');
          useEffect(() => {
            if (loaded) {
              setStatus('loaded');
            }
          }, [loaded]);
          return <div>{status}</div>;
        }
        const Row = same ? RowSame : RowEffect;
        const root = ReactDOMClient.createRoot(container);
        root.render(stores.map((store, i) => <Row key={i} store={store} />));
        Scheduler.unstable_flushAll();
        await null;
        Scheduler.unstable_flushAll();
        for (let i = 0; i < stores.length; i++) {
          const store = stores[i];
          await new Promise(resolve => later(resolve, 0));
          try {
            store.load();
          } catch (error) {
            errors.push(error.message);
          }
        }
        await null;
        try {
          Scheduler.unstable_flushAll();
        } catch (error) {
          errors.push(error.message);
        }
        window.removeEventListener('error', onError);
        expect(errors).toEqual([]);
      });
    });
  });

  describe('memory', () => {
    it('#26031 the props of a root that was unmounted', async () => {
      const refs = [];
      function Child() {
        useEffect(() => {}, []);
        return <i />;
      }
      function App({model}) {
        return <Child />;
      }
      const root = ReactDOMClient.createRoot(container);
      await (async () => {
        const model = {big: true};
        refs.push(new WeakRef(model));
        await act(() => root.render(<App model={model} />));
      })();
      expect(await alive(refs)).toEqual([true]);
      await act(() => root.unmount());
      expect(await alive(refs)).toEqual([false]);
      expect(root).not.toBe(null);
    });

    it('#23214 detached rows after unmounting', async () => {
      const refs = [];
      let regen, toggle;
      function Table({count}) {
        const rows = React.useMemo(
          () =>
            count === 0
              ? []
              : [1, 2, 3].map(i => (
                  <tr
                    key={`${i}-${count}`}
                    ref={node => {
                      if (node) {
                        refs.push(new WeakRef(node));
                      }
                    }}>
                    <td>{i}</td>
                  </tr>
                )),
          [count],
        );
        return (
          <table>
            <tbody>{rows}</tbody>
          </table>
        );
      }
      function App() {
        const [count, setCount] = useState(0);
        const [display, setDisplay] = useState(true);
        regen = () => setCount(c => c + 1);
        toggle = () => setDisplay(d => !d);
        return <div>{display && <Table count={count} />}</div>;
      }
      const root = await render(<App />);
      await act(() => regen());
      expect(container.textContent).toBe('123');
      await act(() => toggle());
      expect(container.textContent).toBe('');
      expect(await alive(refs)).toEqual([false, false, false]);
      expect(root).not.toBe(null);
    });

    it('#33175 portal rendered conditionally', async () => {
      const refs = [];
      let setShown;
      function Tooltip() {
        const [shown, _setShown] = useState(false);
        setShown = _setShown;
        return (
          <div>
            text
            {shown &&
              ReactDOM.createPortal(
                <div
                  ref={node => {
                    if (node) {
                      refs.push(new WeakRef(node));
                    }
                  }}>
                  tip
                </div>,
                document.body,
              )}
          </div>
        );
      }
      const root = await render(<Tooltip />);
      for (let i = 0; i < 3; i++) {
        await act(() => setShown(true));
        await act(() => setShown(false));
      }
      expect(await alive(refs)).toEqual([false, false, false]);
      expect(root).not.toBe(null);
    });

    it('#26033, #18790, #16138 old store states', async () => {
      const refs = [];
      let update;
      const Context = React.createContext(null);
      function Item({item}) {
        return item.id;
      }
      const Middle = React.memo(() => {
        const state = React.useContext(Context);
        return (
          <p>
            <Item item={state} />
          </p>
        );
      });
      function create(id) {
        const state = {id};
        refs.push(new WeakRef(state));
        return state;
      }
      function App() {
        const [state, setState] = useState(() => create(0));
        update = id => setState(create(id));
        return (
          <Context value={state}>
            <div>
              <Middle />
            </div>
          </Context>
        );
      }
      const root = await render(<App />);
      for (let i = 1; i < 4; i++) {
        await act(() => update(i));
      }
      expect(container.textContent).toBe('3');
      expect(await alive(refs)).toEqual([false, false, false, true]);
      expect(root).not.toBe(null);
    });

    it('#26033 one update', async () => {
      const refs = [];
      let update;
      function create(id) {
        const state = {id};
        refs.push(new WeakRef(state));
        return state;
      }
      function App() {
        const [state, setState] = useState(() => create(0));
        update = id => setState(create(id));
        return <div>{state.id}</div>;
      }
      const root = await render(<App />);
      await act(() => update(1));
      expect(await alive(refs)).toEqual([false, true]);
      expect(root).not.toBe(null);
    });

    ['function', 'class'].forEach(type => {
      it(`#25003 first props after many updates (${type})`, async () => {
        const refs = [];
        let next;
        class ClassChild extends React.Component {
          render() {
            return <div>{this.props.value.id}</div>;
          }
        }
        function FunctionChild({value}) {
          return <div>{value.id}</div>;
        }
        const Child = type === 'class' ? ClassChild : FunctionChild;
        function App() {
          const [id, setId] = useState(1);
          next = () => setId(id + 1);
          const value = {id};
          refs.push(new WeakRef(value));
          return (
            <div>
              <button onClick={next}>Click Me</button>
              <Child value={value} />
            </div>
          );
        }
        const root = await render(<App />);
        for (let i = 0; i < 4; i++) {
          await act(() => next());
        }
        expect(await alive(refs)).toEqual([false, false, false, false, true]);
        expect(root).not.toBe(null);
      });
    });

    it("#25658 the props of an element whose own props didn't change", async () => {
      const refs = [];
      let next;
      function A({big}) {
        return big.id;
      }
      function App() {
        const [id, setId] = useState(1);
        next = () => setId(id + 1);
        const big = {id};
        refs.push(new WeakRef(big));
        return (
          <div>
            <A big={big} />
          </div>
        );
      }
      const root = await render(<App />);
      await act(() => next());
      await act(() => next());
      expect(container.textContent).toBe('3');
      expect(await alive(refs)).toEqual([false, false, true]);
      expect(root).not.toBe(null);
    });

    it('#25658 the steps of the issue, with one update', async () => {
      const refs = [];
      let next;
      function A({big}) {
        return big.id;
      }
      function App() {
        const [id, setId] = useState(1);
        next = () => setId(id + 1);
        const big = {id};
        refs.push(new WeakRef(big));
        return (
          <div>
            <A big={big} />
          </div>
        );
      }
      const root = await render(<App />);
      await act(() => next());
      expect(await alive(refs)).toEqual([false, true]);
      expect(root).not.toBe(null);
    });

    it('#16138, #18790 the example of the issues', async () => {
      const refs = [];
      const items = [];
      let id = 0;
      function createBigData() {
        const data = {id: id++};
        refs.push(new WeakRef(data));
        return data;
      }
      class MyItem extends React.Component {
        constructor(props) {
          super(props);
          items.push(new WeakRef(this));
          this.state = {list: []};
        }
        render() {
          return this.props.item.id;
        }
      }
      class MyApp extends React.Component {
        state = {list: []};
        componentDidMount() {
          this.updateList(() => {
            this.updateList(() => {
              this.updateList();
            });
          });
        }
        updateList(callback) {
          this.setState({list: [createBigData()]}, callback);
        }
        render() {
          return this.state.list.map(item => (
            <MyItem key={item.id} item={item} />
          ));
        }
      }
      const root = await render(<MyApp />);
      expect(container.textContent).toBe('2');
      expect(await alive(refs)).toEqual([false, false, true]);
      expect(await alive(items)).toEqual([false, false, true]);
      expect(root).not.toBe(null);
    });

    it('#27423 a DOM node in the state, after unmounting the root', async () => {
      const refs = [];
      function Child() {
        const [, setNode] = useState(null);
        return (
          <input
            ref={node => {
              if (node) {
                refs.push(new WeakRef(node));
              }
              setNode(node);
            }}
          />
        );
      }
      const root = ReactDOMClient.createRoot(container);
      const element = <Child />;
      await act(() => root.render(element));
      refs.length = 1;
      await act(() => root.unmount());
      expect(await alive(refs)).toEqual([false]);
      expect(root).not.toBe(null);
    });

    it('#27423, #25391 a DOM node in the state of its parent, once removed', async () => {
      const refs = [];
      let setShown;
      function App() {
        const [shown, _setShown] = useState(true);
        setShown = _setShown;
        const [, setNode] = useState(null);
        const ref = React.useCallback(node => {
          if (node) {
            refs.push(new WeakRef(node));
          }
          setNode(node);
        }, []);
        return <div>{shown ? <p ref={ref}>text</p> : null}</div>;
      }
      const root = await render(<App />);
      await act(() => setShown(false));
      expect(container.textContent).toBe('');
      expect(refs.length).toBe(1);
      expect(await alive(refs)).toEqual([false]);
      expect(root).not.toBe(null);
    });

    it('#26314 the old value of useCallback', async () => {
      const refs = [];
      let setData;
      function App() {
        const [data, _setData] = useState(null);
        setData = _setData;
        const print = React.useCallback(() => data, [data]);
        return <button onClick={print}>{data ? 'data' : 'null'}</button>;
      }
      const root = await render(<App />);
      await (async () => {
        const data = {big: true};
        refs.push(new WeakRef(data));
        await act(() => setData(data));
      })();
      await act(() => setData(null));
      expect(await alive(refs)).toEqual([false]);
      expect(root).not.toBe(null);
    });

    it('#15208, #19712 state of a component that unmounts', async () => {
      const refs = [];
      let toggle;
      function Child() {
        const [state] = useState(() => {
          const value = {big: true};
          refs.push(new WeakRef(value));
          return value;
        });
        return <button onClick={() => state}>x</button>;
      }
      function App() {
        const [shown, setShown] = useState(false);
        toggle = () => setShown(s => !s);
        return shown ? ReactDOM.createPortal(<Child />, document.body) : null;
      }
      const root = await render(<App />);
      await act(() => toggle());
      await act(() => toggle());
      expect(await alive(refs)).toEqual([false]);
      expect(root).not.toBe(null);
    });

    it('#21706 updaters that return the same state', async () => {
      const refs = [];
      let update;
      function App() {
        const [state, setState] = useState(false);
        update = () => {
          const garbage = {};
          refs.push(new WeakRef(garbage));
          setState(s => (garbage ? s : !s));
        };
        return String(state);
      }
      const root = await render(<App />);
      for (let i = 0; i < 4; i++) {
        await act(() => update());
      }
      expect(await alive(refs)).toEqual([false, false, false, false]);
      expect(root).not.toBe(null);
    });
  });

  it('#35028 props of forwardRef after a state update', async () => {
    let update;
    const seen = [];
    const Input = React.forwardRef((props, ref) => {
      const [value, setValue] = useState(0);
      update = () => setValue(value + 1);
      seen.push(props);
      return <input ref={ref} />;
    });
    const ref = React.createRef();
    await render(<Input ref={ref} name="a" />);
    await act(() => update());
    expect(seen.length).toBe(2);
    expect(seen[0]).toBe(seen[1]);
  });
});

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
let useState;

// If only some of the children of a node have work, the others may not be
// visited. These are things that still have to know about them.
describe('ReactPartialChildren', () => {
  let set;

  beforeEach(() => {
    jest.resetModules();
    React = require('react');
    ReactNoop = require('react-noop-renderer');
    Scheduler = require('scheduler');
    ({useState} = React);
    ({act, assertLog} = require('internal-test-utils'));
    set = {};
  });

  function State({name}) {
    const [value, setValue] = useState(0);
    set[name] = setValue;
    return <span prop={name + value} />;
  }

  async function render(element) {
    const root = ReactNoop.createRoot();
    await act(() => root.render(element));
    return root;
  }

  it('updates a single host child with a new ref and preserves the state inside it', async () => {
    function Row({label, hostRef}) {
      return (
        <section key="row" prop={label} ref={hostRef}>
          <State name="inner" />
        </section>
      );
    }
    const first = React.createRef();
    const second = React.createRef();
    const root = await render(<Row label="a" hostRef={first} />);
    await act(() => {
      set.inner(1);
      root.render(<Row label="b" hostRef={second} />);
    });
    expect(first.current).toBe(null);
    expect(second.current.prop).toBe('b');
    expect(root).toMatchRenderedOutput(
      <section prop="b">
        <span prop="inner1" />
      </section>,
    );
    await act(() => root.render(<Row label="c" />));
    expect(second.current).toBe(null);
    expect(root).toMatchRenderedOutput(
      <section prop="c">
        <span prop="inner1" />
      </section>,
    );
  });

  it('creates a text node if the renderer stops setting the text itself', async () => {
    function App() {
      const [hasTextNode, setHasTextNode] = useState(false);
      set.hasTextNode = setHasTextNode;
      return (
        <section>
          <p hasTextNode={hasTextNode}>same</p>
        </section>
      );
    }
    const root = await render(<App />);
    const getParagraph = () => root.getChildren()[0].children[0];
    expect(getParagraph().text).toBe('same');
    expect(getParagraph().children).toEqual([]);
    await act(() => set.hasTextNode(true));
    expect(getParagraph().text).toBe(null);
    expect(getParagraph().children.map(child => child.text)).toEqual(['same']);
    await act(() => set.hasTextNode(false));
    expect(getParagraph().text).toBe('same');
    expect(getParagraph().children).toEqual([]);
  });

  // Persistent renderers don't count this.
  // @gate !persistent
  it('does not update elements if only something inside of them changed', async () => {
    const Count = ({count}) => <b prop={count} />;
    function App() {
      const [count, setCount] = useState(0);
      set.count = setCount;
      return (
        <section hidden={false}>
          <p>
            <Count count={count} />
          </p>
          <p>
            <i prop={count} />
          </p>
        </section>
      );
    }
    const root = await render(<App />);
    ReactNoop.startTrackingHostCounters();
    await act(() => set.count(1));
    // Only the ones with the count.
    expect(ReactNoop.stopTrackingHostCounters().hostUpdateCounter).toBe(2);
    expect(root).toMatchRenderedOutput(
      <section>
        <p>
          <b prop={1} />
        </p>
        <p>
          <i prop={1} />
        </p>
      </section>,
    );
  });

  // Persistent renderers don't count this.
  // @gate !persistent
  it('only skips elements with equal props if the renderer allows it', async () => {
    async function countUpdates(Type) {
      function App() {
        set.count = useState(0)[1];
        return (
          <section>
            <Type hidden={false} />
            <p>
              <Type hidden={false} />
            </p>
          </section>
        );
      }
      await render(<App />);
      ReactNoop.startTrackingHostCounters();
      await act(() => set.count(1));
      return ReactNoop.stopTrackingHostCounters().hostUpdateCounter;
    }
    expect(await countUpdates('i')).toBe(0);
    // This is one that the renderer doesn't want to skip.
    expect(await countUpdates('always-update')).toBeGreaterThanOrEqual(2);
  });

  it('moves all host nodes of a component of which only a part changed', async () => {
    const Part = React.memo(({name}) => <span prop={name} />);
    function Item({name}) {
      return (
        <>
          <Part name={name + ':first'} />
          <State name={name} />
          <Part name={name + ':last'} />
        </>
      );
    }
    function List() {
      const [items, setItems] = useState(['a', 'b', 'c']);
      set.items = setItems;
      return items.map(name => <Item key={name} name={name} />);
    }
    const root = await render(<List />);
    await act(() => {
      set.a(1);
      set.items(['b', 'c', 'a']);
    });
    expect(root).toMatchRenderedOutput(
      <>
        <span prop="b:first" />
        <span prop="b0" />
        <span prop="b:last" />
        <span prop="c:first" />
        <span prop="c0" />
        <span prop="c:last" />
        <span prop="a:first" />
        <span prop="a1" />
        <span prop="a:last" />
      </>,
    );
  });

  it('keeps state across groups of moves, holes, insertions and deletions', async () => {
    function List() {
      const [items, setItems] = useState(['a', 'b', 'c', 'd', 'e', 'f', 'g']);
      set.items = setItems;
      return items.map(name =>
        name === null ? null : <State key={name} name={name} />,
      );
    }
    const root = await render(<List />);
    const values = () => root.getChildren().map(child => child.prop);
    await act(() => {
      set.a(1);
      set.b(2);
      set.e(3);
    });
    await act(() => set.items(['c', 'a', null, 'b', 'f', 'h', 'e', 'g']));
    expect(values()).toEqual(['c0', 'a1', 'b2', 'f0', 'h0', 'e3', 'g0']);
    await act(() => set.items(['c', 'g', 'f', 'e', 'b', 'a', 'h']));
    expect(values()).toEqual(['c0', 'g0', 'f0', 'e3', 'b2', 'a1', 'h0']);
    await act(() => set.items(['a']));
    await act(() => set.a(4));
    expect(values()).toEqual(['a4']);
  });

  it('inserts before a sibling that did not change', async () => {
    function Maybe({name}) {
      const [isShown, setIsShown] = useState(false);
      set[name] = setIsShown;
      return isShown ? <span prop={name} /> : null;
    }
    const root = await render(
      <div>
        <Maybe name="1" />
        <>
          <Maybe name="2" />
        </>
        <>
          <span prop="static" />
        </>
        <Maybe name="3" />
      </div>,
    );
    await act(() => set[2](true));
    await act(() => set[3](true));
    await act(() => set[1](true));
    expect(root).toMatchRenderedOutput(
      <div>
        <span prop="1" />
        <span prop="2" />
        <span prop="static" />
        <span prop="3" />
      </div>,
    );
  });

  it('updates a consumer next to a component that has an update', async () => {
    const Theme = React.createContext('light');
    const Consumer = React.memo(() => <span prop={React.useContext(Theme)} />);
    const Wrapper = React.memo(() => <Consumer />);
    const children = (
      <div>
        <State name="a" />
        <Wrapper />
        <Consumer />
      </div>
    );
    function App() {
      const [theme, setTheme] = useState('light');
      set.theme = setTheme;
      return <Theme value={theme}>{children}</Theme>;
    }
    const root = await render(<App />);
    await act(() => {
      set.a(1);
      set.theme('dark');
    });
    expect(root).toMatchRenderedOutput(
      <div>
        <span prop="a1" />
        <span prop="dark" />
        <span prop="dark" />
      </div>,
    );
  });

  it('mounts all effects of a tree that is shown together with an update', async () => {
    function Effect({name}) {
      const [value, setValue] = useState(0);
      set[name] = setValue;
      React.useLayoutEffect(() => {
        Scheduler.log('mount ' + name + value);
        return () => Scheduler.log('unmount ' + name + value);
      }, [name, value]);
      return null;
    }
    const children = (
      <div>
        <Effect name="a" />
        <Effect name="b" />
        <Effect name="c" />
      </div>
    );
    function App() {
      const [mode, setMode] = useState('visible');
      set.mode = setMode;
      return <React.Activity mode={mode}>{children}</React.Activity>;
    }
    await render(<App />);
    assertLog(['mount a0', 'mount b0', 'mount c0']);
    await act(() => set.mode('hidden'));
    assertLog(['unmount a0', 'unmount b0', 'unmount c0']);
    await act(() => {
      set.b(1);
      set.mode('visible');
    });
    assertLog(['mount a0', 'mount b1', 'mount c0']);
  });

  it('connects new refs and effects when revealing updated siblings', async () => {
    const ref = node => Scheduler.log(node === null ? 'detach' : 'attach');
    const rowRef = node =>
      Scheduler.log(node === null ? 'detach row' : 'attach row');
    function Detail() {
      React.useLayoutEffect(() => {
        Scheduler.log('layout');
        return () => Scheduler.log('cleanup layout');
      }, []);
      React.useEffect(() => {
        Scheduler.log('passive');
        return () => Scheduler.log('cleanup passive');
      }, []);
      return <span ref={ref} />;
    }
    function Row({name}) {
      const [expanded, setExpanded] = useState(false);
      set[name] = setExpanded;
      if (name === 10) {
        return <span prop={name} ref={expanded ? rowRef : null} />;
      }
      return expanded ? <Detail /> : <span prop={name} />;
    }
    const rows = (
      <div>
        {Array.from({length: 40}, (_, i) => (
          <Row key={i} name={i} />
        ))}
      </div>
    );
    const show = <React.Activity mode="visible">{rows}</React.Activity>;
    const hide = <React.Activity mode="hidden">{rows}</React.Activity>;
    const root = await render(hide);
    await act(() => {
      // The first row only adds a ref. The second also mounts a component.
      set[10](true);
      set[20](true);
      root.render(show);
    });
    assertLog(['attach row', 'attach', 'layout', 'passive']);
    await act(() => root.render(hide));
    assertLog(['detach row', 'cleanup layout', 'detach', 'cleanup passive']);
    await act(() => {
      set[30](true);
      root.render(show);
    });
    assertLog([
      'attach row',
      'attach',
      'layout',
      'attach',
      'layout',
      'passive',
      'passive',
    ]);
  });

  it('keeps both sibling updates when a hidden tree is revealed', async () => {
    const children = (
      <div>
        <State name="a" />
        <State name="b" />
      </div>
    );
    const root = await render(
      <React.Activity mode="hidden">{children}</React.Activity>,
    );
    await act(() => {
      set.a(1);
      set.b(2);
      root.render(<React.Activity mode="visible">{children}</React.Activity>);
    });
    expect(root).toMatchRenderedOutput(
      <div>
        <span prop="a1" />
        <span prop="b2" />
      </div>,
    );
  });

  it('rebases each sibling updated while a render was paused', async () => {
    const {waitFor} = require('internal-test-utils');
    function Row({name}) {
      const [value, update] = useState('');
      set[name] = update;
      Scheduler.log(name + value);
      return <span prop={name + value} />;
    }
    const root = await render(
      <div>
        <Row name="a" />
        <Row name="b" />
        <Row name="c" />
      </div>,
    );
    assertLog(['a', 'b', 'c']);
    React.startTransition(() => {
      set.a(value => value + '1');
      set.b(value => value + '1');
      set.c(value => value + '1');
    });
    await waitFor(['a1', 'b1']);
    ReactNoop.flushSync(() => {
      set.a(value => value + '2');
      set.b(value => value + '3');
    });
    Scheduler.unstable_clearLog();
    expect(root).toMatchRenderedOutput(
      <div>
        <span prop="a2" />
        <span prop="b3" />
        <span prop="c" />
      </div>,
    );
    await act(() => {});
    Scheduler.unstable_clearLog();
    expect(root).toMatchRenderedOutput(
      <div>
        <span prop="a12" />
        <span prop="b13" />
        <span prop="c1" />
      </div>,
    );
  });

  it('keeps effect order across inert siblings while a row suspends', async () => {
    let resolve;
    const data = new Promise(r => (resolve = r));
    function Row({name}) {
      const [value, setValue] = useState(0);
      set[name] = setValue;
      if (name === 'b' && value === 1) {
        React.use(data);
      }
      React.useLayoutEffect(() => {
        Scheduler.log('layout ' + name + value);
        return () => Scheduler.log('remove ' + name + value);
      }, [name, value]);
      React.useEffect(() => {
        Scheduler.log('mount ' + name + value);
        return () => Scheduler.log('cleanup ' + name + value);
      }, [name, value]);
      return <span prop={name + value} />;
    }
    await render(
      <div>
        <Row name="a" />
        <i />
        <React.Suspense fallback={<Row name="loading" />}>
          <Row name="b" />
        </React.Suspense>
        <i />
        <Row name="c" />
      </div>,
    );
    assertLog([
      'layout a0',
      'layout b0',
      'layout c0',
      'mount a0',
      'mount b0',
      'mount c0',
    ]);
    await act(() => {
      ReactNoop.flushSync(() => {
        set.a(1);
        set.b(1);
        set.c(1);
      });
    });
    assertLog([
      'remove a0',
      'remove b0',
      'remove c0',
      'layout a1',
      'layout loading0',
      'layout c1',
      'cleanup a0',
      'cleanup c0',
      'mount a1',
      'mount loading0',
      'mount c1',
    ]);
    await act(() => resolve('ready'));
    assertLog([
      'remove loading0',
      'layout b1',
      'cleanup loading0',
      'cleanup b0',
      'mount b1',
    ]);
  });

  it('settles if data arrives for a boundary that was deleted', async () => {
    let resolve;
    const data = new Promise(r => (resolve = r));
    function Data() {
      const [isLoading, setIsLoading] = useState(false);
      set.load = setIsLoading;
      return isLoading ? React.use(data) : 'ready';
    }
    function App() {
      const [isShown, setIsShown] = useState(true);
      set.shown = setIsShown;
      return (
        <div>
          {isShown ? (
            <React.Suspense fallback="loading">
              <Data />
            </React.Suspense>
          ) : null}
        </div>
      );
    }
    const root = await render(<App />);
    await act(() => ReactNoop.flushSync(() => set.load(true)));
    expect(root).toMatchRenderedOutput(<div>loading</div>);
    await act(() => ReactNoop.flushSync(() => set.shown(false)));
    await act(() => resolve('data'));
    expect(root).toMatchRenderedOutput(<div />);
    expect(Scheduler.unstable_hasPendingWork()).toBe(false);
  });

  it('continues to work after an error in a list with an update', async () => {
    class ErrorBoundary extends React.Component {
      state = {error: null};
      static getDerivedStateFromError(error) {
        return {error};
      }
      render() {
        return this.state.error !== null
          ? 'caught ' + this.state.error.message
          : this.props.children;
      }
    }
    function Throws() {
      const [shouldThrow, setShouldThrow] = useState(false);
      set.error = setShouldThrow;
      if (shouldThrow) {
        throw new Error('oops');
      }
      return 'fine';
    }
    const root = await render(
      <div>
        <State name="a" />
        <ErrorBoundary>
          <State name="b" />
          <Throws />
        </ErrorBoundary>
        <State name="c" />
      </div>,
    );
    await act(() => set.error(true));
    await act(() => set.c(1));
    expect(root).toMatchRenderedOutput(
      <div>
        <span prop="a0" />
        caught oops
        <span prop="c1" />
      </div>,
    );
  });

  it('updates a context that became the child of an element', async () => {
    const Theme = React.createContext('light');
    function Provider({children}) {
      const [theme, setTheme] = useState('light');
      set.theme = setTheme;
      return <Theme value={theme}>{children}</Theme>;
    }
    function Child() {
      const [isOn, setIsOn] = useState(false);
      set.isOn = setIsOn;
      return <div>{isOn ? Theme : 'off'}</div>;
    }
    const root = await render(
      <Provider>
        <Child />
      </Provider>,
    );
    expect(root).toMatchRenderedOutput(<div>off</div>);
    await act(() => set.isOn(true));
    expect(root).toMatchRenderedOutput(<div>light</div>);
    await act(() => set.theme('dark'));
    expect(root).toMatchRenderedOutput(<div>dark</div>);
  });

  // @gate enableOptimisticKey
  it('remounts a child that had an optimistic key if its key changes later', async () => {
    let mounts = 0;
    function Item() {
      const [mount] = useState(() => ++mounts);
      return 'mount ' + mount;
    }
    function App() {
      const [id, setId] = useState(React.optimisticKey);
      set.id = setId;
      return (
        <div>
          <Item key={id} />
        </div>
      );
    }
    const root = await render(<App />);
    await act(() => set.id('a'));
    expect(root).toMatchRenderedOutput(<div>mount 1</div>);
    await act(() => set.id('b'));
    expect(root).toMatchRenderedOutput(<div>mount 2</div>);
  });

  it('keeps text that a persistent renderer created again', async () => {
    jest.resetModules();
    React = require('react');
    const PersistentNoop = require('react-noop-renderer/persistent');
    ({act} = require('internal-test-utils'));
    const App = ({first, second}) => (
      <div>
        {first}
        <b>{second}</b>
      </div>
    );
    const root = PersistentNoop.createRoot();
    await act(() => root.render(<App first="a" second="a" />));
    await act(() => root.render(<App first="b" second="a" />));
    await act(() => root.render(<App first="b" second="b" />));
    expect(root).toMatchRenderedOutput(
      <div>
        b<b>b</b>
      </div>,
    );
  });

  // @gate enableProfilerTimer
  it('does not count the time of a render that was abandoned', async () => {
    const times = [];
    function Slow({name, time}) {
      const [value, setValue] = useState(0);
      set[name] = setValue;
      Scheduler.unstable_advanceTime(value === 0 ? 1 : time);
      Scheduler.log(name + value);
      return value;
    }
    const root = await render(
      <React.Profiler
        id="test"
        onRender={(id, phase, actualDuration) => times.push(actualDuration)}>
        <div>
          <Slow name="a" time={100} />
          <Slow name="b" time={5} />
          <Slow name="c" time={1} />
        </div>
      </React.Profiler>,
    );
    assertLog(['a0', 'b0', 'c0']);
    times.length = 0;
    const {waitFor} = require('internal-test-utils');
    React.startTransition(() => {
      set.a(1);
      set.c(1);
    });
    await waitFor(['a1']);
    ReactNoop.flushSync(() => set.b(1));
    expect(times).toEqual([5]);
    Scheduler.unstable_clearLog();
    await act(() => {});
    Scheduler.unstable_clearLog();
    expect(root).toMatchRenderedOutput(<div>111</div>);
  });

  it('includes a reader mounted in a different row while a context change is paused', async () => {
    const Context = React.createContext(0);
    function Reader({index}) {
      const value = React.useContext(Context);
      if (index === 1 && value === 2) {
        Scheduler.log('read');
      }
      return <span prop={index + ':' + value} />;
    }
    function Row({index}) {
      const [show, setShow] = useState(index === 1 || index === 60);
      set[index] = setShow;
      return show ? <Reader index={index} /> : null;
    }
    const rows = Array.from({length: 64}, (_, i) => <Row key={i} index={i} />);
    const list = <div>{rows}</div>;
    function App() {
      const [value, setValue] = useState(0);
      set.value = setValue;
      return <Context value={value}>{list}</Context>;
    }

    const root = await render(<App />);
    await act(() => set.value(1));
    const {waitFor} = require('internal-test-utils');
    React.startTransition(() => set.value(2));
    await waitFor(['read']);
    ReactNoop.flushSync(() => set[30](true));
    expect(root).toMatchRenderedOutput(
      <div>
        <span prop="1:1" />
        <span prop="30:1" />
        <span prop="60:1" />
      </div>,
    );
    await act(() => {});
    Scheduler.unstable_clearLog();
    expect(root).toMatchRenderedOutput(
      <div>
        <span prop="1:2" />
        <span prop="30:2" />
        <span prop="60:2" />
      </div>,
    );
    await act(() => set.value(3));
    expect(root).toMatchRenderedOutput(
      <div>
        <span prop="1:3" />
        <span prop="30:3" />
        <span prop="60:3" />
      </div>,
    );
  });

  describe('in a long list', () => {
    let setTheme;
    async function renderList(Row = State) {
      const Context = React.createContext(0);
      const Themed = React.memo(function Themed({name}) {
        return <span prop={name + ':' + React.useContext(Context)} />;
      });
      const children = Array.from({length: 60}, (_, index) =>
        index % 20 === 5 ? (
          <Themed key={index} name={'themed' + index} />
        ) : (
          <Row key={index} name={'row' + index + ':'} />
        ),
      );
      function App() {
        const [theme, _setTheme] = useState(0);
        setTheme = _setTheme;
        return (
          <Context value={theme}>
            <div>{children}</div>
          </Context>
        );
      }
      return render(<App />);
    }
    // What isn't 0.
    function getChanged(root) {
      return root
        .getChildrenAsJSX()
        .props.children.map(child => child.props.prop)
        .filter(prop => !prop.endsWith(':0'));
    }

    it('updates several rows', async () => {
      const root = await renderList();
      await act(() => set['row40:'](1));
      expect(getChanged(root)).toEqual(['row40:1']);
      await act(() => {
        set['row50:'](1);
        set['row41:'](1);
        set['row2:'](1);
      });
      expect(getChanged(root)).toEqual([
        'row2:1',
        'row40:1',
        'row41:1',
        'row50:1',
      ]);
    });

    it('updates a few rows again after updating most of a list', async () => {
      const root = await renderList();
      const rows = Object.keys(set);
      await act(() => {
        rows.forEach(name => set[name](1));
      });
      expect(getChanged(root)).toEqual(rows.map(name => name + '1'));

      await act(() => {
        set['row59:'](2);
        set['row0:'](2);
      });
      expect(getChanged(root)).toEqual(
        rows.map(
          name => name + (name === 'row0:' || name === 'row59:' ? 2 : 1),
        ),
      );
    });

    it('updates a row while another one has an update that waits', async () => {
      const root = await renderList();
      await act(async () => {
        React.startTransition(() => set['row40:'](1));
        ReactNoop.flushSync(() => set['row50:'](1));
        expect(getChanged(root)).toEqual(['row50:1']);
        ReactNoop.flushSync(() => set['row51:'](1));
        expect(getChanged(root)).toEqual(['row50:1', 'row51:1']);
      });
      expect(getChanged(root)).toEqual(['row40:1', 'row50:1', 'row51:1']);
      await act(() => set['row40:'](2));
      expect(getChanged(root)).toEqual(['row40:2', 'row50:1', 'row51:1']);
    });

    it('updates a row together with those that read a context', async () => {
      const root = await renderList();
      await act(() => {
        set['row40:'](1);
        setTheme(1);
      });
      expect(getChanged(root)).toEqual([
        'themed5:1',
        'themed25:1',
        'row40:1',
        'themed45:1',
      ]);
    });

    it('updates every reader when a tracked row contains many consumers', async () => {
      const Theme = React.createContext(0);
      const Reader = React.memo(function Reader() {
        return <span prop={React.useContext(Theme)} />;
      });
      const readers = Array.from({length: 40}, (_, i) => <Reader key={i} />);
      const rows = Array.from({length: 40}, (_, i) =>
        i === 10 ? (
          <section key={i}>{readers}</section>
        ) : (
          <State key={i} name={'row' + i + ':'} />
        ),
      );
      const list = <div>{rows}</div>;
      function App() {
        const [theme, update] = useState(0);
        set.theme = update;
        return <Theme value={theme}>{list}</Theme>;
      }
      const root = await render(<App />);
      await act(() => {
        set['row35:'](1);
        set.theme(1);
      });
      const children = root.getChildrenAsJSX().props.children;
      expect(children[35].props.prop).toBe('row35:1');
      expect(
        children[10].props.children.map(child => child.props.prop),
      ).toEqual(Array(40).fill(1));
    });

    it('finds a reader below a row that stops reading the context', async () => {
      const Theme = React.createContext(0);
      function Reader() {
        return <span prop={'reader:' + React.useContext(Theme)} />;
      }
      const Inner = React.memo(function Inner() {
        return [
          <Reader key="reader" />,
          ...Array.from({length: 40}, (_, i) => (
            <State key={i} name={'row' + i + ':'} />
          )),
        ];
      });
      function Gate() {
        const [enabled, update] = useState(true);
        set.enabled = update;
        if (enabled) {
          React.use(Theme);
        }
        return <Inner />;
      }
      const children = (
        <div>
          {[
            <Gate key="gate" />,
            ...Array.from({length: 40}, (_, i) => (
              <span key={i} prop="same:0" />
            )),
          ]}
        </div>
      );
      function App() {
        const [theme, update] = useState(0);
        set.theme = update;
        return <Theme value={theme}>{children}</Theme>;
      }
      const root = await render(<App />);
      await act(() => {
        set.theme(1);
        set.enabled(false);
        set['row35:'](1);
      });
      expect(getChanged(root)).toEqual(['reader:1', 'row35:1']);
    });

    it('keeps a paused row when a context and another row update together', async () => {
      const {waitFor} = require('internal-test-utils');
      function Row({name}) {
        const [value, update] = useState(0);
        set[name] = update;
        if (name === 'row10:' && value === 1) {
          Scheduler.log('paused row');
        }
        return <span prop={name + value} />;
      }
      const root = await renderList(Row);
      React.startTransition(() => set['row10:'](1));
      await waitFor(['paused row']);
      ReactNoop.flushSync(() => {
        setTheme(1);
        set['row40:'](1);
      });
      expect(getChanged(root)).toEqual([
        'themed5:1',
        'themed25:1',
        'row40:1',
        'themed45:1',
      ]);
      await act(() => {});
      Scheduler.unstable_clearLog();
      expect(getChanged(root)).toEqual([
        'themed5:1',
        'row10:1',
        'themed25:1',
        'row40:1',
        'themed45:1',
      ]);
    });
  });
});

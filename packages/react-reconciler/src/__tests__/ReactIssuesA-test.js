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

// Each test expects what the issue asks for. Without the flags the ones that
// are fixed fail.

let React;
let ReactNoop;
let Scheduler;
let act;
let waitFor;
let startTransition;
let useState;
let useMemo;
let useRef;
let useEffect;
let useDeferredValue;
let use;
let lazy;
let Suspense;
let Activity;

describe('ReactIssuesA', () => {
  beforeEach(() => {
    jest.resetModules();
    React = require('react');
    ReactNoop = require('react-noop-renderer');
    Scheduler = require('scheduler');
    ({
      startTransition,
      useState,
      useMemo,
      useRef,
      useEffect,
      useDeferredValue,
      use,
      lazy,
      Suspense,
      Activity,
    } = React);
    ({act, waitFor} = require('internal-test-utils'));
  });

  function log() {
    return Scheduler.unstable_clearLog();
  }
  let logs;
  beforeEach(() => {
    logs = [];
  });

  // Resolves everything that was requested, some rounds long.
  function createServer() {
    let pending = [];
    let requests = 0;
    return {
      get requests() {
        return requests;
      },
      fetch(value) {
        if (++requests > 60) {
          throw new Error('Too many requests');
        }
        return new Promise(resolve => {
          pending.push(() => resolve(value));
        });
      },
      async respond(rounds = 6) {
        for (let i = 0; i < rounds; i++) {
          const current = pending;
          pending = [];
          await act(async () => current.forEach(resolve => resolve()));
        }
      },
    };
  }

  it('#35211: lazy siblings render once', async () => {
    const resolvers = {};
    const names = ['A', 'B', 'C', 'D'];
    const Lazies = names.map(name =>
      lazy(
        () =>
          new Promise(resolve => {
            resolvers[name] = () =>
              resolve({
                default: function Comp() {
                  logs.push(name);
                  return name;
                },
              });
          }),
      ),
    );
    const root = ReactNoop.createRoot();
    await act(() =>
      root.render(
        <Suspense fallback="loading">
          {Lazies.map((Lazy, i) => (
            <Lazy key={i} />
          ))}
        </Suspense>,
      ),
    );
    for (const name of names) {
      await act(() => resolvers[name]());
    }
    expect(root).toMatchRenderedOutput('ABCD');
    expect(logs).toEqual(['A', 'B', 'C', 'D']);
  });

  it('#27573, #29235: the parent of a nested lazy component renders once', async () => {
    let resolveInner;
    let resolveOuter;
    const Inner = lazy(() => new Promise(r => (resolveInner = r)));
    const Outer = lazy(() => new Promise(r => (resolveOuter = r)));
    function A() {
      logs.push('A');
      return 'A';
    }
    function B() {
      logs.push('B');
      return (
        <Suspense fallback="inner">
          <Inner />
        </Suspense>
      );
    }
    const root = ReactNoop.createRoot();
    await act(() =>
      root.render(
        <Suspense fallback="outer">
          <Outer />
        </Suspense>,
      ),
    );
    await act(() => resolveOuter({default: B}));
    await act(() => resolveInner({default: A}));
    expect(root).toMatchRenderedOutput('A');
    expect(logs).toEqual(['B', 'A']);
  });

  it('#29235: a lazy component that is created in a ref loads', async () => {
    const server = createServer();
    function Loaded() {
      return 'loaded';
    }
    function useLazy(name) {
      const ref = useRef(null);
      if (ref.current === null) {
        ref.current = lazy(() => server.fetch({default: Loaded}));
      }
      return ref.current;
    }
    function Child() {
      const Grandchild = useLazy('grandchild');
      return <Grandchild />;
    }
    const root = ReactNoop.createRoot();
    await act(() =>
      root.render(
        <Suspense fallback="loading">
          <Child />
        </Suspense>,
      ),
    );
    await server.respond();
    expect(root).toMatchRenderedOutput('loaded');
    expect(server.requests).toBe(1);
  });

  it('#32313: lazy from useMemo in a boundary of the parent', async () => {
    const server = createServer();
    function Child({n}) {
      return 'Child ' + n;
    }
    function Layout2() {
      const LazyChild = useMemo(
        () => lazy(() => server.fetch({default: Child})),
        [],
      );
      return <LazyChild n={2} />;
    }
    const root = ReactNoop.createRoot();
    await act(() =>
      root.render(
        <React.StrictMode>
          <Suspense fallback="Suspense 2">
            <Layout2 />
          </Suspense>
        </React.StrictMode>,
      ),
    );
    await server.respond();
    expect(root).toMatchRenderedOutput('Child 2');
  });

  it('#24881: two icons with lazy in useMemo', async () => {
    const server = createServer();
    function Icon({icon}) {
      const LazyIcon = useMemo(
        () => lazy(() => server.fetch({default: () => icon})),
        [icon],
      );
      return <LazyIcon />;
    }
    const root = ReactNoop.createRoot();
    await act(() =>
      root.render(
        <Suspense fallback="Loading...">
          <Icon icon="Foo" />
          <Icon icon="Bar" />
        </Suspense>,
      ),
    );
    await server.respond();
    expect(root).toMatchRenderedOutput('FooBar');
    expect(server.requests).toBe(2);
  });

  it('#24881, #27611 (first version): lazy created on every render', async () => {
    const server = createServer();
    function Icon({icon}) {
      const LazyIcon = lazy(() => server.fetch({default: () => icon}));
      return <LazyIcon />;
    }
    const root = ReactNoop.createRoot();
    await act(() =>
      root.render(
        <Suspense fallback="Loading...">
          <Icon icon="Foo" />
          <Icon icon="Bar" />
        </Suspense>,
      ),
    );
    await server.respond();
    expect(root).toMatchRenderedOutput('FooBar');
    expect(server.requests).toBe(2);
  });

  it('#24201: what is next to a lazy component keeps its state', async () => {
    let resolve;
    let created = 0;
    const Lazy = lazy(() => new Promise(r => (resolve = r)));
    const ids = new Set();
    function Sibling() {
      const [id] = useState(() => ++created);
      const ref = useRef(null);
      if (ref.current === null) {
        ref.current = {};
      }
      const memo = useMemo(() => ({}), []);
      ids.add(id);
      ids.add(ref.current);
      ids.add(memo);
      return 'Sibling';
    }
    const root = ReactNoop.createRoot();
    await act(() =>
      root.render(
        <Suspense fallback="loading">
          <Sibling />
          <Lazy />
        </Suspense>,
      ),
    );
    await act(() => resolve({default: () => ' lazy'}));
    expect(root).toMatchRenderedOutput('Sibling lazy');
    expect(ids.size).toBe(3);
    expect(created).toBe(1);
  });

  it('#19870: nested resources in state that resolve fast', async () => {
    const server = createServer();
    function createResource(value) {
      let result = null;
      const promise = server.fetch(value).then(v => {
        result = v;
      });
      return {
        read() {
          if (result === null) {
            throw promise;
          }
          return result;
        },
      };
    }
    function Read({resource}) {
      return resource.read();
    }
    let subs = 0;
    function Sub() {
      const [resource] = useState(() => {
        subs++;
        return createResource('sub');
      });
      return (
        <Suspense fallback="loading sub">
          <Read resource={resource} />
        </Suspense>
      );
    }
    function Main({resource}) {
      return (
        <>
          <Read resource={resource} />
          <Sub />
        </>
      );
    }
    function App() {
      const [resource] = useState(() => createResource('main '));
      return (
        <Suspense fallback="loading">
          <Main resource={resource} />
        </Suspense>
      );
    }
    const root = ReactNoop.createRoot();
    await act(() => root.render(<App />));
    await server.respond();
    expect(root).toMatchRenderedOutput('main sub');
    expect(subs).toBe(1);
  });

  it('#24743 (Exhibit C), #26279: resource that a parent creates while mounting', async () => {
    const server = createServer();
    function createResource() {
      let result = null;
      const promise = server.fetch('data').then(v => {
        result = v;
      });
      return {
        read() {
          if (result === null) {
            throw promise;
          }
          return result;
        },
      };
    }
    function SecondChild({resource}) {
      return resource.read();
    }
    function FirstChild() {
      const [resource] = useState(createResource);
      return <SecondChild resource={resource} />;
    }
    const root = ReactNoop.createRoot();
    await act(() =>
      root.render(
        <Suspense fallback="loading">
          <FirstChild />
        </Suspense>,
      ),
    );
    await server.respond();
    expect(root).toMatchRenderedOutput('data');
    expect(server.requests).toBe(1);
  });

  it('#16816, #26279: the component that suspends itself keeps its state (throw)', async () => {
    const server = createServer();
    function MyComponent() {
      const [resource] = useState(() => {
        const r = {value: null};
        r.promise = server.fetch('data').then(v => {
          r.value = v;
        });
        return r;
      });
      if (resource.value === null) {
        throw resource.promise;
      }
      return resource.value;
    }
    const root = ReactNoop.createRoot();
    await act(() =>
      root.render(
        <Suspense fallback="loading">
          <MyComponent />
        </Suspense>,
      ),
    );
    await server.respond();
    expect(root).toMatchRenderedOutput('data');
    expect(server.requests).toBe(1);
  });

  it('#16816 with use()', async () => {
    const server = createServer();
    function MyComponent() {
      const [promise] = useState(() => server.fetch('data'));
      return use(promise);
    }
    const root = ReactNoop.createRoot();
    await act(() =>
      root.render(
        <Suspense fallback="loading">
          <MyComponent />
        </Suspense>,
      ),
    );
    await server.respond();
    expect(root).toMatchRenderedOutput('data');
    expect(server.requests).toBe(1);
  });

  it('#32351: a promise that is created on every render', async () => {
    const server = createServer();
    function MyComponent() {
      return use(server.fetch('data'));
    }
    const root = ReactNoop.createRoot();
    await act(() =>
      root.render(
        <Suspense fallback="loading">
          <MyComponent />
        </Suspense>,
      ),
    );
    await server.respond();
    expect(root).toMatchRenderedOutput('data');
  });

  it('#24155: a promise from useMemo above a boundary, inside another one', async () => {
    const server = createServer();
    function Child({query}) {
      return use(query);
    }
    let setParams;
    function App() {
      const [params, _setParams] = useState(0);
      setParams = _setParams;
      const promise = useMemo(() => server.fetch('data ' + params), [params]);
      return (
        <Suspense fallback="loading">
          <Child query={promise} />
        </Suspense>
      );
    }
    const root = ReactNoop.createRoot();
    await act(() => root.render(<App />));
    await server.respond();
    expect(root).toMatchRenderedOutput('data 0');
    await act(() => startTransition(() => setParams(1)));
    await server.respond();
    expect(root).toMatchRenderedOutput('data 1');
    expect(server.requests).toBe(2);
  });

  it('#33939: a fallback that keeps updating does not hold up slow content', async () => {
    let resolve;
    const promise = new Promise(r => (resolve = r));
    let tick;
    function Loading() {
      const [count, setCount] = useState(0);
      tick = () => setCount(c => c + 1);
      return 'Waiting ' + count;
    }
    function SlowThing() {
      const v = use(promise);
      // Takes longer than the interval of the fallback.
      Scheduler.log('Slow');
      Scheduler.unstable_advanceTime(100);
      return v;
    }
    const root = ReactNoop.createRoot();
    root.render(
      <Suspense fallback={<Loading />}>
        <SlowThing />
      </Suspense>,
    );
    await act(() => {});
    Scheduler.unstable_advanceTime(1000);
    jest.advanceTimersByTime(1000);
    resolve('Loaded');
    await null;
    await null;
    let renders = 0;
    for (let i = 0; i < 20; i++) {
      tick();
      await null;
      // The interval fires as soon as React yields after the slow component.
      Scheduler.unstable_flushNumberOfYields(1);
      renders += log().length;
      if (root.getChildrenAsJSX() === 'Loaded') {
        break;
      }
    }
    expect({renders, output: root.getChildrenAsJSX()}).toEqual({
      renders: 1,
      output: 'Loaded',
    });
  });

  for (const target of ['input', 'fallback']) {
    for (const isMounted of [false, true]) {
      it(`a reveal that is interrupted by the ${target}${isMounted ? ', of content that was there before' : ''}`, async () => {
        let resolve;
        let promise = isMounted ? null : new Promise(r => (resolve = r));
        const sets = {};
        function Counter({name}) {
          const [value, set] = useState(0);
          sets[name] = set;
          return '[' + value + ']';
        }
        const Row = React.memo(function Row({n, version}) {
          Scheduler.log('Row ' + n);
          return n + version + ' ';
        });
        const Data = React.memo(function Data({version}) {
          if (promise) {
            use(promise);
          }
          return ['A', 'B', 'C'].map(n => (
            <Row key={n} n={n} version={version} />
          ));
        });
        const root = ReactNoop.createRoot();
        function App({version}) {
          return (
            <>
              <Counter name="input" />
              <Suspense fallback={<Counter name="fallback" />}>
                <Data version={version} />
              </Suspense>
            </>
          );
        }
        const settle = async () => {
          for (let i = 0; i < 5; i++) {
            await null;
            Scheduler.unstable_flushAllWithoutAsserting();
          }
        };
        root.render(<App version={0} />);
        await settle();
        if (isMounted) {
          promise = new Promise(r => (resolve = r));
          root.render(<App version={1} />);
          await settle();
        }
        log();
        Scheduler.unstable_advanceTime(1000);
        jest.advanceTimersByTime(1000);
        resolve('data');
        for (let i = 0; i < 5; i++) {
          await null;
        }
        const all = [];
        for (let i = 0; i < 3; i++) {
          await null;
          Scheduler.unstable_flushNumberOfYields(1);
          const rendered = log();
          expect(rendered.length).toBe(1);
          all.push(...rendered);
          ReactNoop.flushSync(() => sets[target](i));
          all.push(...log());
        }
        await act(() => {});
        all.push(...log());
        expect(all).toEqual(['Row A', 'Row B', 'Row C']);
      });
    }
  }

  it('content that is about to be revealed continues after an interruption', async () => {
    let resolve;
    const promise = new Promise(r => (resolve = r));
    let setInput;
    let created = 0;
    function Input() {
      const [value, _setInput] = useState('');
      setInput = _setInput;
      return '[' + value + ']';
    }
    function Row({n}) {
      const [id] = useState(() => ++created);
      Scheduler.log('Row ' + n);
      return n + ':' + id + ' ';
    }
    function Data() {
      const data = use(promise);
      return (
        <>
          {data}
          <Row n="C" />
          <Row n="D" />
          <Row n="E" />
        </>
      );
    }
    const root = ReactNoop.createRoot();
    root.render(
      <>
        <Input />
        <Suspense fallback="loading">
          <Row n="A" />
          <Row n="B" />
          <Data />
        </Suspense>
      </>,
    );
    for (let i = 0; i < 5; i++) {
      await null;
      Scheduler.unstable_flushAllWithoutAsserting();
    }
    log();
    created = 0;
    Scheduler.unstable_advanceTime(1000);
    jest.advanceTimersByTime(1000);
    resolve('data ');
    for (let i = 0; i < 5; i++) {
      await null;
    }
    const all = [];
    for (let i = 0; i < 12; i++) {
      await null;
      Scheduler.unstable_flushNumberOfYields(1);
      all.push(...log());
      ReactNoop.flushSync(() => setInput(String(i)));
      all.push(...log());
    }
    await act(() => {});
    all.push(...log());
    expect(all).toEqual(['Row C', 'Row D', 'Row E']);
    expect(root).toMatchRenderedOutput('[11]A:1 B:2 data C:1 D:2 E:3 ');
  });

  it('#37309: something that updates all the time does not hold up a retry', async () => {
    let resolve;
    const Lazy = lazy(() => new Promise(r => (resolve = r)));
    function Infinite() {
      const [count, setCount] = useState(0);
      useEffect(() => {
        setCount(count + 1);
      }, [count]);
      Scheduler.log('Infinite');
      return null;
    }
    const root = ReactNoop.createRoot();
    root.render(
      <>
        <Infinite />
        <Suspense fallback="fallback">
          <Lazy />
        </Suspense>
      </>,
    );
    for (let i = 0; i < 5; i++) {
      await null;
      Scheduler.unstable_flushNumberOfYields(1);
    }
    resolve({
      default: () => {
        Scheduler.log('Lazy');
        return 'lazy';
      },
    });
    for (let i = 0; i < 100; i++) {
      await null;
      Scheduler.unstable_flushNumberOfYields(1);
      Scheduler.unstable_advanceTime(10);
      jest.advanceTimersByTime(10);
    }
    log();
    expect(root).toMatchRenderedOutput('lazy');
  });

  it('#34408: a transition does not block after a few seconds of updates', async () => {
    let setTab;
    let setCount;
    const Post = React.memo(function Post({i}) {
      Scheduler.log('Post');
      Scheduler.unstable_advanceTime(100);
      return null;
    });
    const Posts = React.memo(function Posts() {
      return Array.from({length: 30}, (_, i) => <Post key={i} i={i} />);
    });
    function App() {
      const [tab, _setTab] = useState('about');
      const [count, _setCount] = useState(0);
      setTab = _setTab;
      setCount = _setCount;
      return (
        <>
          {count + ' ' + tab}
          {tab === 'posts' ? <Posts /> : null}
        </>
      );
    }
    const root = ReactNoop.createRoot();
    await act(() => root.render(<App />));
    startTransition(() => setTab('posts'));
    let longest = 0;
    let total = 0;
    for (let i = 1; i < 100; i++) {
      await null;
      Scheduler.unstable_flushNumberOfYields(3);
      const posts = log().length;
      total += posts;
      longest = Math.max(longest, posts);
      if (root.getChildrenAsJSX() === i - 1 + ' posts') {
        break;
      }
      ReactNoop.flushSync(() => setCount(i));
      const during = log().length;
      total += during;
      longest = Math.max(longest, during);
    }
    // More than 3 in a row means that React didn't yield.
    expect({longest, total}).toEqual({longest: 3, total: 30});
  });

  it('#25563: a promise in an object that is changed when it resolves', async () => {
    let id = 0;
    const uninitialised = {};
    function useMemoRef(init) {
      const ref = useRef(uninitialised);
      if (ref.current === uninitialised) {
        ref.current = init();
      }
      return ref.current;
    }
    let renders = 0;
    function FunctionalComponent2({loading}) {
      if (++renders > 60) {
        throw new Error('loop');
      }
      useMemoRef(() => id++);
      if (loading.promise instanceof Promise) {
        throw loading.promise;
      }
      return 'resolved';
    }
    class ClassComponent1 extends React.Component {
      render() {
        return <FunctionalComponent2 loading={this.props.loading} />;
      }
    }
    let setLoading;
    function App() {
      const [loading, _setLoading] = useState(() => ({promise: null}));
      setLoading = _setLoading;
      return (
        <Suspense fallback="Loading...">
          <ClassComponent1 loading={loading} />
        </Suspense>
      );
    }
    const root = ReactNoop.createRoot();
    await act(() => root.render(<App />));
    let resolve;
    // As in the issue, this changes the previous object, not the new one.
    await act(() => setLoading({promise: new Promise(r => (resolve = r))}));
    await act(() => resolve());
    await act(() => {});
    expect(renders).toBeLessThan(10);
  });

  it('#38035: a transition commits initialValue when what it waits for resolves', async () => {
    let resolveLazy;
    let resolveValue;
    const LazyWidget = lazy(() => new Promise(r => (resolveLazy = r)));
    function SlowItem({i}) {
      Scheduler.log('Item ' + i);
      return null;
    }
    function Content({value}) {
      const v = useDeferredValue(value, 'initialValue');
      return v === 'initialValue' ? v : use(v);
    }
    function Page({value}) {
      return (
        <>
          <Content value={value} />
          <LazyWidget />
          {[0, 1, 2, 3, 4, 5].map(i => (
            <SlowItem key={i} i={i} />
          ))}
        </>
      );
    }
    let setValue;
    function App() {
      const [value, _setValue] = useState(null);
      setValue = _setValue;
      return (
        <Suspense fallback="fallback">
          {value === null ? 'before' : <Page value={value} />}
        </Suspense>
      );
    }
    const root = ReactNoop.createRoot();
    await act(() => root.render(<App />));
    const value = new Promise(r => (resolveValue = r));
    // Resolves the lazy component after so many items. At some point the
    // deferred render is running.
    startTransition(() => setValue(value));
    await null;
    Scheduler.unstable_flushNumberOfYields(OFFSET_38035);
    resolveLazy({default: () => ' widget'});
    await null;
    await null;
    await null;
    for (let i = 0; i < 20; i++) {
      await null;
      Scheduler.unstable_flushAllWithoutAsserting();
      Scheduler.unstable_advanceTime(500);
      jest.advanceTimersByTime(500);
    }
    log();
    expect(root).toMatchRenderedOutput('initialValue widget');
    await act(() => resolveValue('value'));
    log();
    expect(root).toMatchRenderedOutput('value widget');
  });
  let OFFSET_38035 = 8;
  for (const offset of [1, 3, 5, 6, 7, 9, 11, 13, 15, 17]) {
    it('#38035 with offset ' + offset, async () => {
      OFFSET_38035 = offset;
      let resolveLazy;
      const LazyWidget = lazy(() => new Promise(r => (resolveLazy = r)));
      function SlowItem({i}) {
        Scheduler.log('Item ' + i);
        return null;
      }
      function Content({value}) {
        const v = useDeferredValue(value, 'initialValue');
        return v === 'initialValue' ? v : use(v);
      }
      let setValue;
      function App() {
        const [value, _setValue] = useState(null);
        setValue = _setValue;
        return (
          <Suspense fallback="fallback">
            {value === null ? (
              'before'
            ) : (
              <>
                <Content value={value} />
                <LazyWidget />
                {[0, 1, 2, 3, 4, 5].map(i => (
                  <SlowItem key={i} i={i} />
                ))}
              </>
            )}
          </Suspense>
        );
      }
      const root = ReactNoop.createRoot();
      await act(() => root.render(<App />));
      startTransition(() => setValue(new Promise(() => {})));
      await null;
      Scheduler.unstable_flushNumberOfYields(offset);
      resolveLazy({default: () => ' widget'});
      for (let i = 0; i < 20; i++) {
        await null;
        Scheduler.unstable_flushAllWithoutAsserting();
        Scheduler.unstable_advanceTime(500);
        jest.advanceTimersByTime(500);
      }
      log();
      expect(root).toMatchRenderedOutput('initialValue widget');
    });
  }

  for (const isAct of [true, false]) {
    for (const count of [2, 3, 4]) {
      it(`#37556, #33020: ${count} boundaries that wait while the parent updates${isAct ? '' : ' (without act)'}`, async () => {
        const entries = Array.from({length: count}, () => {
          const entry = {done: false};
          entry.promise = new Promise(r => (entry.resolve = r)).then(() => {
            entry.done = true;
          });
          return entry;
        });
        let attempts = 0;
        function Tile({index}) {
          if (++attempts > 300) {
            throw new Error('Loop');
          }
          if (!entries[index].done) {
            throw entries[index].promise;
          }
          return 'content ';
        }
        function Parent() {
          const [, bump] = useState(0);
          useEffect(() => {
            bump(1);
          }, []);
          return entries.map((_, index) => (
            <Suspense key={index} fallback="loading ">
              <Tile index={index} />
            </Suspense>
          ));
        }
        const root = ReactNoop.createRoot();
        if (isAct) {
          await act(async () => root.render(<Parent />));
        } else {
          root.render(<Parent />);
          for (let i = 0; i < 100; i++) {
            await null;
            Scheduler.unstable_flushExpired();
            Scheduler.unstable_advanceTime(5);
            Scheduler.unstable_flushUntilNextPaint();
          }
        }
        expect(attempts).toBeLessThan(count * 6);
        await act(async () => entries.forEach(e => e.resolve()));
        expect(root).toMatchRenderedOutput('content '.repeat(count));
      });
    }
  }

  it('#38431: an async action that settles before the fallback commits', async () => {
    let setCount;
    let setMode;
    function Counter() {
      const [count, _setCount] = useState(0);
      setCount = _setCount;
      return 'count ' + count;
    }
    function Fallback() {
      Scheduler.log('Fallback');
      return 'loading';
    }
    const content = (
      <Suspense fallback={<Fallback />}>
        <Counter />
      </Suspense>
    );
    function App() {
      const [mode, _setMode] = useState('hidden');
      setMode = _setMode;
      return <Activity mode={mode}>{content}</Activity>;
    }
    const root = ReactNoop.createRoot();
    await act(() => root.render(<App />));
    log();
    let finishAction;
    startTransition(async () => {
      setCount(1);
      await new Promise(resolve => (finishAction = resolve));
    });
    await waitFor(['Fallback']);
    finishAction();
    for (let i = 0; i < 10; i++) {
      await null;
    }
    await act(() => {});
    await act(() => setMode('visible'));
    log();
    expect(root).toMatchRenderedOutput('count 1');
  });

  it('#37655: no false warning about the order of hooks', async () => {
    const userPromise = Promise.resolve('user');
    const companyPromise = Promise.resolve('company');
    const A = React.createContext('a');
    const B = React.createContext('b');
    function Page() {
      React.useContext(A);
      use(userPromise);
      React.useContext(B);
      use(companyPromise);
      React.useContext(A);
      const [n, setN] = useState(0);
      useEffect(() => {
        setN(1);
      }, []);
      return 'rendered ' + n;
    }
    const root = ReactNoop.createRoot();
    await act(() =>
      root.render(
        <Suspense fallback="loading">
          <Page />
        </Suspense>,
      ),
    );
    expect(root).toMatchRenderedOutput('rendered 1');
  });

  it('#25873: useMemo runs once if a second lazy component arrives during the throttle', async () => {
    let resolveA;
    let resolveB;
    const LazyA = lazy(() => new Promise(r => (resolveA = r)));
    const LazyB = lazy(() => new Promise(r => (resolveB = r)));
    let memos = 0;
    function Foo() {
      useMemo(() => memos++, []);
      return (
        <>
          foo
          <Suspense fallback="...">
            <LazyB />
          </Suspense>
        </>
      );
    }
    const root = ReactNoop.createRoot();
    root.render(
      <Suspense fallback="loading">
        <LazyA />
      </Suspense>,
    );
    await null;
    Scheduler.unstable_flushAllWithoutAsserting();
    expect(root).toMatchRenderedOutput('loading');
    resolveA({default: Foo});
    for (let i = 0; i < 5; i++) {
      await null;
    }
    Scheduler.unstable_flushAllWithoutAsserting();
    // Still throttled
    expect(root).toMatchRenderedOutput('loading');
    resolveB({default: () => 'bar'});
    for (let i = 0; i < 10; i++) {
      await null;
      await null;
      Scheduler.unstable_flushAllWithoutAsserting();
      Scheduler.unstable_advanceTime(100);
      jest.advanceTimersByTime(100);
    }
    expect(root).toMatchRenderedOutput('foobar');
    expect(memos).toBe(1);
  });

  it('#25039: a store that changes what is rendered while it is suspended', async () => {
    let value = 'waiting';
    const listeners = new Set();
    const Never = lazy(() => new Promise(() => {}));
    function Component() {
      const v = React.useSyncExternalStore(
        l => {
          listeners.add(l);
          return () => listeners.delete(l);
        },
        () => value,
      );
      return v === 'waiting' ? <Never /> : v;
    }
    const root = ReactNoop.createRoot();
    await act(() =>
      root.render(
        <Suspense fallback="loading">
          <Component />
        </Suspense>,
      ),
    );
    await act(() => {
      value = 'ready';
      listeners.forEach(l => l());
    });
    expect(root).toMatchRenderedOutput('ready');
  });

  it('#34556: an effect whose dependency was read from a mutable store', async () => {
    const store = {value: undefined, listeners: new Set()};
    function useStore() {
      const value = store.value;
      const [, setSignal] = useState(value);
      useEffect(() => {
        const l = v => startTransition(() => setSignal(v));
        store.listeners.add(l);
        l(store.value);
        return () => store.listeners.delete(l);
      }, []);
      return value;
    }
    let setExample;
    function App() {
      const [, _setExample] = useState(0);
      setExample = _setExample;
      const data = useStore();
      useEffect(() => {
        logs.push('effect ' + data);
      }, [data]);
      return String(data);
    }
    const root = ReactNoop.createRoot();
    await act(() => root.render(<App />));
    await act(() => {
      setExample(1);
    });
    await act(() => {
      setExample(0);
    });
    await act(() => {
      store.value = 1;
      store.listeners.forEach(l => l(1));
      setExample(0);
    });
    expect(root).toMatchRenderedOutput('1');
    expect(logs).toEqual(['effect undefined', 'effect 1']);
  });

  it('#34556: the order that works', async () => {
    let value;
    let update;
    let setExample;
    function App() {
      const [, _setExample] = useState(0);
      const [, setSignal] = useState(undefined);
      setExample = _setExample;
      update = v => {
        value = v;
        startTransition(() => setSignal(v));
      };
      const data = value;
      useEffect(() => {
        logs.push('effect ' + data);
      }, [data]);
      return null;
    }
    const root = ReactNoop.createRoot();
    await act(() => root.render(<App />));
    await act(() => setExample(1));
    await act(() => setExample(0));
    await act(() => {
      startTransition(() => setExample(0));
      update(1);
    });
    expect(logs).toEqual(['effect undefined', 'effect 1']);
  });

  it('#38474 (1): a consumer in memo next to something that suspended', async () => {
    const Ctx = React.createContext('init');
    function Consumer() {
      return React.useContext(Ctx);
    }
    const MemoSubtree = React.memo(() => <Consumer />);
    let pending = null;
    let resolve;
    let triggerSuspend;
    let setVal;
    function Suspender() {
      const [, setTick] = useState(0);
      triggerSuspend = () => setTick(t => t + 1);
      if (pending) {
        use(pending);
      }
      return 'ready';
    }
    function App() {
      const [val, _setVal] = useState('v1');
      setVal = _setVal;
      return (
        <Ctx.Provider value={val}>
          <Suspense fallback="loading">
            <Suspender />
            <MemoSubtree />
          </Suspense>
        </Ctx.Provider>
      );
    }
    const root = ReactNoop.createRoot();
    await act(() => root.render(<App />));
    pending = new Promise(r => (resolve = r));
    await act(() => ReactNoop.flushSync(() => triggerSuspend()));
    await act(() => ReactNoop.flushSync(() => setVal('v2')));
    await act(() => {
      pending = null;
      resolve();
    });
    expect(ReactNoop.getChildrenAsJSX ? root.getChildrenAsJSX() : null).toEqual(
      'readyv2',
    );
  });

  it('#38474 (3): nested consumers in memo in a hidden Activity', async () => {
    const Ctx = React.createContext('init');
    const ConsumerB = () => 'B:' + React.useContext(Ctx);
    const MemoB = React.memo(() => <ConsumerB />);
    function ConsumerA() {
      return (
        <>
          {'A:' + React.useContext(Ctx)}
          <MemoB />
        </>
      );
    }
    const MemoA = React.memo(() => <ConsumerA />);
    const OuterMemo = React.memo(({mode}) => (
      <Activity mode={mode}>
        <MemoA />
      </Activity>
    ));
    const root = ReactNoop.createRoot();
    const render = (value, mode) =>
      act(() =>
        root.render(
          <Ctx.Provider value={value}>
            <OuterMemo mode={mode} />
          </Ctx.Provider>,
        ),
      );
    await render('v1', 'visible');
    await render('v1', 'hidden');
    await render('v2', 'hidden');
    await render('v2', 'visible');
    expect(root).toMatchRenderedOutput('A:v2B:v2');
  });

  it('#37899: keeps state if lazy becomes the component', async () => {
    let setCount;
    function Counter() {
      const [count, _setCount] = useState(0);
      setCount = _setCount;
      return count;
    }
    const LazyCounter = lazy(() => ({
      then: resolve => resolve({default: Counter}),
    }));
    const root = ReactNoop.createRoot();
    await act(() => root.render(<LazyCounter />));
    await act(() => setCount(1));
    await act(() => root.render(<Counter />));
    expect(root).toMatchRenderedOutput('1');
  });

  it('#38441: keeps state of memo behind a new lazy', async () => {
    let setCount;
    const Counter = React.memo(function Counter() {
      const [count, _setCount] = useState(0);
      setCount = _setCount;
      return count;
    });
    const create = () =>
      lazy(() => ({then: resolve => resolve({default: Counter})}));
    const Lazy1 = create();
    const Lazy2 = create();
    const root = ReactNoop.createRoot();
    await act(() => root.render(<Lazy1 />));
    await act(() => setCount(1));
    await act(() => root.render(<Lazy2 />));
    expect(root).toMatchRenderedOutput('1');
  });

  it('#28070, #29905: boundaries with sequential data do not wait for each other', async () => {
    const cache = new Map();
    function load(key) {
      if (!cache.has(key)) {
        cache.set(
          key,
          new Promise(resolve => setTimeout(() => resolve(key), 1000)),
        );
      }
      return cache.get(key);
    }
    function Sequential({n}) {
      return use(load(n + 'a')) + use(load(n + 'b')) + ' ';
    }
    const root = ReactNoop.createRoot();
    root.render(
      [1, 2, 3, 4].map(n => (
        <Suspense key={n} fallback="... ">
          <Sequential n={n} />
        </Suspense>
      )),
    );
    let time = 0;
    while (time < 8000) {
      for (let i = 0; i < 5; i++) {
        await null;
        Scheduler.unstable_flushAllWithoutAsserting();
      }
      if (root.getChildrenAsJSX() === '1a1b 2a2b 3a3b 4a4b ') {
        break;
      }
      time += 50;
      Scheduler.unstable_advanceTime(50);
      jest.advanceTimersByTime(50);
    }
    expect(time).toBeLessThan(2500);
  });
});

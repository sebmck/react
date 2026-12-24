let React;
let ReactNoop;
let Scheduler;
let act;
let use;
let useState;
let useContext;
let Suspense;
let SuspenseList;
let Activity;
let readText;
let resolveText;
let assertLog;

describe('ReactLazyContextPropagation', () => {
  beforeEach(() => {
    jest.resetModules();

    React = require('react');
    ReactNoop = require('react-noop-renderer');
    Scheduler = require('scheduler');
    act = require('internal-test-utils').act;
    use = React.use;
    useState = React.useState;
    useContext = React.useContext;
    Suspense = React.Suspense;
    Activity = React.Activity;
    if (gate(flags => flags.enableSuspenseList)) {
      SuspenseList = React.SuspenseList;
    }

    const InternalTestUtils = require('internal-test-utils');
    assertLog = InternalTestUtils.assertLog;

    const {createTextCache} = require('internal-test-utils/createTextCache');
    ({readText, resolveText} = createTextCache());
  });

  function Text({text}) {
    Scheduler.log(text);
    return text;
  }

  it('restores changed contexts across nested providers and sibling branches', async () => {
    const root = ReactNoop.createRoot();
    const A = React.createContext('a');
    const B = React.createContext('b');
    function Reader() {
      return useContext(A) + useContext(B);
    }
    function Branch({children}) {
      return children;
    }
    const tree = (
      <Branch>
        <Branch>
          <Reader />
        </Branch>
        <A value="X">
          <Branch>
            <Reader />
          </Branch>
          <B value="Y">
            <Reader />
          </B>
          <Reader />
        </A>
        <Branch>
          <Reader />
        </Branch>
        <B value="Z">
          <Reader />
        </B>
        <Reader />
      </Branch>
    );
    function show(a, b) {
      return act(() =>
        root.render(
          <A value={a}>
            <B value={b}>{tree}</B>
          </A>,
        ),
      );
    }
    await show('1', '2');
    expect(root).toMatchRenderedOutput('12X2XYX2121Z12');
    await show('3', '4');
    expect(root).toMatchRenderedOutput('34X4XYX4343Z34');
    await show('3', '5');
    expect(root).toMatchRenderedOutput('35X5XYX5353Z35');
    await show('6', '5');
    expect(root).toMatchRenderedOutput('65X5XYX5656Z65');
  });

  it(
    'context change should prevent bailout of memoized component (useMemo -> ' +
      'no intermediate fiber)',
    async () => {
      const root = ReactNoop.createRoot();

      const Context = React.createContext(0);

      let setValue;
      function App() {
        const [value, _setValue] = useState(0);
        setValue = _setValue;

        // NOTE: It's an important part of this test that we're memoizing the
        // props of the Consumer component, as opposed to wrapping in an
        // additional memoized fiber, because the implementation propagates
        // context changes whenever a fiber bails out.
        const consumer = React.useMemo(() => <Consumer />, []);

        return <Context.Provider value={value}>{consumer}</Context.Provider>;
      }

      function Consumer() {
        const value = useContext(Context);
        // Even though Consumer is memoized, Consumer should re-render
        // DeepChild whenever the context value changes. Otherwise DeepChild
        // won't receive the new value.
        return <DeepChild value={value} />;
      }

      function DeepChild({value}) {
        return <Text text={value} />;
      }

      await act(() => {
        root.render(<App />);
      });
      assertLog([0]);
      expect(root).toMatchRenderedOutput('0');

      await act(() => {
        setValue(1);
      });
      assertLog([1]);
      expect(root).toMatchRenderedOutput('1');
    },
  );

  it('context change should prevent bailout of memoized component (memo HOC)', async () => {
    const root = ReactNoop.createRoot();

    const Context = React.createContext(0);

    let setValue;
    function App() {
      const [value, _setValue] = useState(0);
      setValue = _setValue;
      return (
        <Context.Provider value={value}>
          <Consumer />
        </Context.Provider>
      );
    }

    const Consumer = React.memo(() => {
      const value = useContext(Context);
      // Even though Consumer is memoized, Consumer should re-render
      // DeepChild whenever the context value changes. Otherwise DeepChild
      // won't receive the new value.
      return <DeepChild value={value} />;
    });

    function DeepChild({value}) {
      return <Text text={value} />;
    }

    await act(() => {
      root.render(<App />);
    });
    assertLog([0]);
    expect(root).toMatchRenderedOutput('0');

    await act(() => {
      setValue(1);
    });
    assertLog([1]);
    expect(root).toMatchRenderedOutput('1');
  });

  it('context change should prevent bailout of memoized component (PureComponent)', async () => {
    const root = ReactNoop.createRoot();

    const Context = React.createContext(0);

    let setValue;
    function App() {
      const [value, _setValue] = useState(0);
      setValue = _setValue;
      return (
        <Context.Provider value={value}>
          <Consumer />
        </Context.Provider>
      );
    }

    class Consumer extends React.PureComponent {
      static contextType = Context;
      render() {
        // Even though Consumer is memoized, Consumer should re-render
        // DeepChild whenever the context value changes. Otherwise DeepChild
        // won't receive the new value.
        return <DeepChild value={this.context} />;
      }
    }

    function DeepChild({value}) {
      return <Text text={value} />;
    }

    await act(() => {
      root.render(<App />);
    });
    assertLog([0]);
    expect(root).toMatchRenderedOutput('0');

    await act(() => {
      setValue(1);
    });
    assertLog([1]);
    expect(root).toMatchRenderedOutput('1');
  });

  it("context consumer bails out if context hasn't changed", async () => {
    const root = ReactNoop.createRoot();

    const Context = React.createContext(0);

    function App() {
      return (
        <Context.Provider value={0}>
          <Consumer />
        </Context.Provider>
      );
    }

    let setOtherValue;
    const Consumer = React.memo(() => {
      const value = useContext(Context);

      const [, _setOtherValue] = useState(0);
      setOtherValue = _setOtherValue;

      Scheduler.log('Consumer');

      return <Text text={value} />;
    });

    await act(() => {
      root.render(<App />);
    });
    assertLog(['Consumer', 0]);
    expect(root).toMatchRenderedOutput('0');

    await act(() => {
      // Intentionally calling setState to some other arbitrary value before
      // setting it back to the current one. That way an update is scheduled,
      // but we'll bail out during render when nothing has changed.
      setOtherValue(1);
      setOtherValue(0);
    });
    // NOTE: If this didn't yield anything, that indicates that we never visited
    // the consumer during the render phase, which probably means the eager
    // bailout mechanism kicked in. Because we're testing the _lazy_ bailout
    // mechanism, update this test to foil the _eager_ bailout, somehow. Perhaps
    // by switching to useReducer.
    assertLog(['Consumer']);
    expect(root).toMatchRenderedOutput('0');
  });

  it('context is propagated across retries', async () => {
    const root = ReactNoop.createRoot();

    const Context = React.createContext('A');

    let setContext;
    function App() {
      const [value, setValue] = useState('A');
      setContext = setValue;
      return (
        <Context.Provider value={value}>
          <Suspense fallback={<Text text="Loading..." />}>
            <Async />
          </Suspense>
          <Text text={value} />
        </Context.Provider>
      );
    }

    function Async() {
      const value = useContext(Context);
      readText(value);

      // When `readText` suspends, we haven't yet visited Indirection and all
      // of its children. They won't get rendered until a later retry.
      return <Indirection />;
    }

    const Indirection = React.memo(() => {
      // This child must always be consistent with the sibling Text component.
      return <DeepChild />;
    });

    function DeepChild() {
      const value = useContext(Context);
      return <Text text={value} />;
    }

    await resolveText('A');
    await act(() => {
      root.render(<App />);
    });
    assertLog(['A', 'A']);
    expect(root).toMatchRenderedOutput('AA');

    await act(() => {
      // Intentionally not wrapping in startTransition, so that the fallback
      // the fallback displays despite this being a refresh.
      setContext('B');
    });
    assertLog([
      'Suspend! [B]',
      'Loading...',
      'B',
      // pre-warming
      'Suspend! [B]',
    ]);
    expect(root).toMatchRenderedOutput('Loading...B');

    await act(async () => {
      await resolveText('B');
    });
    assertLog(['B']);
    expect(root).toMatchRenderedOutput('BB');
  });

  it('multiple contexts are propagated across retries', async () => {
    // Same as previous test, but with multiple context providers
    const root = ReactNoop.createRoot();

    const Context1 = React.createContext('A');
    const Context2 = React.createContext('A');

    let setContext;
    function App() {
      const [value, setValue] = useState('A');
      setContext = setValue;
      return (
        <Context1.Provider value={value}>
          <Context2.Provider value={value}>
            <Suspense fallback={<Text text="Loading..." />}>
              <Async />
            </Suspense>
            <Text text={value} />
          </Context2.Provider>
        </Context1.Provider>
      );
    }

    function Async() {
      const value = useContext(Context1);
      readText(value);

      // When `readText` suspends, we haven't yet visited Indirection and all
      // of its children. They won't get rendered until a later retry.
      return (
        <>
          <Indirection1 />
          <Indirection2 />
        </>
      );
    }

    const Indirection1 = React.memo(() => {
      // This child must always be consistent with the sibling Text component.
      return <DeepChild1 />;
    });

    const Indirection2 = React.memo(() => {
      // This child must always be consistent with the sibling Text component.
      return <DeepChild2 />;
    });

    function DeepChild1() {
      const value = useContext(Context1);
      return <Text text={value} />;
    }

    function DeepChild2() {
      const value = useContext(Context2);
      return <Text text={value} />;
    }

    await resolveText('A');
    await act(() => {
      root.render(<App />);
    });
    assertLog(['A', 'A', 'A']);
    expect(root).toMatchRenderedOutput('AAA');

    await act(() => {
      // Intentionally not wrapping in startTransition, so that the fallback
      // the fallback displays despite this being a refresh.
      setContext('B');
    });
    assertLog([
      'Suspend! [B]',
      'Loading...',
      'B',
      // pre-warming
      'Suspend! [B]',
    ]);
    expect(root).toMatchRenderedOutput('Loading...B');

    await act(async () => {
      await resolveText('B');
    });
    assertLog(['B', 'B']);
    expect(root).toMatchRenderedOutput('BBB');
  });

  it('context is propagated through offscreen trees', async () => {
    const root = ReactNoop.createRoot();

    const Context = React.createContext('A');

    let setContext;
    function App() {
      const [value, setValue] = useState('A');
      setContext = setValue;
      return (
        <Context.Provider value={value}>
          <React.Activity mode="hidden">
            <Indirection />
          </React.Activity>
          <Text text={value} />
        </Context.Provider>
      );
    }

    const Indirection = React.memo(() => {
      // This child must always be consistent with the sibling Text component.
      return <DeepChild />;
    });

    function DeepChild() {
      const value = useContext(Context);
      return <Text text={value} />;
    }

    await resolveText('A');
    await act(() => {
      root.render(<App />);
    });
    assertLog(['A', 'A']);
    // The text in the hidden tree is hidden.
    expect(root).toMatchRenderedOutput('A');

    await act(() => {
      setContext('B');
    });
    assertLog(['B', 'B']);
    expect(root).toMatchRenderedOutput('B');
  });

  it('multiple contexts are propagated across through offscreen trees', async () => {
    // Same as previous test, but with multiple context providers
    const root = ReactNoop.createRoot();

    const Context1 = React.createContext('A');
    const Context2 = React.createContext('A');

    let setContext;
    function App() {
      const [value, setValue] = useState('A');
      setContext = setValue;
      return (
        <Context1.Provider value={value}>
          <Context2.Provider value={value}>
            <React.Activity mode="hidden">
              <Indirection1 />
              <Indirection2 />
            </React.Activity>
            <Text text={value} />
          </Context2.Provider>
        </Context1.Provider>
      );
    }

    const Indirection1 = React.memo(() => {
      // This child must always be consistent with the sibling Text component.
      return <DeepChild1 />;
    });

    const Indirection2 = React.memo(() => {
      // This child must always be consistent with the sibling Text component.
      return <DeepChild2 />;
    });

    function DeepChild1() {
      const value = useContext(Context1);
      return <Text text={value} />;
    }

    function DeepChild2() {
      const value = useContext(Context2);
      return <Text text={value} />;
    }

    await resolveText('A');
    await act(() => {
      root.render(<App />);
    });
    assertLog(['A', 'A', 'A']);
    // The text in the hidden tree is hidden.
    expect(root).toMatchRenderedOutput('A');

    await act(() => {
      setContext('B');
    });
    assertLog(['B', 'B', 'B']);
    expect(root).toMatchRenderedOutput('B');
  });

  // @gate enableSuspenseList
  it('contexts are propagated through SuspenseList', async () => {
    // This kinda tests an implementation detail. SuspenseList has an early
    // bailout that doesn't use `bailoutOnAlreadyFinishedWork`. It probably
    // should just use that function, though.
    const Context = React.createContext('A');

    let setContext;
    function App() {
      const [value, setValue] = useState('A');
      setContext = setValue;
      const children = React.useMemo(
        () => (
          <SuspenseList revealOrder="forwards" tail="visible">
            <Child />
            <Child />
          </SuspenseList>
        ),
        [],
      );
      return <Context.Provider value={value}>{children}</Context.Provider>;
    }

    function Child() {
      const value = useContext(Context);
      return <Text text={value} />;
    }

    const root = ReactNoop.createRoot();
    await act(() => {
      root.render(<App />);
    });
    assertLog(['A', 'A']);
    expect(root).toMatchRenderedOutput('AA');

    await act(() => {
      setContext('B');
    });
    assertLog(['B', 'B']);
    expect(root).toMatchRenderedOutput('BB');
  });

  it('nested bailouts', async () => {
    // Lazy context propagation will stop propagating when it hits the first
    // match. If we bail out again inside that tree, we must resume propagating.

    const Context = React.createContext('A');

    let setContext;
    function App() {
      const [value, setValue] = useState('A');
      setContext = setValue;
      return (
        <Context.Provider value={value}>
          <ChildIndirection />
        </Context.Provider>
      );
    }

    const ChildIndirection = React.memo(() => {
      return <Child />;
    });

    function Child() {
      const value = useContext(Context);
      return (
        <>
          <Text text={value} />
          <DeepChildIndirection />
        </>
      );
    }

    const DeepChildIndirection = React.memo(() => {
      return <DeepChild />;
    });

    function DeepChild() {
      const value = useContext(Context);
      return <Text text={value} />;
    }

    const root = ReactNoop.createRoot();
    await act(() => {
      root.render(<App />);
    });
    assertLog(['A', 'A']);
    expect(root).toMatchRenderedOutput('AA');

    await act(() => {
      setContext('B');
    });
    assertLog(['B', 'B']);
    expect(root).toMatchRenderedOutput('BB');
  });

  it('nested bailouts across retries', async () => {
    // Lazy context propagation will stop propagating when it hits the first
    // match. If we bail out again inside that tree, we must resume propagating.

    const Context = React.createContext('A');

    let setContext;
    function App() {
      const [value, setValue] = useState('A');
      setContext = setValue;
      return (
        <Context.Provider value={value}>
          <Suspense fallback={<Text text="Loading..." />}>
            <Async value={value} />
          </Suspense>
        </Context.Provider>
      );
    }

    function Async({value}) {
      // When this suspends, we won't be able to visit its children during the
      // current render. So we must take extra care to propagate the context
      // change in such a way that they're aren't lost when we retry in a
      // later render.
      readText(value);
      return <Child value={value} />;
    }

    function Child() {
      const value = useContext(Context);
      return (
        <>
          <Text text={value} />
          <DeepChildIndirection />
        </>
      );
    }

    const DeepChildIndirection = React.memo(() => {
      return <DeepChild />;
    });

    function DeepChild() {
      const value = useContext(Context);
      return <Text text={value} />;
    }

    const root = ReactNoop.createRoot();
    await resolveText('A');
    await act(() => {
      root.render(<App />);
    });
    assertLog(['A', 'A']);
    expect(root).toMatchRenderedOutput('AA');

    await act(() => {
      setContext('B');
    });
    assertLog([
      'Suspend! [B]',
      'Loading...',
      // pre-warming
      'Suspend! [B]',
    ]);
    expect(root).toMatchRenderedOutput('Loading...');

    await act(async () => {
      await resolveText('B');
    });
    assertLog(['B', 'B']);
    expect(root).toMatchRenderedOutput('BB');
  });

  it('nested bailouts through offscreen trees', async () => {
    // Lazy context propagation will stop propagating when it hits the first
    // match. If we bail out again inside that tree, we must resume propagating.

    const Context = React.createContext('A');

    let setContext;
    function App() {
      const [value, setValue] = useState('A');
      setContext = setValue;
      return (
        <Context.Provider value={value}>
          <React.Activity mode="hidden">
            <Child />
          </React.Activity>
        </Context.Provider>
      );
    }

    function Child() {
      const value = useContext(Context);
      return (
        <>
          <Text text={value} />
          <DeepChildIndirection />
        </>
      );
    }

    const DeepChildIndirection = React.memo(() => {
      return <DeepChild />;
    });

    function DeepChild() {
      const value = useContext(Context);
      return <Text text={value} />;
    }

    const root = ReactNoop.createRoot();
    await act(() => {
      root.render(<App />);
    });
    assertLog(['A', 'A']);
    // The text in the hidden tree is hidden.
    expect(root).toMatchRenderedOutput('');

    await act(() => {
      setContext('B');
    });
    assertLog(['B', 'B']);
    expect(root).toMatchRenderedOutput('');
  });

  it('finds context consumers in multiple sibling branches', async () => {
    // This test confirms that when we find a matching context consumer during
    // propagation, we continue propagating to its sibling branches.

    const Context = React.createContext('A');

    let setContext;
    function App() {
      const [value, setValue] = useState('A');
      setContext = setValue;
      return (
        <Context.Provider value={value}>
          <Blah />
        </Context.Provider>
      );
    }

    const Blah = React.memo(() => {
      return (
        <>
          <Indirection />
          <Indirection />
        </>
      );
    });

    const Indirection = React.memo(() => {
      return <Child />;
    });

    function Child() {
      const value = useContext(Context);
      return <Text text={value} />;
    }

    const root = ReactNoop.createRoot();
    await act(() => {
      root.render(<App />);
    });
    assertLog(['A', 'A']);
    expect(root).toMatchRenderedOutput('AA');

    await act(() => {
      setContext('B');
    });
    assertLog(['B', 'B']);
    expect(root).toMatchRenderedOutput('BB');
  });

  it('regression: context change triggers retry of suspended Suspense boundary on initial mount', async () => {
    // Regression test for a bug where a context change above a suspended
    // Suspense boundary would fail to trigger a retry. When a Suspense
    // boundary suspends during initial mount, the primary children's fibers
    // are discarded because there is no current tree to preserve them. If
    // the suspended promise never resolves, the only way to retry is
    // something external — like a context change. Context propagation must
    // mark suspended Suspense boundaries for retry even though the consumer
    // fibers no longer exist in the tree.
    //
    // The Provider component owns the state update. The children are
    // passed in from above, so they are not re-created when the Provider
    // re-renders — this means the Suspense boundary bails out, exercising
    // the lazy context propagation path where the bug manifests.
    const Context = React.createContext(null);
    const neverResolvingPromise = new Promise(() => {});
    const resolvedThenable = {status: 'fulfilled', value: 'Result', then() {}};

    function Consumer() {
      return <Text text={use(use(Context))} />;
    }

    let setPromise;
    function Provider({children}) {
      const [promise, _setPromise] = useState(neverResolvingPromise);
      setPromise = _setPromise;
      return <Context.Provider value={promise}>{children}</Context.Provider>;
    }

    const root = ReactNoop.createRoot();
    await act(() => {
      root.render(
        <Provider>
          <Suspense fallback={<Text text="Loading" />}>
            <Consumer />
          </Suspense>
        </Provider>,
      );
    });
    assertLog(['Loading']);
    expect(root).toMatchRenderedOutput('Loading');

    await act(() => {
      setPromise(resolvedThenable);
    });
    assertLog(['Result']);
    expect(root).toMatchRenderedOutput('Result');
  });

  it('regression: context change triggers retry of suspended Suspense boundary on initial mount (nested)', async () => {
    // Same as above, but with an additional indirection component between
    // the provider and the Suspense boundary. This exercises the
    // propagateContextChanges walker path rather than the
    // propagateParentContextChanges path.
    const Context = React.createContext(null);
    const neverResolvingPromise = new Promise(() => {});
    const resolvedThenable = {status: 'fulfilled', value: 'Result', then() {}};

    function Consumer() {
      return <Text text={use(use(Context))} />;
    }

    function Indirection({children}) {
      Scheduler.log('Indirection');
      return children;
    }

    let setPromise;
    function Provider({children}) {
      const [promise, _setPromise] = useState(neverResolvingPromise);
      setPromise = _setPromise;
      return <Context.Provider value={promise}>{children}</Context.Provider>;
    }

    const root = ReactNoop.createRoot();
    await act(() => {
      root.render(
        <Provider>
          <Indirection>
            <Suspense fallback={<Text text="Loading" />}>
              <Consumer />
            </Suspense>
          </Indirection>
        </Provider>,
      );
    });
    assertLog(['Indirection', 'Loading']);
    expect(root).toMatchRenderedOutput('Loading');

    // Indirection should not re-render — only the Suspense boundary
    // should be retried.
    await act(() => {
      setPromise(resolvedThenable);
    });
    assertLog(['Result']);
    expect(root).toMatchRenderedOutput('Result');
  });

  it('reads the latest context as nested boundaries finish their first mount', async () => {
    const root = ReactNoop.createRoot();
    const Context = React.createContext(null);
    let resolveOuter;
    let resolveInner;
    const outer = new Promise(resolve => (resolveOuter = resolve));
    const inner = new Promise(resolve => (resolveInner = resolve));
    function Wait({promise}) {
      return use(promise);
    }
    function Reader() {
      return useContext(Context);
    }
    // Reuse the elements so only context changes and retries can reach them.
    const content = (
      <Suspense fallback={<Reader />}>
        <Wait promise={outer} />
        <Suspense fallback={<Reader />}>
          <Wait promise={inner} />
          <Reader />
        </Suspense>
        <Reader />
      </Suspense>
    );
    const render = value =>
      act(() => root.render(<Context value={value}>{content}</Context>));
    await render('A');
    expect(root).toMatchRenderedOutput('A');
    await render('B');
    expect(root).toMatchRenderedOutput('B');
    await act(async () => resolveOuter('outer'));
    expect(root).toMatchRenderedOutput('outerBB');
    await render('C');
    expect(root).toMatchRenderedOutput('outerCC');
    await act(async () => resolveInner('inner'));
    expect(root).toMatchRenderedOutput('outerinnerCC');
  });

  it('context change propagates to Suspense fallback (memo boundary)', async () => {
    // When a context change occurs above a Suspense boundary that is currently
    // showing its fallback, the fallback's context consumers should re-render
    // with the updated value — even if there's a memo boundary between the
    // provider and the Suspense boundary that prevents the fallback element
    // references from changing.
    const root = ReactNoop.createRoot();
    const Context = React.createContext('A');

    let setContext;
    function App() {
      const [value, _setValue] = useState('A');
      setContext = _setValue;
      return (
        <Context.Provider value={value}>
          <MemoizedWrapper />
          <Text text={value} />
        </Context.Provider>
      );
    }

    const MemoizedWrapper = React.memo(function MemoizedWrapper() {
      return (
        <Suspense fallback={<FallbackConsumer />}>
          <AsyncChild />
        </Suspense>
      );
    });

    function FallbackConsumer() {
      const value = useContext(Context);
      return <Text text={'Fallback: ' + value} />;
    }

    function AsyncChild() {
      readText('async');
      return <Text text="Content" />;
    }

    // Initial render — primary content suspends, fallback is shown
    await act(() => {
      root.render(<App />);
    });
    assertLog([
      'Suspend! [async]',
      'Fallback: A',
      'A',
      // pre-warming
      'Suspend! [async]',
    ]);
    expect(root).toMatchRenderedOutput('Fallback: AA');

    // Update context while still suspended. The fallback consumer should
    // re-render with the new value.
    await act(() => {
      setContext('B');
    });
    assertLog([
      // The Suspense boundary retries the primary children first
      'Suspend! [async]',
      'Fallback: B',
      'B',
      // pre-warming
      'Suspend! [async]',
    ]);
    expect(root).toMatchRenderedOutput('Fallback: BB');

    // Unsuspend. The primary content should render with the latest context.
    await act(async () => {
      await resolveText('async');
    });
    assertLog(['Content']);
    expect(root).toMatchRenderedOutput('ContentB');
  });

  it('context change while a fallback is showing reaches content that stays mounted', async () => {
    const Context = React.createContext('A');

    let setContext;
    function App({children}) {
      const [value, _setContext] = useState('A');
      setContext = _setContext;
      return <Context.Provider value={value}>{children}</Context.Provider>;
    }

    let resolve;
    const promise = new Promise(r => (resolve = r));
    let setIsLoading;
    function Data() {
      const [isLoading, _setIsLoading] = useState(false);
      setIsLoading = _setIsLoading;
      if (isLoading) {
        use(promise);
      }
      return <span prop="Data" />;
    }

    function Consumer() {
      const value = useContext(Context);
      return <span prop={value} />;
    }

    const root = ReactNoop.createRoot();
    await act(() => {
      root.render(
        <App>
          <div>
            <Suspense fallback={<span prop="Loading" />}>
              <Data />
              <div>
                <Consumer />
              </div>
            </Suspense>
          </div>
        </App>,
      );
    });

    // The content is already mounted when it suspends. It stays mounted,
    // hidden, while the fallback shows.
    await act(() => setIsLoading(true));
    expect(root).toMatchRenderedOutput(
      <div>
        <span hidden={true} prop="Data" />
        <div hidden={true}>
          <span prop="A" />
        </div>
        <span prop="Loading" />
      </div>,
    );

    // Update context while the fallback is showing. The host element between
    // the boundary and the consumer has no work of its own.
    await act(() => setContext('B'));

    // Unsuspend. The consumer should render with the latest context.
    await act(() => resolve());
    expect(root).toMatchRenderedOutput(
      <div>
        <span prop="Data" />
        <div>
          <span prop="B" />
        </div>
      </div>,
    );
  });

  it('context change in the render that shows a fallback reaches content that stays mounted', async () => {
    const Context = React.createContext('A');

    let setContext;
    function App({children}) {
      const [value, _setContext] = useState('A');
      setContext = _setContext;
      return <Context.Provider value={value}>{children}</Context.Provider>;
    }

    let resolve;
    const promise = new Promise(r => (resolve = r));
    let setIsLoading;
    function Data() {
      const [isLoading, _setIsLoading] = useState(false);
      setIsLoading = _setIsLoading;
      if (isLoading) {
        use(promise);
      }
      return <span prop="Data" />;
    }

    function Consumer() {
      const value = useContext(Context);
      return <span prop={value} />;
    }

    const root = ReactNoop.createRoot();
    await act(() => {
      root.render(
        <App>
          <div>
            <Suspense fallback={<span prop="Loading" />}>
              <Data />
              <div>
                <Consumer />
              </div>
            </Suspense>
          </div>
        </App>,
      );
    });

    // In one render, the context changes and the content suspends. The
    // render does not get to the consumer, which stays mounted, hidden.
    await act(() => {
      setContext('B');
      setIsLoading(true);
    });
    expect(root).toMatchRenderedOutput(
      <div>
        <span hidden={true} prop="Data" />
        <div hidden={true}>
          <span prop="A" />
        </div>
        <span prop="Loading" />
      </div>,
    );

    // Unsuspend. The consumer should render with the latest context.
    await act(() => resolve());
    expect(root).toMatchRenderedOutput(
      <div>
        <span prop="Data" />
        <div>
          <span prop="B" />
        </div>
      </div>,
    );
  });

  it('context change while a fallback is showing reaches content that resumes in the same render', async () => {
    const Context = React.createContext('A');

    let setContext;
    function App({children}) {
      const [value, _setContext] = useState('A');
      setContext = _setContext;
      return <Context.Provider value={value}>{children}</Context.Provider>;
    }

    let resolve;
    const promise = new Promise(r => (resolve = r));
    let setIsLoading;
    function Data() {
      const [isLoading, _setIsLoading] = useState(false);
      setIsLoading = _setIsLoading;
      if (isLoading) {
        use(promise);
      }
      return <span prop="Data" />;
    }

    function Consumer() {
      const value = useContext(Context);
      return <span prop={value} />;
    }

    const root = ReactNoop.createRoot();
    await act(() => {
      root.render(
        <App>
          <div>
            <Suspense fallback={<span prop="Loading" />}>
              <Data />
              <div>
                <Consumer />
              </div>
            </Suspense>
          </div>
        </App>,
      );
    });

    await act(() => setIsLoading(true));
    expect(root).toMatchRenderedOutput(
      <div>
        <span hidden={true} prop="Data" />
        <div hidden={true}>
          <span prop="A" />
        </div>
        <span prop="Loading" />
      </div>,
    );

    // The data arrives, and then the context changes. The render that
    // changes the context also shows the content again.
    await act(async () => {
      resolve();
      await promise;
      setContext('B');
    });
    expect(root).toMatchRenderedOutput(
      <div>
        <span prop="Data" />
        <div>
          <span prop="B" />
        </div>
      </div>,
    );
  });

  it('context change reaches a consumer below another consumer in content that suspends', async () => {
    const Context = React.createContext('A');

    let setContext;
    function App({children}) {
      const [value, _setContext] = useState('A');
      setContext = _setContext;
      return <Context.Provider value={value}>{children}</Context.Provider>;
    }

    let resolve;
    const promise = new Promise(r => (resolve = r));
    function Data() {
      const value = useContext(Context);
      if (value === 'B') {
        use(promise);
      }
      return <span prop="Data" />;
    }

    function Outer({children}) {
      useContext(Context);
      return children;
    }

    function Inner() {
      const value = useContext(Context);
      return <span prop={value} />;
    }

    const root = ReactNoop.createRoot();
    await act(() => {
      root.render(
        <App>
          <div>
            <Suspense fallback={<span prop="Loading" />}>
              <Data />
              <Outer>
                <div>
                  <Inner />
                </div>
              </Outer>
            </Suspense>
          </div>
        </App>,
      );
    });

    // The context change makes the content suspend. The render does not
    // get to the consumers after the component that suspended.
    await act(() => setContext('B'));
    expect(root).toMatchRenderedOutput(
      <div>
        <span hidden={true} prop="Data" />
        <div hidden={true}>
          <span prop="A" />
        </div>
        <span prop="Loading" />
      </div>,
    );

    // Unsuspend. The inner consumer should render with the latest context.
    await act(() => resolve());
    expect(root).toMatchRenderedOutput(
      <div>
        <span prop="Data" />
        <div>
          <span prop="B" />
        </div>
      </div>,
    );
  });

  it('context change reaches a consumer below another consumer in a hidden Activity', async () => {
    const Context = React.createContext('A');

    let setContext;
    function App({children}) {
      const [value, _setContext] = useState('A');
      setContext = _setContext;
      return <Context.Provider value={value}>{children}</Context.Provider>;
    }

    let setMode;
    function Toggle({children}) {
      const [mode, _setMode] = useState('hidden');
      setMode = _setMode;
      return <Activity mode={mode}>{children}</Activity>;
    }

    function Outer({children}) {
      useContext(Context);
      return children;
    }

    function Inner() {
      const value = useContext(Context);
      return <span prop={value} />;
    }

    const root = ReactNoop.createRoot();
    await act(() => {
      root.render(
        <App>
          <div>
            <Toggle>
              <Outer>
                <div>
                  <Inner />
                </div>
              </Outer>
            </Toggle>
          </div>
        </App>,
      );
    });
    expect(root).toMatchRenderedOutput(
      <div>
        <div hidden={true}>
          <span prop="A" />
        </div>
      </div>,
    );

    // Update context while the content is hidden.
    await act(() => setContext('B'));
    expect(root).toMatchRenderedOutput(
      <div>
        <div hidden={true}>
          <span prop="B" />
        </div>
      </div>,
    );

    await act(() => setMode('visible'));
    expect(root).toMatchRenderedOutput(
      <div>
        <div>
          <span prop="B" />
        </div>
      </div>,
    );
  });

  it('does not render what is below another provider with the same value', async () => {
    const root = ReactNoop.createRoot();
    const Context = React.createContext(0);

    const Hook = React.memo(() => {
      Scheduler.log('Hook ' + React.useContext(Context));
      return null;
    });
    const HookWithEffect = React.memo(() => {
      React.useEffect(() => {});
      Scheduler.log('HookWithEffect ' + React.useContext(Context));
      return null;
    });
    const Consumer = React.memo(() => (
      <Context.Consumer>
        {value => {
          Scheduler.log('Consumer ' + value);
          return null;
        }}
      </Context.Consumer>
    ));
    const Inner = React.memo(() => (
      <Context.Provider value={-1}>
        <Hook />
        <HookWithEffect />
        <Consumer />
      </Context.Provider>
    ));
    const Outer = React.memo(() => {
      Scheduler.log('Outer ' + React.useContext(Context));
      return <Inner />;
    });

    const render = value =>
      root.render(
        <Context.Provider value={value}>
          <Outer />
          <Inner />
        </Context.Provider>,
      );
    await act(() => render(1));
    Scheduler.unstable_clearLog();

    await act(() => render(2));
    assertLog(['Outer 2']);
    await act(() => React.startTransition(() => render(3)));
    assertLog(['Outer 3']);
  });

  describe('if another provider is in between', () => {
    let Outer;
    let Other;
    let Reader;
    let OtherReader;
    let root;
    beforeEach(() => {
      root = ReactNoop.createRoot();
      Outer = React.createContext('default');
      Other = React.createContext('default');
      Reader = React.memo(({name}) => {
        const value = React.useContext(Outer);
        Scheduler.log(`${name} ${value}`);
        return <b>{value}</b>;
      });
      OtherReader = React.memo(({name}) => {
        const value = React.useContext(Other);
        Scheduler.log(`${name} ${value}`);
        return <i>{value}</i>;
      });
    });

    it('still finds readers next to it and of other contexts in it', async () => {
      const Content = React.memo(() => (
        <div>
          <Reader name="before" />
          <Outer.Provider value="inner">
            <p>
              <Reader name="inside" />
              <OtherReader name="other" />
            </p>
          </Outer.Provider>
          <Reader name="after" />
        </div>
      ));
      const render = (value, other) =>
        root.render(
          <Outer.Provider value={value}>
            <Other.Provider value={other}>
              <Content />
            </Other.Provider>
          </Outer.Provider>,
        );
      await act(() => render(1, 1));
      Scheduler.unstable_clearLog();
      await act(() => render(2, 1));
      assertLog(['before 2', 'after 2']);
      await act(() => render(3, 2));
      assertLog(['before 3', 'other 2', 'after 3']);
      await act(() => render(3, 3));
      assertLog(['other 3']);
      expect(root).toMatchRenderedOutput(
        <div>
          <b>3</b>
          <p>
            <b>inner</b>
            <i>3</i>
          </p>
          <b>3</b>
        </div>,
      );
    });

    it('finds its readers if it changes as well, at any depth', async () => {
      // It only reads the value above when it renders, so nothing knows about it before that.
      const Between = React.memo(({children}) => {
        const value = React.useContext(Outer);
        return (
          <Outer.Provider value={value > 1 ? 'large' : 'small'}>
            {children}
          </Outer.Provider>
        );
      });
      const inside = (
        <section>
          <Reader name="inside" />
          <Outer.Provider value="fixed">
            <Reader name="deeper" />
          </Outer.Provider>
        </section>
      );
      const Content = React.memo(() => <Between>{inside}</Between>);
      const render = value =>
        root.render(
          <Outer.Provider value={value}>
            <Content />
          </Outer.Provider>,
        );
      await act(() => render(0));
      Scheduler.unstable_clearLog();
      await act(() => render(1));
      assertLog([]);
      await act(() => render(2));
      assertLog(['inside large']);
      await act(() => render(3));
      assertLog([]);
      await act(() => render(0));
      assertLog(['inside small']);
    });

    it('finds the right readers in content that renders later', async () => {
      const Content = React.memo(() => (
        <>
          <Reader name="outside" />
          <Outer.Provider value="inner">
            <Reader name="inside" />
          </Outer.Provider>
        </>
      ));
      const render = value =>
        root.render(
          <Outer.Provider value={value}>
            <React.Activity mode="hidden">
              <Content />
            </React.Activity>
          </Outer.Provider>,
        );
      await act(() => render(1));
      Scheduler.unstable_clearLog();
      await act(() => render(2));
      assertLog(['outside 2']);
    });

    it('finds readers next to it if it rendered first', async () => {
      const Content = React.memo(() => <Reader name="after" />);
      const render = value =>
        root.render(
          <Outer.Provider value={value}>
            <Outer.Provider value="inner">
              <i>{value}</i>
            </Outer.Provider>
            <Content />
          </Outer.Provider>,
        );
      await act(() => render(1));
      Scheduler.unstable_clearLog();
      await act(() => render(2));
      assertLog(['after 2']);
      expect(root).toMatchRenderedOutput(
        <>
          <i>2</i>
          <b>2</b>
        </>,
      );
    });

    it('finds readers of another context below what does not render', async () => {
      const Content = React.memo(() => (
        <Outer.Provider value="inner">
          <OtherReader name="other" />
        </Outer.Provider>
      ));
      const render = value =>
        root.render(
          <Outer.Provider value={value}>
            <Other.Provider value={value}>
              <Content />
            </Other.Provider>
          </Outer.Provider>,
        );
      await act(() => render(1));
      Scheduler.unstable_clearLog();
      await act(() => render(2));
      assertLog(['other 2']);
      expect(root).toMatchRenderedOutput(<i>2</i>);
    });

    it('does not render its readers if something in it has an update', async () => {
      let setCount;
      const Counter = React.memo(() => {
        const [count, _setCount] = React.useState(0);
        setCount = _setCount;
        Scheduler.log(`count ${count}`);
        return <Reader name="in the counter" />;
      });
      const Content = React.memo(() => (
        <Outer.Provider value="inner">
          <div>
            <Counter />
            <Reader name="next to it" />
          </div>
        </Outer.Provider>
      ));
      const render = value =>
        root.render(
          <Outer.Provider value={value}>
            <Content />
          </Outer.Provider>,
        );
      await act(() => render(1));
      Scheduler.unstable_clearLog();
      await act(() => {
        render(2);
        setCount(1);
      });
      assertLog(['count 1']);
    });
  });

  // https://github.com/react/react/issues/38696
  it('does not look for changed providers again for each component that bails out', async () => {
    const DEPTH = 20;
    const originalIs = Object.is;
    let comparisons = 0;
    // React keeps the function that it finds when it loads.
    Object.is = (a, b) => {
      if (a !== null && typeof a === 'object' && a.isValueOfProvider) {
        comparisons++;
      }
      return originalIs(a, b);
    };
    try {
      jest.resetModules();
      React = require('react');
      ReactNoop = require('react-noop-renderer');
      act = require('internal-test-utils').act;
      const Context = React.createContext(null);
      const Leaf = React.memo(() => null);
      const Level = ({depth}) =>
        depth === 0 ? null : (
          <>
            <Leaf />
            <Leaf />
            <Level depth={depth - 1} />
          </>
        );
      const App = ({value}) => (
        <Context.Provider value={value}>
          <Level depth={DEPTH} />
        </Context.Provider>
      );
      const root = ReactNoop.createRoot();
      const value = {isValueOfProvider: true};
      await act(() => root.render(<App value={value} />));

      // Only the provider itself compares its value.
      comparisons = 0;
      await act(() => root.render(<App value={value} />));
      expect(comparisons).toBeGreaterThan(0);
      expect(comparisons).toBeLessThan(DEPTH);

      comparisons = 0;
      await act(() => root.render(<App value={{isValueOfProvider: true}} />));
      expect(comparisons).toBeGreaterThan(0);
      if (!gate(flags => flags.persistent)) {
        // With persistent updates, each component that bails out still looks
        // for the provider if one changed.
        expect(comparisons).toBeLessThan(DEPTH);
      }
    } finally {
      Object.is = originalIs;
    }
  });
  // A provider marks what reads its context. If that had rendered already and then something
  // waited for data, the mark was still there after the commit, so it rendered and committed
  // again.
  it.each(['next to', 'around'])(
    'renders and runs effects once if a transition changes a context %s what waits for data',
    async place => {
      const Theme = React.createContext('light');
      let resolve;
      const data = new Promise(r => (resolve = r));

      function Child({theme}) {
        React.useEffect(() => {
          Scheduler.log('effect ' + theme);
        });
        return theme;
      }
      function Content({isLoading}) {
        return isLoading ? use(data) : 'old';
      }
      function Reader({children}) {
        const theme = useContext(Theme);
        Scheduler.log('render ' + theme);
        return children;
      }

      let setPage;
      function Page() {
        const [page, _setPage] = useState({theme: 'light', isLoading: false});
        setPage = _setPage;
        const content = <Content isLoading={page.isLoading} />;
        const isAround = place === 'around';
        return (
          <Theme.Provider value={page.theme}>
            <Suspense fallback="loading">
              {isAround ? null : content}
              <Theme.Consumer>
                {theme => (
                  <>
                    <Child theme={theme} />
                    <Reader>{isAround ? content : null}</Reader>
                  </>
                )}
              </Theme.Consumer>
            </Suspense>
          </Theme.Provider>
        );
      }

      const root = ReactNoop.createRoot();
      await act(() => root.render(<Page />));
      assertLog(['render light', 'effect light']);

      await act(() =>
        React.startTransition(() => setPage({theme: 'dark', isLoading: true})),
      );
      assertLog(['render dark']);

      await act(() => resolve('new'));
      assertLog(['effect dark']);
      expect(root).toMatchRenderedOutput(
        place === 'around' ? 'darknew' : 'newdark',
      );
    },
  );

  // What waits forgets which contexts it had read. So its work must not look as if it had read
  // all of them.
  it.each(['the same transition', 'another transition', 'an urgent update'])(
    'updates a context that is read after what waits for data, in %s',
    async when => {
      const First = React.createContext('first');
      const Second = React.createContext('old');
      let resolve;
      const data = new Promise(r => (resolve = r));

      function Reader({isLoading}) {
        const first = useContext(First);
        const text = isLoading ? use(data) : 'nothing';
        const second = useContext(Second);
        return `${first} ${text} ${second}`;
      }

      let setIsLoading;
      let setSecond;
      function Page() {
        const [isLoading, _setIsLoading] = useState(false);
        const [second, _setSecond] = useState('old');
        setIsLoading = _setIsLoading;
        setSecond = _setSecond;
        return (
          <Second.Provider value={second}>
            <Suspense fallback="loading">
              <Reader isLoading={isLoading} />
            </Suspense>
          </Second.Provider>
        );
      }

      const root = ReactNoop.createRoot();
      await act(() => root.render(<Page />));
      await act(() =>
        React.startTransition(() => {
          setIsLoading(true);
          if (when === 'the same transition') {
            setSecond('new');
          }
        }),
      );
      if (when === 'another transition') {
        await act(() => React.startTransition(() => setSecond('new')));
      } else if (when === 'an urgent update') {
        await act(() => setSecond('new'));
        expect(root).toMatchRenderedOutput('first nothing new');
      }
      await act(() => resolve('data'));
      expect(root).toMatchRenderedOutput('first data new');
    },
  );

  it('keeps hook reads and all the contexts returned as children', async () => {
    const root = ReactNoop.createRoot();
    const A = React.createContext('a');
    const B = React.createContext('b');
    const C = React.createContext('c');
    const D = React.createContext('d');

    function Read() {
      return [useContext(A), B, C, B, D];
    }

    const children = <Read />;
    async function render(a, b, c, d) {
      await act(() => {
        root.render(
          <A value={a}>
            <B value={b}>
              <C value={c}>
                <D value={d}>{children}</D>
              </C>
            </B>
          </A>,
        );
      });
      expect(root).toMatchRenderedOutput(a + b + c + b + d);
    }

    await render('a', 'b', 'c', 'd');
    await render('a', 'b', 'C', 'd');
    await render('A', 'b', 'C', 'd');
    await render('A', 'b', 'C', 'D');
    await render('A', 'B', 'C', 'D');
  });

  it('rechecks other dependencies after an interrupted provider change', async () => {
    const root = ReactNoop.createRoot();
    const A = React.createContext('a');
    const B = React.createContext('b');
    let resolve;
    const promise = new Promise(r => {
      resolve = r;
    });
    let suspended = false;

    function Read() {
      const a = useContext(A);
      const b = useContext(B);
      if (b === 'pending') {
        suspended = true;
        use(promise);
      }
      return a + b;
    }
    const child = <Read />;
    function render(a, b) {
      root.render(
        <Suspense fallback="Loading">
          <A value={a}>
            <B value={b}>{child}</B>
          </A>
        </Suspense>,
      );
    }

    await act(() => render('a', 'b'));
    expect(root).toMatchRenderedOutput('ab');
    await act(() => React.startTransition(() => render('a', 'pending')));
    expect(suspended).toBe(true);
    expect(root).toMatchRenderedOutput('ab');

    // B returns to its committed value while A changes.
    await act(() => render('A', 'b'));
    expect(root).toMatchRenderedOutput('Ab');
    await act(() => resolve());
    expect(root).toMatchRenderedOutput('Ab');
  });
});

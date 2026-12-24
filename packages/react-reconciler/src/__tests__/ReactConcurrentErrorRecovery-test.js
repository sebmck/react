let React;
let ReactNoop;
let Scheduler;
let act;
let Suspense;
let readText;
let resolveText;
let rejectText;
let startTransition;
let use;
let assertLog;

describe('ReactConcurrentErrorRecovery', () => {
  beforeEach(() => {
    jest.resetModules();

    React = require('react');
    ReactNoop = require('react-noop-renderer');
    Scheduler = require('scheduler');
    act = require('internal-test-utils').act;
    Suspense = React.Suspense;
    startTransition = React.startTransition;
    use = React.use;

    const InternalTestUtils = require('internal-test-utils');
    assertLog = InternalTestUtils.assertLog;

    const {createTextCache} = require('internal-test-utils/createTextCache');
    ({readText, resolveText, rejectText} = createTextCache());
  });

  function Text({text}) {
    Scheduler.log(text);
    return text;
  }

  function AsyncText({text}) {
    readText(text);
    Scheduler.log(text);
    return text;
  }

  it('errors during a refresh transition should not force fallbacks to display (suspend then error)', async () => {
    class ErrorBoundary extends React.Component {
      state = {error: null};
      static getDerivedStateFromError(error) {
        return {error};
      }
      render() {
        if (this.state.error !== null) {
          return <Text text={this.state.error.message} />;
        }
        return this.props.children;
      }
    }

    function App({step}) {
      return (
        <>
          <Suspense fallback={<Text text="Loading..." />}>
            <ErrorBoundary>
              <AsyncText text={'A' + step} />
            </ErrorBoundary>
          </Suspense>
          <Suspense fallback={<Text text="Loading..." />}>
            <ErrorBoundary>
              <AsyncText text={'B' + step} />
            </ErrorBoundary>
          </Suspense>
        </>
      );
    }

    // Initial render
    const root = ReactNoop.createRoot();
    resolveText('A1');
    resolveText('B1');
    await act(() => {
      root.render(<App step={1} />);
    });
    assertLog(['A1', 'B1']);
    expect(root).toMatchRenderedOutput('A1B1');

    // Start a refresh transition
    await act(() => {
      startTransition(() => {
        root.render(<App step={2} />);
      });
    });
    assertLog(['Suspend! [A2]', 'Loading...', 'Suspend! [B2]', 'Loading...']);
    // Because this is a refresh, we don't switch to a fallback
    expect(root).toMatchRenderedOutput('A1B1');

    // B fails to load.
    await act(() => {
      rejectText('B2', new Error('Oops!'));
    });

    // Because we're still suspended on A, we can't show an error boundary. We
    // should wait for A to resolve.
    assertLog(['Suspend! [A2]', 'Loading...', 'Error! [B2]', 'Oops!']);
    // Remain on previous screen.
    expect(root).toMatchRenderedOutput('A1B1');

    // A finishes loading.
    await act(() => {
      resolveText('A2');
    });
    assertLog(['A2', 'Error! [B2]', 'Oops!', 'A2', 'Error! [B2]', 'Oops!']);
    // Now we can show the error boundary that's wrapped around B.
    expect(root).toMatchRenderedOutput('A2Oops!');
  });

  it('errors during a refresh transition should not force fallbacks to display (error then suspend)', async () => {
    class ErrorBoundary extends React.Component {
      state = {error: null};
      static getDerivedStateFromError(error) {
        return {error};
      }
      render() {
        if (this.state.error !== null) {
          return <Text text={this.state.error.message} />;
        }
        return this.props.children;
      }
    }

    function App({step}) {
      return (
        <>
          <Suspense fallback={<Text text="Loading..." />}>
            <ErrorBoundary>
              <AsyncText text={'A' + step} />
            </ErrorBoundary>
          </Suspense>
          <Suspense fallback={<Text text="Loading..." />}>
            <ErrorBoundary>
              <AsyncText text={'B' + step} />
            </ErrorBoundary>
          </Suspense>
        </>
      );
    }

    // Initial render
    const root = ReactNoop.createRoot();
    resolveText('A1');
    resolveText('B1');
    await act(() => {
      root.render(<App step={1} />);
    });
    assertLog(['A1', 'B1']);
    expect(root).toMatchRenderedOutput('A1B1');

    // Start a refresh transition
    await act(() => {
      startTransition(() => {
        root.render(<App step={2} />);
      });
    });
    assertLog(['Suspend! [A2]', 'Loading...', 'Suspend! [B2]', 'Loading...']);
    // Because this is a refresh, we don't switch to a fallback
    expect(root).toMatchRenderedOutput('A1B1');

    // A fails to load.
    await act(() => {
      rejectText('A2', new Error('Oops!'));
    });

    // Because we're still suspended on B, we can't show an error boundary. We
    // should wait for B to resolve.
    assertLog(['Error! [A2]', 'Oops!', 'Suspend! [B2]', 'Loading...']);
    // Remain on previous screen.
    expect(root).toMatchRenderedOutput('A1B1');

    // B finishes loading.
    await act(() => {
      resolveText('B2');
    });
    assertLog(['Error! [A2]', 'Oops!', 'B2', 'Error! [A2]', 'Oops!', 'B2']);
    // Now we can show the error boundary that's wrapped around B.
    expect(root).toMatchRenderedOutput('Oops!B2');
  });

  it('suspending in the shell (outside a Suspense boundary) should not throw, warn, or log during a transition', async () => {
    class ErrorBoundary extends React.Component {
      state = {error: null};
      static getDerivedStateFromError(error) {
        return {error};
      }
      render() {
        if (this.state.error !== null) {
          return <Text text={this.state.error.message} />;
        }
        return this.props.children;
      }
    }

    // The initial render suspends without a Suspense boundary. Since it's
    // wrapped in startTransition, it suspends instead of erroring.
    const root = ReactNoop.createRoot();
    await act(() => {
      startTransition(() => {
        root.render(<AsyncText text="Async" />);
      });
    });
    assertLog(['Suspend! [Async]']);
    expect(root).toMatchRenderedOutput(null);

    // This also works if the suspended component is wrapped with an error
    // boundary. (This is only interesting because when a component suspends
    // outside of a transition, we throw an error, which can be captured by
    // an error boundary.
    await act(() => {
      startTransition(() => {
        root.render(
          <ErrorBoundary>
            <AsyncText text="Async" />
          </ErrorBoundary>,
        );
      });
    });
    assertLog(['Suspend! [Async]']);
    expect(root).toMatchRenderedOutput(null);

    // Continues rendering once data resolves
    await act(() => {
      resolveText('Async');
    });
    assertLog(['Async']);
    expect(root).toMatchRenderedOutput('Async');
  });

  it(
    'errors during a suspended transition at the shell should not force ' +
      'fallbacks to display (error then suspend)',
    async () => {
      // This is similar to the earlier test for errors that occur during
      // a refresh transition. Suspending in the shell is conceptually the same
      // as a refresh, but they have slightly different implementation paths.

      class ErrorBoundary extends React.Component {
        state = {error: null};
        static getDerivedStateFromError(error) {
          return {error};
        }
        render() {
          if (this.state.error !== null) {
            return (
              <Text text={'Caught an error: ' + this.state.error.message} />
            );
          }
          return this.props.children;
        }
      }

      function Throws() {
        throw new Error('Oops!');
      }

      // Suspend and throw in the same transition
      const root = ReactNoop.createRoot();
      await act(() => {
        startTransition(() => {
          root.render(
            <>
              <AsyncText text="Async" />
              <ErrorBoundary>
                <Throws />
              </ErrorBoundary>
            </>,
          );
        });
      });
      assertLog([
        'Suspend! [Async]',
        // pre-warming
        'Caught an error: Oops!',
      ]);
      // The render suspended without committing the error.
      expect(root).toMatchRenderedOutput(null);

      // Try the reverse order, too: throw then suspend
      await act(() => {
        startTransition(() => {
          root.render(
            <>
              <AsyncText text="Async" />
              <ErrorBoundary>
                <Throws />
              </ErrorBoundary>
            </>,
          );
        });
      });
      assertLog(['Suspend! [Async]', 'Caught an error: Oops!']);
      expect(root).toMatchRenderedOutput(null);

      await act(async () => {
        await resolveText('Async');
      });

      assertLog([
        'Async',
        'Caught an error: Oops!',

        // Try recovering from the error by rendering again synchronously
        'Async',
        'Caught an error: Oops!',
      ]);

      expect(root).toMatchRenderedOutput('AsyncCaught an error: Oops!');
    },
  );

  describe('with a suspended transition', () => {
    let root;
    let setContent;
    let setOther;
    let setShell;

    let ErrorBoundary;

    function Throws() {
      throw new Error('Oops!');
    }

    function Async({text}) {
      return use(promises[text]);
    }

    let promises;
    let resolves;

    beforeEach(async () => {
      ErrorBoundary = class extends React.Component {
        state = {error: null};
        static getDerivedStateFromError(error) {
          return {error};
        }
        render() {
          return this.state.error !== null
            ? this.state.error.message
            : this.props.children;
        }
      };
      promises = {};
      resolves = {};
      ['B', 'C'].forEach(text => {
        promises[text] = new Promise(resolve => {
          resolves[text] = () => resolve(text);
        });
      });
      function Content() {
        const [content, _setContent] = React.useState('A');
        setContent = _setContent;
        return content;
      }
      function Other() {
        const [other, _setOther] = React.useState(null);
        setOther = _setOther;
        return other;
      }
      function Shell() {
        const [shell, _setShell] = React.useState(null);
        setShell = _setShell;
        return shell;
      }
      root = ReactNoop.createRoot();
      await act(() => {
        root.render(
          <>
            <Suspense fallback="[Loading content]">
              <Content />
            </Suspense>
            <Other />
            <Shell />
          </>,
        );
      });
      // Nothing replaces the content while the new one loads.
      await act(() => {
        startTransition(() => setContent(<Async text="B" />));
      });
      expect(root).toMatchRenderedOutput('A');
    });

    it('keeps the content if an urgent update errors', async () => {
      await act(() => {
        setOther(
          <ErrorBoundary>
            <Throws />
          </ErrorBoundary>,
        );
      });
      expect(root).toMatchRenderedOutput('AOops!');
      await act(() => resolves.B());
      expect(root).toMatchRenderedOutput('BOops!');
    });

    it('does not show an error that the suspended transition fixes', async () => {
      let setIsFixed;
      let setIsBroken;
      function Broken() {
        const [isFixed, _setIsFixed] = React.useState(false);
        const [isBroken, _setIsBroken] = React.useState(false);
        setIsFixed = _setIsFixed;
        setIsBroken = _setIsBroken;
        if (isBroken && !isFixed) {
          throw new Error('Oops!');
        }
        return isFixed ? 'fixed' : 'ok';
      }
      await act(() => {
        setOther(
          <ErrorBoundary>
            <Broken />
          </ErrorBoundary>,
        );
      });
      expect(root).toMatchRenderedOutput('Aok');
      await act(() => {
        startTransition(() => {
          setContent(<Async text="C" />);
          setIsFixed(true);
        });
      });
      expect(root).toMatchRenderedOutput('Aok');
      await act(() => setIsBroken(true));
      // A fallback is better than an error that stays.
      expect(root).toMatchRenderedOutput('[Loading content]fixed');
      await act(() => resolves.C());
      expect(root).toMatchRenderedOutput('Cfixed');
    });

    it('does not show an error that the suspended transition fixes next to another one', async () => {
      const setters = {};
      // It only throws if its state is odd.
      function Counter({name}) {
        const [count, setCount] = React.useState(0);
        setters[name] = () => setCount(c => c + 1);
        if (count % 2 === 1) {
          throw new Error(name + ' failed.');
        }
        return name + count;
      }
      await act(() => {
        setOther(
          <>
            <ErrorBoundary>
              <Counter name="D" />
            </ErrorBoundary>
            <ErrorBoundary>
              <Counter name="E" />
            </ErrorBoundary>
          </>,
        );
      });
      expect(root).toMatchRenderedOutput('AD0E0');
      // The transition fixes D, but breaks E.
      await act(() => {
        startTransition(() => {
          setContent(<Async text="C" />);
          setters.D();
          setters.E();
        });
      });
      await act(() => setters.D());
      expect(root).toMatchRenderedOutput('[Loading content]D2E failed.');
      await act(() => resolves.C());
      expect(root).toMatchRenderedOutput('CD2E failed.');
    });

    it('counts separate errors from the same mounted parent on retry', async () => {
      let setBroken;
      let setMoved;
      function Group({count}) {
        const children = [];
        for (let i = 0; i < count; i++) {
          children.push(
            <ErrorBoundary key={i}>
              <Throws />
            </ErrorBoundary>,
          );
        }
        return children;
      }
      function Groups() {
        const [broken, updateBroken] = React.useState(false);
        const [moved, updateMoved] = React.useState(false);
        setBroken = updateBroken;
        setMoved = updateMoved;
        return (
          <>
            <Group count={broken ? (moved ? 1 : 2) : 0} />
            {'/'}
            <Group count={broken ? (moved ? 2 : 1) : 0} />
          </>
        );
      }
      await act(() => setOther(<Groups />));
      await act(() => {
        startTransition(() => {
          setContent(<Async text="C" />);
          setMoved(true);
        });
      });
      expect(root).toMatchRenderedOutput('A/');
      // Both renders have three errors and the same two mounted sources.
      // The transition fixes one error from the first source.
      await act(() => setBroken(true));
      expect(root).toMatchRenderedOutput('[Loading content]Oops!/Oops!Oops!');
      await act(() => resolves.C());
      expect(root).toMatchRenderedOutput('COops!/Oops!Oops!');
    });

    it('keeps the content if an update of something on the page errors', async () => {
      const setters = {};
      function Counter({name}) {
        const [count, setCount] = React.useState(0);
        setters[name] = () => setCount(c => c + 1);
        if (count % 2 === 1) {
          throw new Error(name + ' failed.');
        }
        return name + count;
      }
      await act(() => {
        setOther(
          <ErrorBoundary>
            <Counter name="D" />
          </ErrorBoundary>,
        );
      });
      await act(() => {
        startTransition(() => setContent(<Async text="C" />));
      });
      await act(() => setters.D());
      expect(root).toMatchRenderedOutput('AD failed.');
      await act(() => resolves.C());
      expect(root).toMatchRenderedOutput('CD failed.');
    });

    it('shows the error of an urgent update if a transition suspends in the shell', async () => {
      await act(() => {
        startTransition(() => setShell(<Async text="C" />));
      });
      await act(() => {
        setOther(
          <ErrorBoundary>
            <Throws />
          </ErrorBoundary>,
        );
      });
      expect(root).toMatchRenderedOutput('AOops!');
      await act(() => {
        resolves.B();
        resolves.C();
      });
      expect(root).toMatchRenderedOutput('BOops!C');
    });

    it('keeps the content if prerendering behind a fallback errors', async () => {
      await act(() => {
        setOther(
          <Suspense fallback="[Loading other]">
            <Async text="C" />
            <ErrorBoundary>
              <Throws />
            </ErrorBoundary>
          </Suspense>,
        );
      });
      expect(root).toMatchRenderedOutput('A[Loading other]');
      await act(() => resolves.B());
      expect(root).toMatchRenderedOutput('B[Loading other]');
      await act(() => resolves.C());
      expect(root).toMatchRenderedOutput('BCOops!');
    });

    it('shows the error of another transition', async () => {
      await act(() => {
        startTransition(() =>
          setOther(
            <ErrorBoundary>
              <Throws />
            </ErrorBoundary>,
          ),
        );
      });
      expect(root).toMatchRenderedOutput('AOops!');
      await act(() => resolves.B());
      expect(root).toMatchRenderedOutput('BOops!');
    });
  });
});

let React;
let ReactNoop;
let Scheduler;
let act;
let assertLog;
let waitFor;
let waitForPaint;
let waitForAll;
let waitForMicrotasks;
let textCache;
let startTransition;
let Suspense;
let Activity;

describe('ReactSiblingPrerendering', () => {
  beforeEach(() => {
    jest.resetModules();

    React = require('react');
    ReactNoop = require('react-noop-renderer');
    Scheduler = require('scheduler');
    act = require('internal-test-utils').act;
    assertLog = require('internal-test-utils').assertLog;
    waitFor = require('internal-test-utils').waitFor;
    waitForPaint = require('internal-test-utils').waitForPaint;
    waitForAll = require('internal-test-utils').waitForAll;
    waitForMicrotasks = require('internal-test-utils').waitForMicrotasks;
    startTransition = React.startTransition;
    Suspense = React.Suspense;
    Activity = React.Activity;

    textCache = new Map();
  });

  function resolveText(text) {
    const record = textCache.get(text);
    if (record === undefined) {
      const newRecord = {
        status: 'resolved',
        value: text,
      };
      textCache.set(text, newRecord);
    } else if (record.status === 'pending') {
      const thenable = record.value;
      record.status = 'resolved';
      record.value = text;
      thenable.pings.forEach(t => t());
    }
  }

  function readText(text) {
    const record = textCache.get(text);
    if (record !== undefined) {
      switch (record.status) {
        case 'pending':
          Scheduler.log(`Suspend! [${text}]`);
          throw record.value;
        case 'rejected':
          throw record.value;
        case 'resolved':
          return record.value;
      }
    } else {
      Scheduler.log(`Suspend! [${text}]`);
      const thenable = {
        pings: [],
        then(resolve) {
          if (newRecord.status === 'pending') {
            thenable.pings.push(resolve);
          } else {
            Promise.resolve().then(() => resolve(newRecord.value));
          }
        },
      };

      const newRecord = {
        status: 'pending',
        value: thenable,
      };
      textCache.set(text, newRecord);

      throw thenable;
    }
  }

  // function getText(text) {
  //   const record = textCache.get(text);
  //   if (record === undefined) {
  //     const thenable = {
  //       pings: [],
  //       then(resolve) {
  //         if (newRecord.status === 'pending') {
  //           thenable.pings.push(resolve);
  //         } else {
  //           Promise.resolve().then(() => resolve(newRecord.value));
  //         }
  //       },
  //     };
  //     const newRecord = {
  //       status: 'pending',
  //       value: thenable,
  //     };
  //     textCache.set(text, newRecord);
  //     return thenable;
  //   } else {
  //     switch (record.status) {
  //       case 'pending':
  //         return record.value;
  //       case 'rejected':
  //         return Promise.reject(record.value);
  //       case 'resolved':
  //         return Promise.resolve(record.value);
  //     }
  //   }
  // }

  function Text({text}) {
    Scheduler.log(text);
    return text;
  }

  function AsyncText({text}) {
    readText(text);
    Scheduler.log(text);
    return text;
  }

  it("don't prerender siblings when something errors", async () => {
    class ErrorBoundary extends React.Component {
      state = {error: null};
      static getDerivedStateFromError(error) {
        return {error};
      }
      render() {
        if (this.state.error) {
          return <Text text={this.state.error.message} />;
        }
        return this.props.children;
      }
    }

    function Oops() {
      throw new Error('Oops!');
    }

    function App() {
      return (
        <>
          <div>
            <ErrorBoundary>
              <Oops />
              <AsyncText text="A" />
            </ErrorBoundary>
          </div>
          <div>
            <AsyncText text="B" />
            <AsyncText text="C" />
          </div>
        </>
      );
    }

    const root = ReactNoop.createRoot();
    await act(() => startTransition(() => root.render(<App />)));
    assertLog([
      'Oops!',

      // A is skipped because we don't prerender siblings when
      // something errors.

      'Suspend! [B]',

      // After B suspends, we're still able to prerender C without starting
      // over because there's no fallback, so the root is blocked from
      // committing anyway.
      'Suspend! [C]',
    ]);
  });

  it("don't skip siblings when rendering inside a hidden tree", async () => {
    function App() {
      return (
        <>
          <Text text="A" />
          <Activity mode="hidden">
            <Suspense fallback={<Text text="Loading..." />}>
              <AsyncText text="B" />
              <AsyncText text="C" />
            </Suspense>
          </Activity>
        </>
      );
    }

    const root = ReactNoop.createRoot();
    await act(async () => {
      startTransition(async () => root.render(<App />));

      // The first render includes only the visible part of the tree. The
      // hidden content is deferred until later.
      await waitForPaint(['A']);
      expect(root).toMatchRenderedOutput('A');

      if (gate(flags => flags.enableYieldingBeforePassive)) {
        // Passive effects.
        await waitForPaint([]);
      }
      // The second render is a prerender of the hidden content.
      await waitForPaint([
        'Suspend! [B]',
        // If B and C were visible, C would not have been attempted
        // during this pass, because it would prevented the fallback
        // from showing.
        'Suspend! [C]',
        'Loading...',
      ]);
      expect(root).toMatchRenderedOutput('A');
    });
  });

  it('start prerendering retries right after the fallback commits', async () => {
    function App() {
      return (
        <Suspense fallback={<Text text="Loading..." />}>
          <AsyncText text="A" />
          <AsyncText text="B" />
        </Suspense>
      );
    }

    const root = ReactNoop.createRoot();
    await act(async () => {
      startTransition(() => root.render(<App />));

      // On the first attempt, A suspends. Unwind and show a fallback, without
      // attempting B.
      await waitForPaint(['Suspend! [A]', 'Loading...']);
      expect(root).toMatchRenderedOutput('Loading...');

      // Immediately after the fallback commits, retry the boundary again. This
      // time we include B, since we're not blocking the fallback from showing.
      if (gate(flags => flags.enableYieldingBeforePassive)) {
        // Passive effects.
        await waitForPaint([]);
      }
      await waitForPaint(['Suspend! [A]', 'Suspend! [B]']);
    });
    expect(root).toMatchRenderedOutput('Loading...');
  });

  it('switch back to normal rendering mode if a ping occurs during prerendering', async () => {
    function App() {
      return (
        <div>
          <Suspense fallback={<Text text="Loading outer..." />}>
            <div>
              <Text text="A" />
              <AsyncText text="B" />
            </div>
            <div>
              <Suspense fallback={<Text text="Loading inner..." />}>
                <AsyncText text="C" />
                <AsyncText text="D" />
              </Suspense>
            </div>
          </Suspense>
        </div>
      );
    }

    const root = ReactNoop.createRoot();
    await act(async () => {
      startTransition(() => root.render(<App />));

      // On the first attempt, B suspends. Unwind and show a fallback, without
      // attempting the siblings.
      await waitForPaint(['A', 'Suspend! [B]', 'Loading outer...']);
      expect(root).toMatchRenderedOutput(<div>Loading outer...</div>);

      // Now that the fallback is visible, we can prerender the siblings. Start
      // prerendering, then yield to simulate an interleaved event.

      // To avoid the Suspense throttling mechanism, let's pretend there's been
      // more than a Just Noticeable Difference since we rendered the
      // outer fallback.
      Scheduler.unstable_advanceTime(500);

      // During the render phase, but before we get to B again, resolve its
      // promise. We should re-enter normal rendering mode, but we also
      // shouldn't unwind and lose our work-in-progress.
      await resolveText('B');
      await waitForPaint([
        'B',
        'Suspend! [C]',

        // If we were still in prerendering mode, then we would have attempted
        // to render D here. But since we received new data, we will skip the
        // remaining siblings to unblock the inner fallback.
        'Loading inner...',
      ]);

      expect(root).toMatchRenderedOutput(
        <div>
          <div>AB</div>
          <div>Loading inner...</div>
        </div>,
      );
    });

    // Now that the inner fallback is showing, we can prerender the rest of
    // the tree.
    assertLog([
      // NOTE: C renders twice instead of once because when B resolved, it
      // was treated like a retry update, not just a ping. So first it
      // regular renders, then it prerenders. TODO: We should be able to
      // optimize this by detecting inside the retry listener that the
      // outer boundary is no longer suspended, and therefore doesn't need
      // to be updated.
      ...[],

      // Now we're in prerender mode, so D is incuded in this attempt.
      'Suspend! [C]',
      'Suspend! [D]',
    ]);
    expect(root).toMatchRenderedOutput(
      <div>
        <div>AB</div>
        <div>Loading inner...</div>
      </div>,
    );
  });

  it("don't throw out completed work in order to prerender", async () => {
    function App() {
      return (
        <div>
          <Suspense fallback={<Text text="Loading outer..." />}>
            <div>
              <AsyncText text="A" />
            </div>
            <div>
              <Suspense fallback={<Text text="Loading inner..." />}>
                <AsyncText text="B" />
                <AsyncText text="C" />
              </Suspense>
            </div>
          </Suspense>
        </div>
      );
    }

    const root = ReactNoop.createRoot();
    await act(async () => {
      startTransition(() => root.render(<App />));

      await waitForPaint(['Suspend! [A]', 'Loading outer...']);
      expect(root).toMatchRenderedOutput(<div>Loading outer...</div>);

      // Before the prerendering of the inner boundary starts, the data for A
      // resolves, so we try rendering that again.
      await resolveText('A');
      // This produces a new tree that we can show. However, the commit phase
      // is throttled because it's been less than a Just Noticeable Difference
      // since the outer fallback was committed.
      //
      // In the meantime, we could choose to start prerendering C, but instead
      // we wait for a JND to elapse and the commit to finish — it's not
      // worth discarding the work we've already done.
      await waitForAll([
        'A',
        'Suspend! [B]',

        // C is skipped because we're no longer in prerendering mode; there's
        // a new fallback we can show.
        'Loading inner...',
      ]);
      expect(root).toMatchRenderedOutput(<div>Loading outer...</div>);

      // Fire the timer to commit the outer fallback.
      jest.runAllTimers();
      expect(root).toMatchRenderedOutput(
        <div>
          <div>A</div>
          <div>Loading inner...</div>
        </div>,
      );
    });
    // Once the inner fallback is committed, we can start prerendering C.
    assertLog(['Suspend! [B]', 'Suspend! [C]']);
  });

  it(
    "don't skip siblings during the retry if there was a ping since the " +
      'first attempt',
    async () => {
      function App() {
        return (
          <>
            <div>
              <Suspense fallback={<Text text="Loading outer..." />}>
                <div>
                  <AsyncText text="A" />
                </div>
                <div>
                  <Suspense fallback={<Text text="Loading inner..." />}>
                    <AsyncText text="B" />
                    <AsyncText text="C" />
                  </Suspense>
                </div>
              </Suspense>
            </div>
            <div>
              <Text text="D" />
            </div>
          </>
        );
      }

      const root = ReactNoop.createRoot();
      await act(async () => {
        startTransition(() => root.render(<App />));

        // On the first attempt, A suspends. Unwind and show a fallback, without
        // attempting B or C.
        await waitFor([
          'Suspend! [A]',
          'Loading outer...',

          // Yield to simulate an interleaved event
        ]);

        // Ping the promise for A before the render phase has finished, as might
        // happen in an interleaved network event
        await resolveText('A');

        // Now continue rendering the rest of the tree.
        await waitForPaint(['D']);
        expect(root).toMatchRenderedOutput(
          <>
            <div>Loading outer...</div>
            <div>D</div>
          </>,
        );

        if (gate(flags => flags.enableYieldingBeforePassive)) {
          // Passive effects.
          await waitForPaint([]);
        }
        // Immediately after the fallback commits, retry the boundary again.
        // Because the promise for A resolved, this is a normal render, _not_
        // a prerender. So when we proceed to B, and B suspends, we unwind again
        // without attempting C. The practical benefit of this is that we don't
        // block the inner Suspense fallback from appearing.
        await waitForPaint(['A', 'Suspend! [B]', 'Loading inner...']);
        // (Since this is a retry, the commit phase is throttled by a timer.)
        jest.runAllTimers();
        // The inner fallback is now visible.
        expect(root).toMatchRenderedOutput(
          <>
            <div>
              <div>A</div>
              <div>Loading inner...</div>
            </div>
            <div>D</div>
          </>,
        );

        if (gate(flags => flags.enableYieldingBeforePassive)) {
          // Passive effects.
          await waitForPaint([]);
        }
        // Now we can proceed to prerendering C.
        await waitForPaint(['Suspend! [B]', 'Suspend! [C]']);
      });
      assertLog([]);
    },
  );

  it(
    'when a synchronous update suspends outside a boundary, the resulting' +
      'prerender is concurrent',
    async () => {
      function App() {
        return (
          <>
            <Text text="A" />
            <Text text="B" />
            <AsyncText text="Async" />
            <Text text="C" />
            <Text text="D" />
          </>
        );
      }

      const root = ReactNoop.createRoot();
      // Mount the root synchronously
      ReactNoop.flushSync(() => root.render(<App />));

      // Synchronously render everything until we suspend in the shell
      assertLog(['A', 'B', 'Suspend! [Async]']);

      // The rest of the siblings begin to prerender concurrently. Notice
      // that we don't unwind here; we pick up where we left off above.
      await waitFor(['C']);
      await waitFor(['D']);

      assertLog([]);
      expect(root).toMatchRenderedOutput(null);

      resolveText('Async');
      await waitForMicrotasks();
      assertLog(['A', 'B', 'Async', 'C', 'D']);
      expect(root).toMatchRenderedOutput('ABAsyncCD');
    },
  );

  it('restart a suspended sync render if something suspends while prerendering the siblings', async () => {
    function App() {
      return (
        <>
          <Text text="A" />
          <Text text="B" />
          <AsyncText text="Async" />
          <Text text="C" />
          <Text text="D" />
        </>
      );
    }

    const root = ReactNoop.createRoot();
    // Mount the root synchronously
    ReactNoop.flushSync(() => root.render(<App />));

    // Synchronously render everything until we suspend in the shell
    assertLog(['A', 'B', 'Suspend! [Async]']);

    // The rest of the siblings begin to prerender concurrently
    await waitFor(['C']);

    // While we're prerendering, Async resolves. We should unwind and
    // start over, rather than continue prerendering D.
    resolveText('Async');
    await waitForMicrotasks();
    assertLog(['A', 'B', 'Async', 'C', 'D']);
    expect(root).toMatchRenderedOutput('ABAsyncCD');
  });

  it("don't keep prerendering boundaries that suspended in different commits", async () => {
    const setText = {};
    function AsyncState({name}) {
      const [text, set] = React.useState(name + '1');
      setText[name] = set;
      return <AsyncText text={text} />;
    }

    resolveText('A1');
    resolveText('B1');
    const root = ReactNoop.createRoot();
    await act(() =>
      root.render(
        <>
          <Suspense fallback="Loading A...">
            <AsyncState name="A" />
          </Suspense>
          <Suspense fallback="Loading B...">
            <AsyncState name="B" />
          </Suspense>
        </>,
      ),
    );
    assertLog(['A1', 'B1']);
    expect(root).toMatchRenderedOutput('A1B1');

    // B suspends before React starts to prerender A.
    ReactNoop.flushSync(() => setText.A('A2'));
    ReactNoop.flushSync(() => setText.B('B2'));
    assertLog(['Suspend! [A2]', 'Suspend! [B2]']);
    expect(root).toMatchRenderedOutput('Loading A...Loading B...');

    // The fallbacks have been visible for long enough, so that retries commit
    // right away.
    Scheduler.unstable_advanceTime(1000);

    await waitForAll([
      // The commit of B unblocked A.
      'Suspend! [A2]',
      // Both are prerendered, and then there's nothing to do until data arrives.
      'Suspend! [A2]',
      'Suspend! [B2]',
    ]);

    await act(() => {
      resolveText('A2');
      resolveText('B2');
    });
    assertLog(['A2', 'B2']);
    expect(root).toMatchRenderedOutput('A2B2');
  });

  it('shows urgent updates together that wait outside of a boundary', async () => {
    let setA;
    let setB;
    function App() {
      const [a, _setA] = React.useState('A1');
      const [b, _setB] = React.useState('B1');
      setA = _setA;
      setB = _setB;
      return (
        <>
          <AsyncText text={a} />
          <Text text="-" />
          <AsyncText text={b} />
          <Text text="!" />
        </>
      );
    }

    resolveText('A1');
    resolveText('B1');
    const root = ReactNoop.createRoot();
    await act(() => root.render(<App />));
    assertLog(['A1', '-', 'B1', '!']);

    ReactNoop.flushSync(() => setA('A2'));
    assertLog(['Suspend! [A2]']);
    // A default update arrives before React starts to prerender the sync one.
    setB('B2');
    await waitForMicrotasks();
    Scheduler.unstable_flushAllWithoutAsserting();
    await waitForMicrotasks();
    Scheduler.unstable_flushAllWithoutAsserting();
    Scheduler.unstable_clearLog();

    // They're in the same batch, so the first one waits for the other.
    await act(() => resolveText('A2'));
    assertLog(['A2', '-', 'Suspend! [B2]']);
    expect(root).toMatchRenderedOutput('A1-B1!');

    await act(() => resolveText('B2'));
    assertLog(['A2', '-', 'B2', '!']);
    expect(root).toMatchRenderedOutput('A2-B2!');
  });

  // What's in a boundary can load while something else in there waits. React holds back what
  // it shows for a moment after a fallback appeared, so these don't let time pass unless
  // they say so.
  describe('when content behind a fallback is kept', () => {
    let SuspenseList;
    let requests;
    beforeEach(() => {
      SuspenseList = React.SuspenseList;
      requests = new Map();
    });

    function request(text) {
      if (!requests.has(text)) {
        let resolve;
        const promise = new Promise(r => (resolve = r));
        requests.set(text, {promise, resolve});
      }
      return requests.get(text).promise;
    }

    async function finish() {
      for (let i = 0; i < 4; i++) {
        await waitForMicrotasks();
        Scheduler.unstable_flushAllWithoutAsserting();
        Scheduler.unstable_clearLog();
      }
    }

    async function letTimePass() {
      Scheduler.unstable_advanceTime(1000);
      jest.advanceTimersByTime(1000);
      await finish();
    }

    async function load(text) {
      requests.get(text).resolve();
      await finish();
    }

    const getRequests = () => Array.from(requests.keys()).sort();

    // Requests one after the other.
    function Data({texts}) {
      for (let i = 0; i < texts.length; i++) {
        React.use(request(texts[i]));
      }
      return texts;
    }

    it('requests what comes after a component in an inner boundary if the outer one waits for a promise that was thrown', async () => {
      const Throws = ({text}) => {
        throw request(text);
      };
      const App = ({text}) => (
        <Suspense fallback="Loading outer">
          <Suspense fallback="Loading inner">
            <Data texts="A" />
            <Data texts={text} />
          </Suspense>
          <Throws text="B" />
        </Suspense>
      );
      const root = ReactNoop.createRoot();
      root.render(<App text="C" />);
      await finish();
      await letTimePass();
      expect(getRequests()).toEqual(['A', 'B', 'C']);
      React.startTransition(() => root.render(<App text="D" />));
      await finish();
      await letTimePass();
      expect(getRequests()).toEqual(['A', 'B', 'C', 'D']);
    });

    it('requests other data if what a component in an inner boundary has read changes', async () => {
      const Context = React.createContext(null);
      let storeValue = 'store 1';
      const FromContext = () => React.use(request(React.use(Context)));
      const FromStore = () =>
        React.use(
          request(
            React.useSyncExternalStore(
              () => () => {},
              () => storeValue,
            ),
          ),
        );
      const content = (
        <Suspense fallback="Loading outer">
          <Suspense fallback="Loading A">
            <FromContext />
          </Suspense>
          <Suspense fallback="Loading B">
            <FromStore />
          </Suspense>
          <Data texts={['outer', 'outer 2']} />
        </Suspense>
      );
      const App = ({value}) => <Context value={value}>{content}</Context>;
      const root = ReactNoop.createRoot();
      root.render(<App value="context 1" />);
      await finish();
      await letTimePass();
      expect(getRequests()).toEqual(['context 1', 'outer', 'store 1']);

      ReactNoop.flushSync(() => root.render(<App value="context 2" />));
      await finish();
      expect(getRequests()).toContain('context 2');

      // Nothing listens to the store, because nothing in there is on the page.
      storeValue = 'store 2';
      await load('outer');
      expect(getRequests()).toEqual([
        'context 1',
        'context 2',
        'outer',
        'outer 2',
        'store 1',
        'store 2',
      ]);
    });

    it('comes to rest if a deferred value waits in an inner boundary, and the outer one for a promise that was thrown', async () => {
      const Deferred = () =>
        React.use(request(React.useDeferredValue('final', 'initial')));
      const Throws = () => {
        throw request('A');
      };
      const root = ReactNoop.createRoot();
      root.render(
        <Suspense fallback="Loading outer">
          <Suspense fallback="Loading inner">
            <Deferred />
            <Data texts={['B']} />
          </Suspense>
          <Throws />
        </Suspense>,
      );
      await finish();
      await letTimePass();
      let tasks = 0;
      while (Scheduler.unstable_hasPendingWork() && tasks < 100) {
        tasks++;
        Scheduler.unstable_flushAllWithoutAsserting();
        Scheduler.unstable_clearLog();
        await waitForMicrotasks();
      }
      expect(tasks).toBeLessThan(100);
      expect(getRequests()).toEqual(['A', 'B', 'initial']);
    });

    it('requests what comes after a deferred value that waits', async () => {
      const Deferred = () =>
        React.use(request(React.useDeferredValue('final', 'initial')));
      const root = ReactNoop.createRoot();
      root.render(
        <Suspense fallback="Loading">
          <Deferred />
          <Data texts={['next']} />
        </Suspense>,
      );
      // The render for the final value comes before the retry, and suspends as well.
      await finish();
      expect(getRequests()).toEqual(['final', 'initial', 'next']);
    });

    ['mounts', 'updates', 'gets a new deferred value'].forEach(how => {
      it(`requests what a store says after the fallback appears if the content ${how}`, async () => {
        let storeValue = 'old';
        let changeStore = null;
        const Waits = ({number}) => {
          const value = React.useSyncExternalStore(
            () => () => {},
            () => storeValue,
          );
          return React.use(request(`${value} ${number}`));
        };
        const Page = ({number}) => {
          React.useLayoutEffect(() => {
            if (number === 1) {
              // The fallback is on the page, and nothing in the boundary has subscribed.
              changeStore();
            }
          }, [number]);
          return (
            <Suspense fallback="Loading">
              {number === 0 && how !== 'gets a new deferred value' ? (
                'Nothing'
              ) : (
                <Waits number={number} />
              )}
            </Suspense>
          );
        };
        let setNumber;
        const App = () => {
          const [number, _setNumber] = React.useState(how === 'mounts' ? 1 : 0);
          setNumber = _setNumber;
          const deferred = React.useDeferredValue(number);
          return (
            <Page
              number={how === 'gets a new deferred value' ? deferred : number}
            />
          );
        };
        changeStore = () => {
          storeValue = 'new';
        };
        const root = ReactNoop.createRoot();
        ReactNoop.flushSync(() => root.render(<App />));
        await finish();
        await letTimePass();
        if (how !== 'mounts') {
          ReactNoop.flushSync(() => setNumber(1));
          await finish();
          await letTimePass();
        }
        expect(getRequests()).toContain('new 1');
      });
    });

    it('requests what a transition adds to a boundary that waits', async () => {
      const App = ({isNew}) => (
        <Suspense fallback="Loading">
          <Data texts={['A']} />
          {isNew ? <Data texts={['B']} /> : null}
        </Suspense>
      );
      const root = ReactNoop.createRoot();
      root.render(<App isNew={false} />);
      // The retry is next, but doesn't render yet.
      await waitForMicrotasks();
      Scheduler.unstable_flushUntilNextPaint();
      React.startTransition(() => root.render(<App isNew={true} />));
      await finish();
      expect(getRequests()).toEqual(['A', 'B']);
    });

    it('listens to an inner boundary after a transition', async () => {
      function App({isNew}) {
        return (
          <Suspense fallback="Loading outer">
            <Suspense fallback="Loading inner">
              <Data texts="A" />
              {isNew ? (
                <Suspense fallback="Loading new">
                  <Data texts="N" />
                </Suspense>
              ) : null}
            </Suspense>
            <Data texts="B" />
          </Suspense>
        );
      }
      const root = ReactNoop.createRoot();
      root.render(<App isNew={false} />);
      await finish();
      startTransition(() => root.render(<App isNew={true} />));
      await finish();
      await load('B');
      expect(root).toMatchRenderedOutput('Loading outer');
      await load('A');
      expect(getRequests()).toEqual(['A', 'B', 'N']);
      await load('N');
      // It never showed the fallback of the inner boundary.
      expect(root).toMatchRenderedOutput('Loading outer');
      await letTimePass();
      expect(root).toMatchRenderedOutput('ANB');
    });

    it('requests what an inner boundary needs next', async () => {
      const root = ReactNoop.createRoot();
      root.render(
        <Suspense fallback="Loading outer">
          <Suspense fallback="Loading middle">
            <Suspense fallback="Loading inner">
              <Data texts="AB" />
            </Suspense>
            <Data texts="C" />
          </Suspense>
          <Data texts="D" />
        </Suspense>,
      );
      await finish();
      await letTimePass();
      await load('A');
      await load('D');
      expect(getRequests()).toEqual(['A', 'B', 'C', 'D']);
    });

    // @gate enableSuspenseList
    it('requests the next row of a list', async () => {
      const root = ReactNoop.createRoot();
      root.render(
        <Suspense fallback="Loading">
          <SuspenseList revealOrder="forwards">
            <Data key="A" texts="A" />
            <Data key="B" texts="B" />
          </SuspenseList>
          <Data texts="C" />
        </Suspense>,
      );
      await finish();
      await load('A');
      expect(getRequests()).toEqual(['A', 'B', 'C']);
      await load('C');
      await letTimePass();
      expect(root).toMatchRenderedOutput('AC');
      await load('B');
      await letTimePass();
      expect(root).toMatchRenderedOutput('ABC');
    });

    // @gate enableSuspenseList
    it('prerenders what a boundary in a list left out', async () => {
      const root = ReactNoop.createRoot();
      root.render(
        <Suspense fallback="Loading outer">
          <Suspense fallback="Loading">
            <SuspenseList revealOrder="forwards">
              <Suspense key="row" fallback="Loading row">
                <Data texts="A" />
                <Data texts="B" />
              </Suspense>
              <Data key="C" texts="C" />
            </SuspenseList>
          </Suspense>
          <Data texts="D" />
        </Suspense>,
      );
      await finish();
      expect(getRequests()).toEqual(['A', 'B', 'D']);
    });
  });
});

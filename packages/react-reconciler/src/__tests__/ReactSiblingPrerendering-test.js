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

  function createRequests() {
    const requests = new Map();
    function request(name) {
      if (!requests.has(name)) {
        let resolve;
        const promise = new Promise(r => (resolve = r));
        requests.set(name, {promise, resolve});
      }
      return requests.get(name).promise;
    }
    return {request, requests};
  }

  // Let the promise, its ping and the retry run without advancing the
  // clock to the deadline at which the fallback becomes visible.
  async function flushRetries() {
    for (let i = 0; i < 4; i++) {
      await waitForMicrotasks();
      Scheduler.unstable_flushAllWithoutAsserting();
    }
  }

  it('yields when a transition revisits a fallback before its first retry', async () => {
    const root = ReactNoop.createRoot();
    const {request, requests} = createRequests();
    let setCount;
    function Counter() {
      const [count, set] = React.useState(0);
      setCount = set;
      return count;
    }
    function Read({name}) {
      return React.use(request(name));
    }
    function Sibling() {
      Scheduler.log('Sibling');
      return React.use(request('C'));
    }
    function App({next}) {
      return (
        <>
          {next && <Read name="A" />}
          <Suspense fallback="Loading">
            {next && <Read name="B" />}
            <Sibling />
          </Suspense>
          <Counter />
        </>
      );
    }

    ReactNoop.flushSync(() => root.render(<App next={false} />));
    startTransition(() => root.render(<App next={true} />));
    await flushRetries();
    assertLog(['Sibling', 'Sibling']);
    expect(root).toMatchRenderedOutput('Loading0');

    // The counter update restarts the transition while A is still pending.
    // Yield at B so the sibling is only prerendered once during the retry.
    ReactNoop.flushSync(() => setCount(1));
    await flushRetries();
    assertLog(['Sibling']);
    expect(root).toMatchRenderedOutput('Loading1');

    await act(() => {
      requests.forEach(({resolve}, name) => resolve(name));
    });
    assertLog(['Sibling']);
    expect(root).toMatchRenderedOutput('ABC1');
  });

  it('shares a pending promise across prerendered siblings', async () => {
    const root = ReactNoop.createRoot();
    let listeners = 0;
    class SharedPromise extends Promise {
      // Count the promises created by the native then method.
      static get [Symbol.species]() {
        listeners++;
        return Promise;
      }
    }
    let resolve;
    const shared = new SharedPromise(r => (resolve = r));
    let reads = 0;
    function Read() {
      reads++;
      return React.use(shared);
    }

    root.render(
      <Suspense fallback="Loading">
        {Array.from({length: 64}, (_, i) => (
          <Read key={i} />
        ))}
      </Suspense>,
    );
    await flushRetries();
    expect(root).toMatchRenderedOutput('Loading');
    expect(reads).toBeGreaterThanOrEqual(64);
    expect(listeners).toBeLessThan(10);

    resolve('A');
    await flushRetries();
    Scheduler.unstable_advanceTime(1000);
    jest.advanceTimersByTime(1000);
    await flushRetries();
    expect(root).toMatchRenderedOutput('A'.repeat(64));
  });

  it('still initializes a lazy thenable that already has a ping listener', async () => {
    const root = ReactNoop.createRoot();
    let ready = false;
    const lazy = {
      status: 'pending',
      then(resolve) {
        if (ready) {
          this.status = 'fulfilled';
          this.value = 'A';
          resolve('A');
        }
      },
    };
    function Read() {
      return React.use(lazy);
    }
    const show = () =>
      root.render(
        <Suspense fallback="-">
          <Read />
        </Suspense>,
      );
    await act(show);
    expect(root).toMatchRenderedOutput('-');
    ready = true;
    ReactNoop.flushSync(show);
    expect(root).toMatchRenderedOutput('A');
  });

  it.each(['direct', 'array', 'fragment', 'host', 'component', 'provider'])(
    'retries only the siblings whose data arrived during a throttled reveal (%s)',
    async group => {
      const root = ReactNoop.createRoot();
      const {request, requests} = createRequests();
      let reads = [];
      let headers = 0;
      function Header() {
        React.useState(() => ++headers);
        return '*';
      }
      function Data({name}) {
        reads.push(name);
        return React.use(request(name));
      }
      async function load(name) {
        requests.get(name).resolve(name);
        await flushRetries();
      }
      async function reveal() {
        Scheduler.unstable_advanceTime(1000);
        jest.advanceTimersByTime(1000);
        await flushRetries();
      }

      const names = 'ABCD';
      const items = Array.from(names, name => (
        <Suspense key={name} fallback="-">
          <Header />
          <Data name={name} />
        </Suspense>
      ));
      const Context = React.createContext(0);
      function Group({children}) {
        return children;
      }
      const outer = <Data key="Outer" name="Outer" />;
      let children = items;
      if (group === 'fragment')
        children = <React.Fragment key="group">{items}</React.Fragment>;
      if (group === 'host') children = <span>{items}</span>;
      if (group === 'component') children = <Group>{items}</Group>;
      if (group === 'provider')
        children = <Context.Provider value={1}>{items}</Context.Provider>;
      root.render(
        group === 'direct' ? (
          <Suspense fallback="Loading">{[...items, outer]}</Suspense>
        ) : (
          <Suspense fallback="Loading">
            {children}
            {outer}
          </Suspense>
        ),
      );
      await flushRetries();
      expect(Array.from(requests.keys())).toEqual([
        'A',
        'B',
        'C',
        'D',
        'Outer',
      ]);
      await load('Outer');
      reads = [];
      await load('D');
      await load('B');
      expect(reads).toEqual(['D', 'B']);
      expect(root).toMatchRenderedOutput('Loading');

      // Commit the pending fallbacks. They still have their own retry listeners.
      await reveal();
      expect(root).toMatchRenderedOutput(
        group === 'host' ? (
          <>
            <span>-*B-*D</span>Outer
          </>
        ) : (
          '-*B-*DOuter'
        ),
      );
      await load('A');
      await load('C');
      await reveal();
      expect(root).toMatchRenderedOutput(
        group === 'host' ? (
          <>
            <span>*A*B*C*D</span>Outer
          </>
        ) : (
          '*A*B*C*DOuter'
        ),
      );
      expect(headers).toBe(names.length);
    },
  );

  // @gate enableSuspenseList
  it('prerenders the rest of a kept row without repeating its completed siblings', async () => {
    const root = ReactNoop.createRoot();
    const {request, requests} = createRequests();
    let reads = 0;
    let headers = 0;
    function Header() {
      headers++;
      return 'Header';
    }
    function Data({name}) {
      if (++reads > 100) {
        throw new Error('Expected the prerender to settle.');
      }
      return React.use(request(name));
    }

    const names = 'ABCDEFGHIJKLMNOP';
    root.render(
      <Suspense fallback="Loading">
        <React.SuspenseList revealOrder="forwards">
          <Header />
          <Suspense fallback="Row">
            {Array.from(names, name => (
              <Data key={name} name={name} />
            ))}
          </Suspense>
          <Data name="Tail" />
        </React.SuspenseList>
        <Data name="Outer" />
      </Suspense>,
    );
    await flushRetries();
    expect(root).toMatchRenderedOutput('Loading');
    expect(Array.from(requests.keys()).sort()).toEqual(
      Array.from(names).concat('Outer').sort(),
    );
    expect(headers).toBe(1);
    const attempts = reads;
    await flushRetries();
    expect(reads).toBe(attempts);

    for (let i = 0; i < names.length; i++) {
      requests.get(names[i]).resolve(names[i]);
    }
    await flushRetries();
    expect(root).toMatchRenderedOutput('Loading');
    requests.get('Tail').resolve('Tail');
    requests.get('Outer').resolve('Outer');
    await flushRetries();
    Scheduler.unstable_advanceTime(1000);
    jest.advanceTimersByTime(1000);
    await flushRetries();
    expect(root).toMatchRenderedOutput('Header' + names + 'TailOuter');
  });

  // @gate enableSuspenseList
  it('requests data when a kept list has loaded its code', async () => {
    const root = ReactNoop.createRoot();
    const {request, requests} = createRequests();
    let created = 0;
    let attempts = 0;
    function Header() {
      React.useState(() => ++created);
      return 'Header';
    }
    function Data({name}) {
      if (++attempts > 100) {
        throw new Error('Expected the retry to settle.');
      }
      return React.use(request(name));
    }
    const Lazy = React.lazy(() =>
      request('Code').then(() => ({default: Data})),
    );
    const page = () => (
      <Suspense fallback="Loading">
        <Suspense fallback="Pending">
          <Header />
          <React.SuspenseList revealOrder="backwards">
            <Lazy name="Inner" />
            <Data name="Next" />
          </React.SuspenseList>
          <Data name="Blocked" />
          <Data name="More" />
        </Suspense>
        <Data name="Outer" />
      </Suspense>
    );
    root.render(page());
    await flushRetries();
    Scheduler.unstable_advanceTime(1000);
    jest.advanceTimersByTime(1000);
    await flushRetries();
    ReactNoop.flushSync(() => root.render(page()));
    await flushRetries();
    const beforeRetry = created;
    requests.get('Code').resolve();
    await flushRetries();
    requests.get('Outer').resolve('Outer');
    await flushRetries();
    expect(root).toMatchRenderedOutput('PendingOuter');
    expect(requests.has('Inner')).toBe(true);
    requests.get('Inner').resolve('Inner');
    requests.get('Blocked').resolve('Blocked');
    requests.get('More').resolve('More');
    await flushRetries();
    requests.get('Next').resolve('Next');
    await flushRetries();
    Scheduler.unstable_advanceTime(1000);
    jest.advanceTimersByTime(1000);
    await flushRetries();
    expect(root).toMatchRenderedOutput('HeaderNextInnerBlockedMoreOuter');
    expect(created).toBe(beforeRetry);
  });

  // @gate enableSuspenseList
  it.each(['direct', 'nested', 'section', 'together'])(
    'requests the rest of a kept row when its first dependency resolves (%s)',
    async mode => {
      const root = ReactNoop.createRoot();
      const {request, requests} = createRequests();
      function Author() {
        const id = React.use(request('Author ID'));
        return React.use(request(id));
      }
      function Data({name}) {
        return React.use(request(name));
      }

      let author = <Author />;
      if (mode !== 'direct') {
        author = <Suspense fallback="Unknown">{author}</Suspense>;
      }
      if (mode === 'section') {
        author = (
          <Suspense fallback="Header">
            {author}
            <Data name="Info" />
          </Suspense>
        );
      } else if (mode === 'together') {
        author = (
          <React.SuspenseList revealOrder="together">
            <Suspense fallback="Header">
              <Data name="Info" />
            </Suspense>
            {author}
          </React.SuspenseList>
        );
      }
      await act(() => {
        root.render(
          <Suspense fallback="Loading">
            <React.SuspenseList revealOrder="forwards">
              <>
                {author}
                <Data name="Date" />
              </>
              Body
            </React.SuspenseList>
            <Data name="Comments" />
            <Data name="Footer" />
          </Suspense>,
        );
      });
      expect(root).toMatchRenderedOutput('Loading');
      expect(requests.has('Date')).toBe(true);
      await act(() => requests.get('Author ID').resolve('Author'));
      // Comments retries the outer boundary while Footer still blocks it.
      await act(() => requests.get('Comments').resolve('Comments'));
      expect(root).toMatchRenderedOutput('Loading');
      expect(requests.has('Author')).toBe(true);
      await act(() => {
        requests.get('Author').resolve('Author');
        if (requests.has('Info')) {
          requests.get('Info').resolve('');
        }
        requests.get('Date').resolve('Date');
        requests.get('Footer').resolve('Footer');
      });
      expect(root).toMatchRenderedOutput('AuthorDateBodyCommentsFooter');
    },
  );

  it.each([
    'wrapper',
    'blocked parent',
    'blocked parent and sibling',
    'completed wrapper',
    'incomplete wrapper',
  ])(
    'starts the next request before a kept fallback commits (%s)',
    async mode => {
      const root = ReactNoop.createRoot();
      const {request, requests} = createRequests();
      const blocked = mode !== 'wrapper';
      const sibling = mode === 'blocked parent and sibling';
      let headers = 0;
      function Header() {
        React.useState(() => ++headers);
        return 'Title';
      }
      function Author({id}) {
        const name = React.use(request(id));
        return React.use(request(name));
      }
      function Read({name}) {
        return React.use(request(name));
      }
      function App({id}) {
        let content = (
          <Suspense fallback="Unknown">
            <Header />
            <Author id={id} />
          </Suspense>
        );
        if (mode === 'completed wrapper') {
          content = <Suspense fallback="-">{content}</Suspense>;
        }
        const section = (
          <>
            {content}
            {blocked && <Read name="Section" />}
          </>
        );
        return (
          <Suspense fallback="Loading">
            <Suspense fallback="Wrapped">
              {mode === 'incomplete wrapper' ? (
                <React.Fragment key="row">{section}</React.Fragment>
              ) : (
                section
              )}
            </Suspense>
            {sibling && (
              <Suspense fallback="-">
                <Read name="Aside" />
              </Suspense>
            )}
            <Read name="Body" />
          </Suspense>
        );
      }
      root.render(<App id="Old" />);
      await flushRetries();
      startTransition(() => root.render(<App id="New" />));
      await flushRetries();
      expect(requests.has('New')).toBe(true);
      requests.get('Body').resolve('Body');
      await flushRetries();
      expect(root).toMatchRenderedOutput('Loading');
      // This promise was read by the transition. It must also wake up
      // the retry that's waiting to reveal the inner fallback.
      requests.get('New').resolve('Author');
      await flushRetries();
      expect(requests.has('Author')).toBe(true);
      requests.get('Author').resolve('Name');
      if (blocked) {
        requests.get('Section').resolve('!');
      }
      if (sibling) {
        requests.get('Aside').resolve('Aside');
      }
      await flushRetries();
      Scheduler.unstable_advanceTime(1000);
      jest.advanceTimersByTime(1000);
      await flushRetries();
      expect(root).toMatchRenderedOutput(
        'TitleName' + (blocked ? '!' : '') + (sibling ? 'Aside' : '') + 'Body',
      );
      expect(headers).toBe(1);
    },
  );

  it('starts loading data behind nested fallbacks when the code arrives', async () => {
    const root = ReactNoop.createRoot();
    let load;
    const Lazy = React.lazy(
      () =>
        new Promise(resolve => (load = () => resolve({default: AsyncText}))),
    );
    let showHeader;
    const header = new Promise(resolve => (showHeader = resolve));
    let showPage;
    const page = new Promise(resolve => (showPage = resolve));
    let unblock;
    const pending = new Promise(resolve => (unblock = resolve));
    function Read({promise}) {
      return React.use(promise);
    }

    await act(() => {
      root.render(
        <Suspense fallback="Loading">
          <Suspense fallback="Section">
            <Suspense fallback="Row">
              <Suspense fallback="Item">
                <Lazy text="Details" />
              </Suspense>
              <Read promise={pending} />
            </Suspense>
            <Read promise={pending} />
          </Suspense>
          <Read promise={header} />
          <Read promise={page} />
        </Suspense>,
      );
    });
    // An earlier retry finds that the code is still loading.
    await act(() => showHeader('Header'));
    expect(root).toMatchRenderedOutput('Loading');
    await act(() => load());
    // The page can reveal the section fallback, but its rows still wait.
    await act(() => showPage('Page'));
    assertLog(['Suspend! [Details]']);
    expect(root).toMatchRenderedOutput('SectionHeaderPage');
    await act(() => {
      resolveText('Details');
      unblock('Ready');
    });
    assertLog(['Details']);
    expect(root).toMatchRenderedOutput('DetailsReadyReadyHeaderPage');
  });

  it('shows a fallback if a resumed sibling suspends again', async () => {
    const root = ReactNoop.createRoot();
    let loadBody;
    let loadAuthor;
    let loadName;
    const body = new Promise(r => (loadBody = r));
    const author = new Promise(r => (loadAuthor = r));
    const name = new Promise(r => (loadName = r));
    const pending = new Promise(() => {});
    function Author() {
      React.use(author);
      return React.use(name);
    }
    function Data({promise}) {
      return React.use(promise);
    }
    root.render(
      <Suspense fallback="Loading">
        <Suspense fallback="-">
          <Data promise={pending} />
        </Suspense>
        <Suspense fallback="Unknown">
          <Author />
        </Suspense>
        <Data promise={body} />
      </Suspense>,
    );
    await flushRetries();
    loadBody('Body');
    await flushRetries();
    loadAuthor();
    await flushRetries();
    expect(root).toMatchRenderedOutput('Loading');
    Scheduler.unstable_advanceTime(1000);
    jest.advanceTimersByTime(1000);
    await flushRetries();
    expect(root).toMatchRenderedOutput('-UnknownBody');
    loadName('Name');
    await flushRetries();
    Scheduler.unstable_advanceTime(1000);
    jest.advanceTimersByTime(1000);
    await flushRetries();
    expect(root).toMatchRenderedOutput('-NameBody');
  });

  // @gate enableSuspenseList
  it('keeps a list together when a retry reuses a pending fallback', async () => {
    const root = ReactNoop.createRoot();
    const {request, requests} = createRequests();
    function Read({name}) {
      return React.use(request(name));
    }
    function App({suffix}) {
      return (
        <Suspense fallback="Loading">
          <React.SuspenseList revealOrder="together">
            <Suspense fallback="-">
              <Read name={'A' + suffix} />
            </Suspense>
            <Suspense fallback="-">
              <Read name={'B' + suffix} />
            </Suspense>
            <Read name="Body" />
          </React.SuspenseList>
        </Suspense>
      );
    }
    root.render(<App suffix="old" />);
    await flushRetries();
    startTransition(() => root.render(<App suffix="" />));
    await flushRetries();
    requests.get('Body').resolve('Body');
    await flushRetries();
    requests.get('B').resolve('B');
    await flushRetries();
    Scheduler.unstable_advanceTime(1000);
    jest.advanceTimersByTime(1000);
    await flushRetries();
    expect(root).toMatchRenderedOutput('--Body');

    requests.get('A').resolve('A');
    await flushRetries();
    Scheduler.unstable_advanceTime(1000);
    jest.advanceTimersByTime(1000);
    await flushRetries();
    expect(root).toMatchRenderedOutput('ABBody');
  });

  it.each(['value', 'nested', 'error', 'nested error'])(
    'rechecks data that arrived while a retry yielded (%s)',
    async mode => {
      const nested = mode.startsWith('nested');
      const failed = mode.endsWith('error');
      const root = ReactNoop.createRoot();
      const {request, requests} = createRequests();
      function Read({name}) {
        const result = React.use(request(name));
        Scheduler.log(result);
        return result;
      }
      function Detail({id}) {
        const value = React.use(request(id));
        return nested ? React.use(request(value)) : value;
      }
      class ErrorBoundary extends React.Component {
        state = {failed: false};
        static getDerivedStateFromError() {
          return {failed: true};
        }
        render() {
          return this.state.failed ? 'Error' : this.props.children;
        }
      }
      function App({suffix}) {
        const detail = (
          <Suspense fallback="c">
            <Detail id={'C' + suffix} />
          </Suspense>
        );
        return (
          <Suspense fallback="Loading">
            <Suspense fallback="a">
              <Read name={'A' + suffix} />
            </Suspense>
            <div>
              <Suspense fallback="b">
                <Read name={'B' + suffix} />
              </Suspense>
            </div>
            <ErrorBoundary>
              {nested ? (
                <Suspense fallback="s">
                  {detail}
                  <Read name="Section" />
                </Suspense>
              ) : (
                detail
              )}
            </ErrorBoundary>
            <Read name="Body" />
          </Suspense>
        );
      }
      root.render(<App suffix="old" />);
      await flushRetries();
      startTransition(() => root.render(<App suffix="" />));
      await flushRetries();
      requests.get('Body').resolve('Body');
      await flushRetries();
      Scheduler.unstable_clearLog();

      requests.get('B').resolve('B');
      await waitForMicrotasks();
      Scheduler.unstable_flushNumberOfYields(1);
      assertLog(['B']);
      const result = nested ? 'Name' : 'C';
      requests
        .get('C')
        .resolve(failed ? Promise.reject(new Error('C')) : result);
      await flushRetries();
      if (nested && !failed) {
        expect(requests.has('Name')).toBe(true);
      }

      Scheduler.unstable_advanceTime(1000);
      jest.advanceTimersByTime(1000);
      await flushRetries();
      Scheduler.unstable_clearLog();
      expect(root).toMatchRenderedOutput(
        <>
          a<div>B</div>
          {failed ? 'Error' : nested ? 's' : 'C'}Body
        </>,
      );
    },
  );

  // @gate enableSuspenseList
  it('prerenders a new sibling after an unrelated list retries', async () => {
    const root = ReactNoop.createRoot();
    const {request, requests} = createRequests();
    function Data({name}) {
      return React.use(request(name));
    }
    function App({show, insert}) {
      return (
        <>
          <React.SuspenseList revealOrder="forwards">
            {[
              <Suspense key="row" fallback="Loading">
                {show ? <Data name="Row" /> : 'Row'}
              </Suspense>,
            ]}
          </React.SuspenseList>
          <Suspense fallback="-">
            <Data name="First" />
            {insert ? <Data name="Second" /> : null}
          </Suspense>
        </>
      );
    }

    root.render(<App />);
    await flushRetries();
    root.render(<App show={true} />);
    await flushRetries();
    Scheduler.unstable_advanceTime(1000);
    jest.advanceTimersByTime(1000);
    await flushRetries();

    root.render(<App show={true} insert={true} />);
    await flushRetries();
    expect(requests.has('Second')).toBe(true);
    requests.forEach(({resolve}, name) => resolve(name));
    await flushRetries();
    Scheduler.unstable_advanceTime(1000);
    jest.advanceTimersByTime(1000);
    await flushRetries();
    expect(root).toMatchRenderedOutput('RowFirstSecond');
  });

  // @gate enableSuspenseList
  it('retries a kept list when the first part of a new row loads', async () => {
    const root = ReactNoop.createRoot();
    const {request, requests} = createRequests();
    function Data({name}) {
      return React.use(request(name));
    }
    function Row() {
      React.use(request('Author'));
      return React.use(request('Name'));
    }
    function App({show, loading, insert}) {
      return (
        <Suspense fallback="Outer">
          <Suspense fallback="Inner">
            <React.SuspenseList revealOrder="forwards">
              {insert ? [<Row key="row" />] : []}
            </React.SuspenseList>
            {show ? <Data name="Item" /> : null}
          </Suspense>
          <Data name={loading ? 'Body' : 'Old'} />
        </Suspense>
      );
    }

    root.render(<App />);
    await flushRetries();
    requests.get('Old').resolve('Old');
    await flushRetries();
    ReactNoop.flushSync(() => root.render(<App show={true} />));
    await flushRetries();
    ReactNoop.flushSync(() => root.render(<App show={true} loading={true} />));
    await flushRetries();
    startTransition(() =>
      root.render(<App show={true} loading={true} insert={true} />),
    );
    await flushRetries();

    requests.get('Author').resolve('Author');
    await flushRetries();
    expect(requests.has('Name')).toBe(true);
    requests.forEach(({resolve}, name) => resolve(name));
    await flushRetries();
    Scheduler.unstable_advanceTime(1000);
    jest.advanceTimersByTime(1000);
    await flushRetries();
    expect(root).toMatchRenderedOutput('NameItemBody');
  });

  it.each(['same', 'boundary', 'parent'])(
    'starts a dependent request during a blocked transition (%s)',
    async replace => {
      const root = ReactNoop.createRoot();
      const {request, requests} = createRequests();
      function Data({name}) {
        return React.use(request(name));
      }
      function Author({name}) {
        const id = React.use(request(name));
        return React.use(request(id));
      }
      function page(loading) {
        return (
          <Suspense fallback="Loading">
            <Data name="Title" />
            {loading && <Data name="Cover" />}
            <React.Fragment
              key={replace === 'parent' && loading ? 'new' : 'old'}>
              <Suspense
                key={replace === 'boundary' && loading ? 'new' : 'old'}
                fallback="Row">
                <Data name="Date" />
                <Author name="ID" />
                <Author name="OtherID" />
              </Suspense>
            </React.Fragment>
          </Suspense>
        );
      }

      root.render(page(false));
      await flushRetries();
      Scheduler.unstable_advanceTime(1000);
      jest.advanceTimersByTime(1000);
      await flushRetries();
      requests.get('Title').resolve('Title');
      await flushRetries();
      expect(root).toMatchRenderedOutput('TitleRow');
      startTransition(() => root.render(page(true)));
      await flushRetries();
      requests.get('ID').resolve('Name');
      await flushRetries();
      expect(requests.has('Name')).toBe(true);
      requests.get('OtherID').resolve('OtherName');
      await flushRetries();
      expect(requests.has('OtherName')).toBe(true);
      expect(root).toMatchRenderedOutput('TitleRow');

      await act(() => {
        requests.get('Name').resolve('Name');
        requests.get('OtherName').resolve('OtherName');
        requests.get('Date').resolve('Date');
        requests.get('Cover').resolve('Cover');
      });
      expect(root).toMatchRenderedOutput('TitleCoverDateNameOtherName');
    },
  );

  it('prerenders updated siblings when a retry interrupts the hidden tree', async () => {
    const root = ReactNoop.createRoot();
    const {request, requests} = createRequests();
    function Data({name}) {
      return React.use(request(name));
    }
    function page(name, body) {
      return (
        <Suspense fallback="Loading">
          <Suspense fallback="Row">
            <Data name="Blocked" />
            <Data name={name} />
            <Data name="Signal" />
          </Suspense>
          <Data name={body} />
        </Suspense>
      );
    }

    root.render(page('Old', 'First'));
    await flushRetries();
    Scheduler.unstable_advanceTime(1000);
    jest.advanceTimersByTime(1000);
    await flushRetries();
    requests.get('First').resolve('First');
    await flushRetries();
    // This ping retries the row while its first reader still blocks it.
    requests.get('Signal').resolve('Signal');
    await flushRetries();
    root.render(page('New', 'Second'));
    await flushRetries();
    expect(requests.has('New')).toBe(true);

    await act(() => {
      requests.get('Blocked').resolve('Blocked');
      requests.get('New').resolve('New');
      requests.get('Second').resolve('Second');
    });
    expect(root).toMatchRenderedOutput('BlockedNewSignalSecond');
  });

  // @gate enableSuspenseList
  it('retries a dropped nested list before the outer list commits', async () => {
    const root = ReactNoop.createRoot();
    const {request, requests} = createRequests();
    const reads = [];
    function Author({name}) {
      reads.push(name);
      const id = React.use(request(name));
      const bio = React.use(request(id));
      Scheduler.log(name);
      return React.use(request(bio));
    }
    function Data({name}) {
      return React.use(request(name));
    }

    const row = (name, tail) => (
      <React.SuspenseList revealOrder="forwards">
        <React.SuspenseList revealOrder="forwards" tail="visible">
          <Suspense fallback="Author">
            <Author name={name} />
          </Suspense>
          <Data name="Body" />
        </React.SuspenseList>
        {tail}
      </React.SuspenseList>
    );
    const page = tail => (
      <Suspense fallback="Loading">
        {row('A', tail)}
        {row('B', tail)}
        <Data name="Footer" />
      </Suspense>
    );
    root.render(page('Before'));
    await flushRetries();
    startTransition(() => root.render(page('After')));
    await flushRetries();
    requests.get('Footer').resolve('Footer');
    await flushRetries();
    // The inner list was dropped when Body suspended into the outer list.
    reads.length = 0;
    requests.get('A').resolve('Alice');
    await flushRetries();
    expect(requests.has('Alice')).toBe(true);
    requests.get('B').resolve('Bob');
    await flushRetries();
    expect(requests.has('Bob')).toBe(true);
    expect(reads).toEqual(['A', 'B']);

    // The second list settles after the retry has checked its promises,
    // but before it visits the list.
    requests.get('Alice').resolve('Alice Bio');
    await waitForMicrotasks();
    Scheduler.unstable_flushNumberOfYields(1);
    assertLog(['A']);
    requests.get('Bob').resolve('Bob Bio');
    await flushRetries();
    assertLog(['B']);
    expect(requests.has('Bob Bio')).toBe(true);
    await act(() => {
      requests.get('Alice Bio').resolve('Alice');
      requests.get('Bob Bio').resolve('Bob');
      requests.get('Body').resolve('Body');
    });
    Scheduler.unstable_clearLog();
    expect(root).toMatchRenderedOutput('AliceBodyAfterBobBodyAfterFooter');
  });

  // @gate enableSuspenseList
  it.each(['together', 'forwards'])(
    'keeps a dropped row error hidden while its %s list is blocked',
    async order => {
      const root = ReactNoop.createRoot();
      const {request, requests} = createRequests();
      class ErrorBoundary extends React.Component {
        state = {failed: false};
        static getDerivedStateFromError() {
          return {failed: true};
        }
        render() {
          return this.state.failed ? 'Error' : this.props.children;
        }
      }
      function Read({name}) {
        return React.use(request(name));
      }
      const page = tail => (
        <ErrorBoundary>
          <Suspense fallback="Loading">
            <React.SuspenseList revealOrder={order}>
              <React.SuspenseList revealOrder="forwards" tail="visible">
                <Suspense fallback="-">
                  <Read name="Author" />
                  <Read name="Photo" />
                </Suspense>
                <Read name="Body" />
              </React.SuspenseList>
              {tail}
            </React.SuspenseList>
            <Read name="Footer" />
          </Suspense>
        </ErrorBoundary>
      );
      root.render(page('Before'));
      await flushRetries();
      startTransition(() => root.render(page('After')));
      await flushRetries();
      requests.get('Footer').resolve('Footer');
      await flushRetries();
      requests.get('Photo').resolve(Promise.reject(new Error('Photo')));
      await flushRetries();
      Scheduler.unstable_advanceTime(1000);
      jest.advanceTimersByTime(1000);
      await flushRetries();
      const visible = order === 'together' ? 'Loading' : 'Footer';
      expect(root).toMatchRenderedOutput(visible);

      requests.get('Author').resolve('Author');
      await flushRetries();
      expect(root).toMatchRenderedOutput(visible);
      await act(() => requests.get('Body').resolve('Body'));
      expect(root).toMatchRenderedOutput('Error');
    },
  );

  // @gate enableSuspenseList
  it.each([
    ['forwards', false],
    ['together', false],
    ['forwards', true],
    ['together', true],
  ])(
    'requests data from a dropped %s list beside a visible row (wrapped: %s)',
    async (order, wrapped) => {
      const root = ReactNoop.createRoot();
      const {request, requests} = createRequests();
      function Author() {
        const id = React.use(request('ID'));
        return React.use(request(id));
      }
      function Data({name}) {
        return React.use(request(name));
      }
      const page = title => {
        const list = (
          <React.SuspenseList revealOrder="backwards">
            {title}
            <React.SuspenseList
              revealOrder={order}
              tail={order === 'forwards' ? 'visible' : undefined}>
              <Suspense fallback="-">
                <Author />
              </Suspense>
              <Data name="Body" />
            </React.SuspenseList>
          </React.SuspenseList>
        );
        return (
          <Suspense fallback="Loading">
            {wrapped ? <div>{list}</div> : list}
            <Data name="Footer" />
          </Suspense>
        );
      };
      root.render(page('Before'));
      await flushRetries();
      startTransition(() => root.render(page('After')));
      await flushRetries();
      requests.get('Footer').resolve('Footer');
      await flushRetries();
      requests.get('ID').resolve('Author');
      await flushRetries();
      expect(requests.has('Author')).toBe(true);
      await act(() => {
        requests.get('Author').resolve('Author');
        requests.get('Body').resolve('Body');
      });
      expect(root).toMatchRenderedOutput(
        wrapped ? (
          <>
            <div>AuthorBodyAfter</div>Footer
          </>
        ) : (
          'AuthorBodyAfterFooter'
        ),
      );
    },
  );

  it.each([false, true])(
    'retries a nested fallback before its outer sibling (wrapped: %s)',
    async wrapped => {
      const root = ReactNoop.createRoot();
      const {request, requests} = createRequests();
      let setValue;
      let calls = 0;
      function Author() {
        calls++;
        const id = React.use(request('ID'));
        return React.use(request(id));
      }
      function Body() {
        return React.use(request('Body'));
      }
      const content = (
        <Suspense fallback="Unknown">
          <Author />
        </Suspense>
      );
      const section = wrapped ? <div>{content}</div> : content;
      function App() {
        const [value, set] = React.useState(0);
        setValue = set;
        return (
          <Suspense fallback="Loading">
            {value}
            {section}
            <Body />
          </Suspense>
        );
      }
      ReactNoop.flushSync(() => root.render(<App />));
      await flushRetries();
      const before = calls;
      ReactNoop.flushSync(() => setValue(1));
      await flushRetries();
      // The nested boundary tries again during the update and prerender.
      // Its data can arrive while the outer boundary is still waiting.
      expect(calls).toBe(before + 2);
      expect(requests.has('Name')).toBe(false);
      requests.get('ID').resolve('Name');
      await flushRetries();
      expect(requests.has('Name')).toBe(true);
      expect(root).toMatchRenderedOutput('Loading');
      await act(() => {
        requests.get('Name').resolve('Joe');
        requests.get('Body').resolve('Body');
      });
      expect(root).toMatchRenderedOutput(
        wrapped ? (
          <>
            1<div>Joe</div>Body
          </>
        ) : (
          '1JoeBody'
        ),
      );
    },
  );

  // @gate enableSuspenseList
  it.each(['backwards', 'together'])(
    'loads the next request behind a hidden %s list',
    async order => {
      const root = ReactNoop.createRoot();
      const {request, requests} = createRequests();
      function Author({name}) {
        const id = React.use(request(name));
        return React.use(request(id));
      }
      function Data({name}) {
        return React.use(request(name));
      }
      function page(suffix) {
        const rows = ['A', 'B'].map(name => (
          <Suspense key={name} fallback="-">
            <Author name={name + suffix} />
          </Suspense>
        ));
        const section = (
          <Suspense fallback="Section">
            {order === 'together' ? (
              <React.SuspenseList revealOrder="together">
                {rows}
              </React.SuspenseList>
            ) : (
              rows
            )}
            <Data name={'Body' + suffix} />
          </Suspense>
        );
        return (
          <Suspense fallback="Loading">
            {order === 'backwards' ? (
              <React.SuspenseList revealOrder="backwards">
                {section}
                Title
              </React.SuspenseList>
            ) : (
              section
            )}
            <Data name="Footer" />
          </Suspense>
        );
      }

      root.render(page('old'));
      await flushRetries();
      startTransition(() => root.render(page('')));
      await flushRetries();
      requests.get('Footer').resolve('Footer');
      await flushRetries();
      requests.get('B').resolve('Bob');
      await flushRetries();
      expect(requests.has('Bob')).toBe(true);
      requests.get('A').resolve('Alice');
      await flushRetries();
      expect(requests.has('Alice')).toBe(true);
      await act(() => {
        requests.get('Body').resolve('Body');
        requests.get('Alice').resolve('Alice');
        requests.get('Bob').resolve('Bob');
      });
      expect(root).toMatchRenderedOutput(
        order === 'backwards'
          ? 'TitleAliceBobBodyFooter'
          : 'AliceBobBodyFooter',
      );
    },
  );

  // @gate enableSuspenseList
  it('does not reopen waiting rows as their siblings request more data', async () => {
    const root = ReactNoop.createRoot();
    const {request, requests} = createRequests();
    const reads = [];
    function Author({id}) {
      reads.push(id);
      const name = React.use(request(id));
      return React.use(request(name));
    }
    function Read({name}) {
      return React.use(request(name));
    }
    const ids = ['A', 'B', 'C'];
    function App({prefix}) {
      return (
        <Suspense fallback="Loading">
          <Suspense fallback="Section">
            <React.SuspenseList revealOrder="together">
              {ids
                .map(id => (
                  <Suspense key={id} fallback="Unknown">
                    <Author id={prefix + id} />
                    <Read name={id + ' date'} />
                  </Suspense>
                ))
                .concat(<Read key="label" name="Label" />)}
            </React.SuspenseList>
          </Suspense>
          <Read name="Body" />
        </Suspense>
      );
    }
    root.render(<App prefix="old" />);
    await flushRetries();
    startTransition(() => root.render(<App prefix="" />));
    await flushRetries();
    requests.get('Body').resolve('Body');
    await flushRetries();
    reads.length = 0;
    for (let i = 0; i < ids.length; i++) {
      const id = ids[i];
      requests.get(id).resolve(id + ' profile');
      await flushRetries();
      expect(requests.has(id + ' profile')).toBe(true);
    }
    expect(reads).toEqual(ids);
    await act(() => {
      requests.forEach(({resolve}, name) => resolve(name));
    });
    expect(root).toMatchRenderedOutput(
      'A profileA dateB profileB dateC profileC dateLabelBody',
    );
  });

  // @gate enableSuspenseList
  it.each(['backwards', 'together'])(
    'keeps hidden rows waiting while a separate %s list retries',
    async order => {
      const root = ReactNoop.createRoot();
      const {request, requests} = createRequests();
      const reads = [];
      function Data({name}) {
        return React.use(request(name));
      }
      function Author({name}) {
        reads.push(name);
        const id = React.use(request(name));
        Scheduler.log(name);
        const bio = React.use(request(id));
        return React.use(request(bio));
      }
      function section(name) {
        const rows = [
          <Suspense key="heading" fallback="-">
            <Data name={'Header' + name} />
          </Suspense>,
          <Suspense key="author" fallback="-">
            <Author name={name} />
          </Suspense>,
        ];
        const row = (
          <Suspense key={'row' + name} fallback="Section">
            {order === 'together' ? (
              <React.SuspenseList revealOrder="together">
                {rows}
              </React.SuspenseList>
            ) : (
              rows
            )}
            <Data name={'Body' + name} />
          </Suspense>
        );
        return order === 'together' ? (
          row
        ) : (
          <React.SuspenseList key={name} revealOrder="backwards">
            {row}
            Title
          </React.SuspenseList>
        );
      }
      const page = suffix => (
        <Suspense fallback="Loading">
          {['A', 'B', 'C']
            .map(n => section(n + suffix))
            .concat(<Data key="footer" name="Footer" />)}
        </Suspense>
      );
      root.render(page('old'));
      await flushRetries();
      startTransition(() => root.render(page('')));
      await flushRetries();
      requests.get('Footer').resolve('Footer');
      await flushRetries();
      reads.length = 0;
      requests.get('B').resolve('Bob');
      await flushRetries();
      requests.get('C').resolve('Cal');
      await flushRetries();
      expect(reads).toEqual(['B', 'C']);
      assertLog(['B', 'C']);

      // Cal's second request resolves after React checked this list,
      // but before the retry visits it.
      requests.get('A').resolve('Alice');
      await waitForMicrotasks();
      Scheduler.unstable_flushNumberOfYields(1);
      assertLog(['A']);
      requests.get('Cal').resolve('Bio');
      await flushRetries();
      expect(requests.has('Bio')).toBe(true);
      Scheduler.unstable_clearLog();
      await act(() => {
        requests.forEach(({resolve}, name) => resolve(name));
      });
      Scheduler.unstable_clearLog();
      const title = order === 'backwards' ? 'Title' : '';
      expect(root).toMatchRenderedOutput(
        title +
          'HeaderAAliceBodyA' +
          title +
          'HeaderBBobBodyB' +
          title +
          'HeaderCBioBodyCFooter',
      );
    },
  );

  // @gate enableSuspenseList
  it('hides a new error when a together list forces fallbacks', async () => {
    const root = ReactNoop.createRoot();
    const {request, requests} = createRequests();
    class ErrorBoundary extends React.Component {
      state = {failed: false};
      static getDerivedStateFromError() {
        return {failed: true};
      }
      render() {
        return this.state.failed ? 'Error' : this.props.children;
      }
    }
    function Data({name}) {
      return React.use(request(name));
    }
    root.render(
      <Suspense fallback="Loading">
        <React.SuspenseList revealOrder="together">
          <Suspense fallback="Title">
            <Data name="Title" />
          </Suspense>
          <ErrorBoundary>
            <Suspense fallback="-">
              <Data name="Details" />
            </Suspense>
          </ErrorBoundary>
          <Data name="Footer" />
        </React.SuspenseList>
      </Suspense>,
    );
    await flushRetries();
    requests.get('Footer').resolve('Footer');
    await flushRetries();
    requests.get('Details').resolve(Promise.reject(new Error('Details')));
    await flushRetries();
    Scheduler.unstable_advanceTime(1000);
    jest.advanceTimersByTime(1000);
    await flushRetries();
    expect(root).toMatchRenderedOutput('Title-Footer');
    await act(() => requests.get('Title').resolve('Ready'));
    expect(root).toMatchRenderedOutput('ReadyErrorFooter');
  });

  // @gate enableSuspenseList
  it.each(['row', 'host', 'nested list'])(
    'starts the next request inside a list behind a kept fallback (%s)',
    async mode => {
      const root = ReactNoop.createRoot();
      const {request, requests} = createRequests();
      function Author({id}) {
        const name = React.use(request(id));
        return React.use(request(name));
      }
      function Read({name}) {
        return React.use(request(name));
      }
      function App({id}) {
        const author = (
          <Suspense fallback="Unknown">
            <Author id={id} />
          </Suspense>
        );
        return (
          <Suspense fallback="Loading">
            <Suspense fallback="Section">
              <React.SuspenseList revealOrder="together">
                {mode === 'row' ? (
                  <>
                    {author}
                    <Read name="Date" />
                  </>
                ) : mode === 'host' ? (
                  <Suspense fallback="Header">
                    <div>{author}</div>
                    <Read name="Date" />
                  </Suspense>
                ) : (
                  <>
                    <Suspense fallback="Header">
                      <Read name="Date" />
                    </Suspense>
                    <React.SuspenseList revealOrder="together">
                      {author}
                    </React.SuspenseList>
                  </>
                )}
              </React.SuspenseList>
              {mode !== 'row' && <Read name="Comments" />}
            </Suspense>
            <Read name="Body" />
          </Suspense>
        );
      }
      root.render(<App id="Old" />);
      await flushRetries();
      startTransition(() => root.render(<App id="New" />));
      await flushRetries();
      requests.get('Body').resolve('Body');
      await flushRetries();
      requests.get('New').resolve('Author');
      await flushRetries();
      expect(requests.has('Author')).toBe(true);
      requests.get('Author').resolve('Name');
      requests.get('Date').resolve('Date');
      if (mode !== 'row') {
        requests.get('Comments').resolve('Comments');
      }
      await flushRetries();
      Scheduler.unstable_advanceTime(1000);
      jest.advanceTimersByTime(1000);
      await flushRetries();
      expect(root).toMatchRenderedOutput(
        mode === 'row' ? (
          'NameDateBody'
        ) : mode === 'host' ? (
          <>
            <div>Name</div>
            {'Date'}
            {'Comments'}
            {'Body'}
          </>
        ) : (
          'DateNameCommentsBody'
        ),
      );
    },
  );
});

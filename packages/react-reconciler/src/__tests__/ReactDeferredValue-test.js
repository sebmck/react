/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

'use strict';

let React;
let ReactNoop;
let Scheduler;
let act;
let startTransition;
let useDeferredValue;
let useMemo;
let useState;
let Suspense;
let Activity;
let assertLog;
let waitFor;
let waitForPaint;
let waitForAll;
let textCache;

describe('ReactDeferredValue', () => {
  beforeEach(() => {
    jest.resetModules();

    React = require('react');
    ReactNoop = require('react-noop-renderer');
    Scheduler = require('scheduler');
    act = require('internal-test-utils').act;
    startTransition = React.startTransition;
    useDeferredValue = React.useDeferredValue;
    useMemo = React.useMemo;
    useState = React.useState;
    Suspense = React.Suspense;
    Activity = React.Activity;

    const InternalTestUtils = require('internal-test-utils');
    assertLog = InternalTestUtils.assertLog;
    waitFor = InternalTestUtils.waitFor;
    waitForPaint = InternalTestUtils.waitForPaint;
    waitForAll = InternalTestUtils.waitForAll;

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

  function Text({text}) {
    Scheduler.log(text);
    return text;
  }

  function AsyncText({text}) {
    readText(text);
    Scheduler.log(text);
    return text;
  }

  it('does not cause an infinite defer loop if the original value isn\t memoized', async () => {
    function App({value}) {
      // The object passed to useDeferredValue is never the same as the previous
      // render. A naive implementation would endlessly spawn deferred renders.
      const {value: deferredValue} = useDeferredValue({value});

      const child = useMemo(
        () => <Text text={'Original: ' + value} />,
        [value],
      );

      const deferredChild = useMemo(
        () => <Text text={'Deferred: ' + deferredValue} />,
        [deferredValue],
      );

      return (
        <div>
          <div>{child}</div>
          <div>{deferredChild}</div>
        </div>
      );
    }

    const root = ReactNoop.createRoot();

    // Initial render
    await act(() => {
      root.render(<App value={1} />);
    });
    assertLog(['Original: 1', 'Deferred: 1']);

    // If it's an urgent update, the value is deferred
    await act(async () => {
      root.render(<App value={2} />);

      await waitForPaint(['Original: 2']);
      // The deferred value updates in a separate render
      await waitForPaint(['Deferred: 2']);
    });
    expect(root).toMatchRenderedOutput(
      <div>
        <div>Original: 2</div>
        <div>Deferred: 2</div>
      </div>,
    );

    // But if it updates during a transition, it doesn't defer
    await act(async () => {
      startTransition(() => {
        root.render(<App value={3} />);
      });
      // The deferred value updates in the same render as the original
      await waitForPaint(['Original: 3', 'Deferred: 3']);
    });
    expect(root).toMatchRenderedOutput(
      <div>
        <div>Original: 3</div>
        <div>Deferred: 3</div>
      </div>,
    );
  });

  it('does not defer during a transition', async () => {
    function App({value}) {
      const deferredValue = useDeferredValue(value);

      const child = useMemo(
        () => <Text text={'Original: ' + value} />,
        [value],
      );

      const deferredChild = useMemo(
        () => <Text text={'Deferred: ' + deferredValue} />,
        [deferredValue],
      );

      return (
        <div>
          <div>{child}</div>
          <div>{deferredChild}</div>
        </div>
      );
    }

    const root = ReactNoop.createRoot();

    // Initial render
    await act(() => {
      root.render(<App value={1} />);
    });
    assertLog(['Original: 1', 'Deferred: 1']);

    // If it's an urgent update, the value is deferred
    await act(async () => {
      root.render(<App value={2} />);

      await waitForPaint(['Original: 2']);
      // The deferred value updates in a separate render
      await waitForPaint(['Deferred: 2']);
    });
    expect(root).toMatchRenderedOutput(
      <div>
        <div>Original: 2</div>
        <div>Deferred: 2</div>
      </div>,
    );

    // But if it updates during a transition, it doesn't defer
    await act(async () => {
      startTransition(() => {
        root.render(<App value={3} />);
      });
      // The deferred value updates in the same render as the original
      await waitForPaint(['Original: 3', 'Deferred: 3']);
    });
    expect(root).toMatchRenderedOutput(
      <div>
        <div>Original: 3</div>
        <div>Deferred: 3</div>
      </div>,
    );
  });

  it("works if there's a render phase update", async () => {
    function App({value: propValue}) {
      const [value, setValue] = useState(null);
      if (value !== propValue) {
        setValue(propValue);
      }

      const deferredValue = useDeferredValue(value);

      const child = useMemo(
        () => <Text text={'Original: ' + value} />,
        [value],
      );

      const deferredChild = useMemo(
        () => <Text text={'Deferred: ' + deferredValue} />,
        [deferredValue],
      );

      return (
        <div>
          <div>{child}</div>
          <div>{deferredChild}</div>
        </div>
      );
    }

    const root = ReactNoop.createRoot();

    // Initial render
    await act(() => {
      root.render(<App value={1} />);
    });
    assertLog(['Original: 1', 'Deferred: 1']);

    // If it's an urgent update, the value is deferred
    await act(async () => {
      root.render(<App value={2} />);

      await waitForPaint(['Original: 2']);
      // The deferred value updates in a separate render
      await waitForPaint(['Deferred: 2']);
    });
    expect(root).toMatchRenderedOutput(
      <div>
        <div>Original: 2</div>
        <div>Deferred: 2</div>
      </div>,
    );

    // But if it updates during a transition, it doesn't defer
    await act(async () => {
      startTransition(() => {
        root.render(<App value={3} />);
      });
      // The deferred value updates in the same render as the original
      await waitForPaint(['Original: 3', 'Deferred: 3']);
    });
    expect(root).toMatchRenderedOutput(
      <div>
        <div>Original: 3</div>
        <div>Deferred: 3</div>
      </div>,
    );
  });

  it('regression test: during urgent update, reuse previous value, not initial value', async () => {
    function App({value: propValue}) {
      const [value, setValue] = useState(null);
      if (value !== propValue) {
        setValue(propValue);
      }

      const deferredValue = useDeferredValue(value);

      const child = useMemo(
        () => <Text text={'Original: ' + value} />,
        [value],
      );

      const deferredChild = useMemo(
        () => <Text text={'Deferred: ' + deferredValue} />,
        [deferredValue],
      );

      return (
        <div>
          <div>{child}</div>
          <div>{deferredChild}</div>
        </div>
      );
    }

    const root = ReactNoop.createRoot();

    // Initial render
    await act(async () => {
      root.render(<App value={1} />);
      await waitForPaint(['Original: 1', 'Deferred: 1']);
      expect(root).toMatchRenderedOutput(
        <div>
          <div>Original: 1</div>
          <div>Deferred: 1</div>
        </div>,
      );
    });

    await act(async () => {
      startTransition(() => {
        root.render(<App value={2} />);
      });
      // In the regression, the memoized value was not updated during non-urgent
      // updates, so this would flip the deferred value back to the initial
      // value (1) instead of reusing the current one (2).
      await waitForPaint(['Original: 2', 'Deferred: 2']);
      expect(root).toMatchRenderedOutput(
        <div>
          <div>Original: 2</div>
          <div>Deferred: 2</div>
        </div>,
      );
    });

    await act(async () => {
      root.render(<App value={3} />);
      await waitForPaint(['Original: 3']);
      expect(root).toMatchRenderedOutput(
        <div>
          <div>Original: 3</div>
          <div>Deferred: 2</div>
        </div>,
      );
      await waitForPaint(['Deferred: 3']);
      expect(root).toMatchRenderedOutput(
        <div>
          <div>Original: 3</div>
          <div>Deferred: 3</div>
        </div>,
      );
    });
  });

  it('does not reuse initialValue after the final value commits with initialValue removed', async () => {
    function App({value, initialValue}) {
      return <AsyncText text={useDeferredValue(value, initialValue)} />;
    }
    const root = ReactNoop.createRoot();

    resolveText('Preview');
    await act(() => root.render(<App value="A" initialValue="Preview" />));
    assertLog(['Preview', 'Suspend! [A]']);
    expect(root).toMatchRenderedOutput('Preview');

    // Commit the final value, which equals the previous preview, while removing
    // initialValue. This should permanently exit the hook's initial state.
    await act(() => root.render(<App value="Preview" />));
    assertLog(['Preview']);
    expect(root).toMatchRenderedOutput('Preview');

    resolveText('New Preview');
    await act(() => root.render(<App value="B" initialValue="New Preview" />));
    // The final value already committed, so keep it while B is pending instead
    // of reverting to the new initialValue.
    assertLog(['Preview', 'Suspend! [B]']);
    expect(root).toMatchRenderedOutput('Preview');
  });

  it('stays in the initial state if initialValue is omitted before the final value commits', async () => {
    function App({value, initialValue}) {
      return <AsyncText text={useDeferredValue(value, initialValue)} />;
    }
    const root = ReactNoop.createRoot();

    resolveText('Preview');
    await act(() => root.render(<App value="A" initialValue="Preview" />));
    assertLog(['Preview', 'Suspend! [A]']);
    expect(root).toMatchRenderedOutput('Preview');

    // Omit initialValue while the final value is still pending. The preview
    // stays on screen, and the hook is still in its initial state.
    await act(() => root.render(<App value="B" />));
    assertLog(['Preview', 'Suspend! [B]']);
    expect(root).toMatchRenderedOutput('Preview');

    // The final value hasn't committed, so a new initialValue still replaces
    // the preview.
    resolveText('New Preview');
    await act(() => root.render(<App value="C" initialValue="New Preview" />));
    assertLog(['New Preview', 'Suspend! [C]']);
    expect(root).toMatchRenderedOutput('New Preview');
  });

  it('supports initialValue argument', async () => {
    function App() {
      const value = useDeferredValue('Final', 'Initial');
      return <Text text={value} />;
    }

    const root = ReactNoop.createRoot();
    await act(async () => {
      root.render(<App />);
      await waitForPaint(['Initial']);
      expect(root).toMatchRenderedOutput('Initial');
    });
    assertLog(['Final']);
    expect(root).toMatchRenderedOutput('Final');
  });

  it('defers during initial render when initialValue is provided, even if render is not sync', async () => {
    function App() {
      const value = useDeferredValue('Final', 'Initial');
      return <Text text={value} />;
    }

    const root = ReactNoop.createRoot();
    await act(async () => {
      // Initial mount is a transition, but it should defer anyway
      startTransition(() => root.render(<App />));
      await waitForPaint(['Initial']);
      expect(root).toMatchRenderedOutput('Initial');
    });
    assertLog(['Final']);
    expect(root).toMatchRenderedOutput('Final');
  });

  it(
    'if a suspended render spawns a deferred task, we can switch to the ' +
      'deferred task without finishing the original one (no Suspense boundary)',
    async () => {
      function App() {
        const text = useDeferredValue('Final', 'Loading...');
        return <AsyncText text={text} />;
      }

      const root = ReactNoop.createRoot();
      await act(() => root.render(<App />));
      assertLog([
        'Suspend! [Loading...]',
        // The initial value suspended, so we attempt the final value, which
        // also suspends.
        'Suspend! [Final]',
      ]);
      expect(root).toMatchRenderedOutput(null);

      // The final value loads, so we can skip the initial value entirely.
      await act(() => resolveText('Final'));
      assertLog(['Final']);
      expect(root).toMatchRenderedOutput('Final');

      // When the initial value finally loads, nothing happens because we no
      // longer need it.
      await act(() => resolveText('Loading...'));
      assertLog([]);
      expect(root).toMatchRenderedOutput('Final');
    },
  );

  it(
    'if the deferred task errors while the original task is suspended in the ' +
      'shell, commits the error boundary (no Suspense boundary)',
    async () => {
      class ErrorBoundary extends React.Component {
        state = {error: null};
        static getDerivedStateFromError(error) {
          return {error};
        }
        render() {
          if (this.state.error !== null) {
            return <Text text={'Caught: ' + this.state.error.message} />;
          }
          return this.props.children;
        }
      }

      function Final() {
        throw new Error('Oops');
      }

      function App() {
        const text = useDeferredValue('Final', 'Loading...');
        return text === 'Final' ? <Final /> : <AsyncText text={text} />;
      }

      const root = ReactNoop.createRoot();
      await act(() => root.render(<Text text="Previous" />));
      assertLog(['Previous']);

      // The initial value suspends in the shell, so the transition can't
      // finish. The deferred value throws. React retries the render
      // synchronously before committing the error boundary, and the retry
      // suspends on the initial value again. That must not prevent the error
      // boundary from committing.
      await act(() =>
        startTransition(() =>
          root.render(
            <ErrorBoundary>
              <App />
            </ErrorBoundary>,
          ),
        ),
      );
      assertLog([
        'Suspend! [Loading...]',
        'Caught: Oops',
        // The synchronous retry suspends on the initial value again.
        'Suspend! [Loading...]',
        // Error recovery is now disabled, so the next attempt commits the
        // error boundary.
        'Caught: Oops',
      ]);
      expect(root).toMatchRenderedOutput('Caught: Oops');
    },
  );

  it(
    'if a suspended render spawns a deferred task that suspends on a sibling, ' +
      'we can finish the original task if the original sibling loads first',
    async () => {
      function App() {
        const deferredText = useDeferredValue(`Final`, `Loading...`);
        return (
          <>
            <AsyncText text={deferredText} />{' '}
            <AsyncText text={`Sibling: ${deferredText}`} />
          </>
        );
      }

      const root = ReactNoop.createRoot();
      await act(() => root.render(<App text="a" />));
      assertLog([
        'Suspend! [Loading...]',
        // The initial value suspended, so we attempt the final value, which
        // also suspends.
        'Suspend! [Final]',
        'Suspend! [Sibling: Final]',
      ]);
      expect(root).toMatchRenderedOutput(null);

      // The final value loads, so we can skip the initial value entirely.
      await act(() => {
        resolveText('Final');
      });
      assertLog(['Final', 'Suspend! [Sibling: Final]']);
      expect(root).toMatchRenderedOutput(null);

      // The initial value resolves first, so we render that.
      await act(() => resolveText('Loading...'));
      assertLog([
        'Loading...',
        'Suspend! [Sibling: Loading...]',
        'Final',
        'Suspend! [Sibling: Final]',
      ]);
      expect(root).toMatchRenderedOutput(null);

      // The Final sibling loads, we're unblocked and commit.
      await act(() => {
        resolveText('Sibling: Final');
      });
      assertLog(['Final', 'Sibling: Final']);
      expect(root).toMatchRenderedOutput('Final Sibling: Final');

      // We already rendered the Final value, so nothing happens
      await act(() => {
        resolveText('Sibling: Loading...');
      });
      assertLog([]);
      expect(root).toMatchRenderedOutput('Final Sibling: Final');
    },
  );

  it(
    'if a suspended render spawns a deferred task that suspends on a sibling,' +
      ' we can switch to the deferred task without finishing the original one',
    async () => {
      function App() {
        const deferredText = useDeferredValue(`Final`, `Loading...`);
        return (
          <>
            <AsyncText text={deferredText} />{' '}
            <AsyncText text={`Sibling: ${deferredText}`} />
          </>
        );
      }

      const root = ReactNoop.createRoot();
      await act(() => root.render(<App text="a" />));
      assertLog([
        'Suspend! [Loading...]',
        // The initial value suspended, so we attempt the final value, which
        // also suspends.
        'Suspend! [Final]',
        'Suspend! [Sibling: Final]',
      ]);
      expect(root).toMatchRenderedOutput(null);

      // The final value loads, so we can skip the initial value entirely.
      await act(() => {
        resolveText('Final');
      });
      assertLog(['Final', 'Suspend! [Sibling: Final]']);
      expect(root).toMatchRenderedOutput(null);

      // The initial value resolves first, so we render that.
      await act(() => resolveText('Loading...'));
      assertLog([
        'Loading...',
        'Suspend! [Sibling: Loading...]',
        'Final',
        'Suspend! [Sibling: Final]',
      ]);
      expect(root).toMatchRenderedOutput(null);

      // The initial sibling loads, we're unblocked and commit.
      await act(() => {
        resolveText('Sibling: Loading...');
      });
      assertLog([
        'Loading...',
        'Sibling: Loading...',
        'Final',
        'Suspend! [Sibling: Final]',
      ]);
      expect(root).toMatchRenderedOutput('Loading... Sibling: Loading...');

      // Now unblock the final sibling.
      await act(() => {
        resolveText('Sibling: Final');
      });
      assertLog(['Sibling: Final']);
      expect(root).toMatchRenderedOutput('Final Sibling: Final');
    },
  );

  it(
    'if a suspended render spawns a deferred task, we can switch to the ' +
      'deferred task without finishing the original one (no Suspense boundary, ' +
      'synchronous parent update)',
    async () => {
      function App() {
        const text = useDeferredValue('Final', 'Loading...');
        return <AsyncText text={text} />;
      }

      const root = ReactNoop.createRoot();
      // TODO: This made me realize that we don't warn if an update spawns a
      // deferred task without being wrapped with `act`. Usually it would work
      // anyway because the parent task has to wrapped with `act`... but not
      // if it was flushed with `flushSync` instead.
      await act(() => {
        ReactNoop.flushSync(() => root.render(<App />));
      });
      assertLog([
        'Suspend! [Loading...]',
        // The initial value suspended, so we attempt the final value, which
        // also suspends.
        'Suspend! [Final]',
      ]);
      expect(root).toMatchRenderedOutput(null);

      // The final value loads, so we can skip the initial value entirely.
      await act(() => resolveText('Final'));
      assertLog(['Final']);
      expect(root).toMatchRenderedOutput('Final');

      // When the initial value finally loads, nothing happens because we no
      // longer need it.
      await act(() => resolveText('Loading...'));
      assertLog([]);
      expect(root).toMatchRenderedOutput('Final');
    },
  );

  it(
    'if a suspended render spawns a deferred task, we can switch to the ' +
      'deferred task without finishing the original one (Suspense boundary)',
    async () => {
      function App() {
        const text = useDeferredValue('Final', 'Loading...');
        return <AsyncText text={text} />;
      }

      const root = ReactNoop.createRoot();
      await act(() =>
        root.render(
          <Suspense fallback={<Text text="Fallback" />}>
            <App />
          </Suspense>,
        ),
      );
      assertLog([
        'Suspend! [Loading...]',
        'Fallback',

        // The initial value suspended, so we attempt the final value, which
        // also suspends.
        'Suspend! [Final]',
        // pre-warming
        'Suspend! [Final]',
      ]);
      expect(root).toMatchRenderedOutput('Fallback');

      // The final value loads, so we can skip the initial value entirely.
      await act(() => resolveText('Final'));
      assertLog(['Final']);
      expect(root).toMatchRenderedOutput('Final');

      // When the initial value finally loads, nothing happens because we no
      // longer need it.
      await act(() => resolveText('Loading...'));
      assertLog([]);
      expect(root).toMatchRenderedOutput('Final');
    },
  );

  it(
    'if a suspended render spawns a deferred task that also suspends, we can ' +
      'finish the original task if that one loads first',
    async () => {
      function App() {
        const text = useDeferredValue('Final', 'Loading...');
        return <AsyncText text={text} />;
      }

      const root = ReactNoop.createRoot();
      await act(() => root.render(<App />));
      assertLog([
        'Suspend! [Loading...]',
        // The initial value suspended, so we attempt the final value, which
        // also suspends.
        'Suspend! [Final]',
      ]);
      expect(root).toMatchRenderedOutput(null);

      // The initial value resolves first, so we render that.
      await act(() => resolveText('Loading...'));
      assertLog([
        'Loading...',
        // Still waiting for the final value.
        'Suspend! [Final]',
      ]);
      expect(root).toMatchRenderedOutput('Loading...');

      // The final value loads, so we can switch to that.
      await act(() => resolveText('Final'));
      assertLog(['Final']);
      expect(root).toMatchRenderedOutput('Final');
    },
  );

  it(
    'if there are multiple useDeferredValues in the same tree, only the ' +
      'first level defers; subsequent ones go straight to the final value, to ' +
      'avoid a waterfall',
    async () => {
      function App() {
        const showContent = useDeferredValue(true, false);
        if (!showContent) {
          return <Text text="App Preview" />;
        }
        return <Content />;
      }

      function Content() {
        const text = useDeferredValue('Content', 'Content Preview');
        return <AsyncText text={text} />;
      }

      const root = ReactNoop.createRoot();
      resolveText('App Preview');

      await act(() => root.render(<App />));
      assertLog([
        // The App shows an immediate preview
        'App Preview',
        // Then we switch to showing the content. The Content component also
        // contains a useDeferredValue, but since we already showed a preview
        // in a parent component, we skip the preview in the inner one and
        // go straight to attempting the final value.
        //
        // (Note that this is intentionally different from how nested Suspense
        // boundaries work, where we always prefer to show the innermost
        // loading state.)
        'Suspend! [Content]',
      ]);
      // Still showing the App preview state because the inner
      // content suspended.
      expect(root).toMatchRenderedOutput('App Preview');

      // Finish loading the content
      await act(() => resolveText('Content'));
      // We didn't even attempt to render Content Preview.
      assertLog(['Content']);
      expect(root).toMatchRenderedOutput('Content');
    },
  );

  it(
    "regression: useDeferredValue's initial value argument works even if an unrelated " +
      'transition is suspended',
    async () => {
      // Simulates a previous bug where a new useDeferredValue hook is mounted
      // while some unrelated transition is suspended. In the regression case,
      // the initial values was skipped/ignored.

      function Content({text}) {
        return (
          <AsyncText text={useDeferredValue(text, `Preview ${text}...`)} />
        );
      }

      function App({text}) {
        // Use a key to force a new Content instance to be mounted each time
        // the text changes.
        return <Content key={text} text={text} />;
      }

      const root = ReactNoop.createRoot();

      // Render a previous UI using useDeferredValue. Suspend on the
      // final value.
      resolveText('Preview A...');
      await act(() => startTransition(() => root.render(<App text="A" />)));
      assertLog(['Preview A...', 'Suspend! [A]']);

      // While it's still suspended, update the UI to show a different screen
      // with a different preview value. We should be able to show the new
      // preview even though the previous transition never finished.
      resolveText('Preview B...');
      await act(() => startTransition(() => root.render(<App text="B" />)));
      assertLog(['Preview B...', 'Suspend! [B]']);

      // Now finish loading the final value.
      await act(() => resolveText('B'));
      assertLog(['B']);
      expect(root).toMatchRenderedOutput('B');
    },
  );

  it("can update initial value in place if final value hasn't committed yet", async () => {
    function App({text}) {
      return <AsyncText text={useDeferredValue(text, `Preview ${text}...`)} />;
    }

    const root = ReactNoop.createRoot();

    resolveText('Preview A...');
    await act(() => root.render(<App text="A" />));
    assertLog(['Preview A...', 'Suspend! [A]']);
    expect(root).toMatchRenderedOutput('Preview A...');

    resolveText('Preview B...');
    await act(() => root.render(<App text="B" />));
    assertLog(['Preview B...', 'Suspend! [B]']);
    expect(root).toMatchRenderedOutput('Preview B...');
  });

  it('transition re-render while still showing initial value does not suspend on the pending final value', async () => {
    function App({text, nav}) {
      return (
        <>
          <AsyncText text={useDeferredValue(text, `Preview ${text}...`)} />
          <Text text={nav} />
        </>
      );
    }
    const root = ReactNoop.createRoot();
    resolveText('Preview A...');
    await act(() =>
      startTransition(() => root.render(<App text="A" nav="nav1" />)),
    );
    assertLog(['Preview A...', 'nav1', 'Suspend! [A]', 'nav1']);
    expect(root).toMatchRenderedOutput('Preview A...nav1');
    // Second navigation reuses the same segment (same value/initialValue) while A is still pending
    await act(() =>
      startTransition(() => root.render(<App text="A" nav="nav2" />)),
    );
    assertLog(['Preview A...', 'nav2', 'Suspend! [A]', 'nav2']);
    expect(root).toMatchRenderedOutput('Preview A...nav2');
  });

  it('avoids a useDeferredValue waterfall when separated by a Suspense boundary', async () => {
    // Same as the previous test but with a Suspense boundary separating the
    // two useDeferredValue hooks.
    function App() {
      const showContent = useDeferredValue(true, false);
      if (!showContent) {
        return <Text text="App Preview" />;
      }
      return (
        <Suspense fallback={<Text text="Loading..." />}>
          <Content />
        </Suspense>
      );
    }

    function Content() {
      const text = useDeferredValue('Content', 'Content Preview');
      return <AsyncText text={text} />;
    }

    const root = ReactNoop.createRoot();
    resolveText('App Preview');

    await act(() => root.render(<App />));
    assertLog([
      // The App shows an immediate preview
      'App Preview',
      // Then we switch to showing the content. The Content component also
      // contains a useDeferredValue, but since we already showed a preview
      // in a parent component, we skip the preview in the inner one and
      // go straight to attempting the final value.
      'Suspend! [Content]',
      'Loading...',
      // pre-warming
      'Suspend! [Content]',
    ]);
    // The content suspended, so we show a Suspense fallback
    expect(root).toMatchRenderedOutput('Loading...');

    // Finish loading the content
    await act(() => resolveText('Content'));
    // We didn't even attempt to render Content Preview.
    assertLog(['Content']);
    expect(root).toMatchRenderedOutput('Content');
  });

  it('useDeferredValue can spawn a deferred task while prerendering a hidden tree', async () => {
    function App() {
      const text = useDeferredValue('Final', 'Preview');
      return (
        <div>
          <AsyncText text={text} />
        </div>
      );
    }

    let revealContent;
    function Container({children}) {
      const [shouldShow, setState] = useState(false);
      revealContent = () => setState(true);
      return (
        <Activity mode={shouldShow ? 'visible' : 'hidden'}>{children}</Activity>
      );
    }

    const root = ReactNoop.createRoot();

    // Prerender a hidden tree
    resolveText('Preview');
    await act(() =>
      root.render(
        <Container>
          <App />
        </Container>,
      ),
    );
    assertLog(['Preview', 'Suspend! [Final]']);
    expect(root).toMatchRenderedOutput(<div hidden={true}>Preview</div>);

    // Finish loading the content
    await act(() => resolveText('Final'));
    assertLog(['Final']);
    expect(root).toMatchRenderedOutput(<div hidden={true}>Final</div>);

    // Now reveal the hidden tree. It should toggle the visibility without
    // having to re-render anything inside the prerendered tree.
    await act(() => revealContent());
    assertLog([]);
    expect(root).toMatchRenderedOutput(<div>Final</div>);
  });

  it('useDeferredValue can prerender the initial value inside a hidden tree', async () => {
    function App({text}) {
      const renderedText = useDeferredValue(text, `Preview [${text}]`);
      return (
        <div>
          <Text text={renderedText} />
        </div>
      );
    }

    let revealContent;
    function Container({children}) {
      const [shouldShow, setState] = useState(false);
      revealContent = () => setState(true);
      return (
        <Activity mode={shouldShow ? 'visible' : 'hidden'}>{children}</Activity>
      );
    }

    const root = ReactNoop.createRoot();

    // Prerender some content
    await act(() => {
      root.render(
        <Container>
          <App text="A" />
        </Container>,
      );
    });
    assertLog(['Preview [A]', 'A']);
    expect(root).toMatchRenderedOutput(<div hidden={true}>A</div>);

    await act(async () => {
      // While the tree is still hidden, update the pre-rendered tree.
      root.render(
        <Container>
          <App text="B" />
        </Container>,
      );
      // We should switch to pre-rendering the new preview.
      await waitForPaint([]);
      await waitForPaint(['Preview [B]']);
      expect(root).toMatchRenderedOutput(<div hidden={true}>Preview [B]</div>);

      // Before the prerender is complete, reveal the hidden tree. Because we
      // consider revealing a hidden tree to be the same as mounting a new one,
      // we should not skip the preview state.
      revealContent();
      // Because the preview state was already prerendered, we can reveal it
      // without any addditional work.
      if (gate(flags => flags.enableYieldingBeforePassive)) {
        // Passive effects.
        await waitForPaint([]);
      }
      await waitForPaint([]);
      expect(root).toMatchRenderedOutput(<div>Preview [B]</div>);
    });
    // Finally, finish rendering the final value.
    assertLog(['B']);
    expect(root).toMatchRenderedOutput(<div>B</div>);
  });

  it(
    'useDeferredValue skips the preview state when revealing a hidden tree ' +
      'if the final value is referentially identical',
    async () => {
      function App({text}) {
        const renderedText = useDeferredValue(text, `Preview [${text}]`);
        return (
          <div>
            <Text text={renderedText} />
          </div>
        );
      }

      function Container({text, shouldShow}) {
        return (
          <Activity mode={shouldShow ? 'visible' : 'hidden'}>
            <App text={text} />
          </Activity>
        );
      }

      const root = ReactNoop.createRoot();

      // Prerender some content
      await act(() => root.render(<Container text="A" shouldShow={false} />));
      assertLog(['Preview [A]', 'A']);
      expect(root).toMatchRenderedOutput(<div hidden={true}>A</div>);

      // Reveal the prerendered tree. Because the final value is referentially
      // equal to what was already prerendered, we can skip the preview state
      // and go straight to the final one. The practical upshot of this is
      // that we can completely prerender the final value without having to
      // do additional rendering work when the tree is revealed.
      await act(() => root.render(<Container text="A" shouldShow={true} />));
      assertLog(['A']);
      expect(root).toMatchRenderedOutput(<div>A</div>);
    },
  );

  it(
    'useDeferredValue does not skip the preview state when revealing a ' +
      'hidden tree if the final value is different from the currently rendered one',
    async () => {
      function App({text}) {
        const renderedText = useDeferredValue(text, `Preview [${text}]`);
        return (
          <div>
            <Text text={renderedText} />
          </div>
        );
      }

      function Container({text, shouldShow}) {
        return (
          <Activity mode={shouldShow ? 'visible' : 'hidden'}>
            <App text={text} />
          </Activity>
        );
      }

      const root = ReactNoop.createRoot();

      // Prerender some content
      await act(() => root.render(<Container text="A" shouldShow={false} />));
      assertLog(['Preview [A]', 'A']);
      expect(root).toMatchRenderedOutput(<div hidden={true}>A</div>);

      // Reveal the prerendered tree. Because the final value is different from
      // what was already prerendered, we can't bail out. Since we treat
      // revealing a hidden tree the same as a new mount, show the preview state
      // before switching to the final one.
      await act(async () => {
        root.render(<Container text="B" shouldShow={true} />);
        // First commit the preview state
        await waitForPaint(['Preview [B]']);
        expect(root).toMatchRenderedOutput(<div>Preview [B]</div>);
      });
      // Then switch to the final state
      assertLog(['B']);
      expect(root).toMatchRenderedOutput(<div>B</div>);
    },
  );

  it(
    'useDeferredValue does not show "previous" value when revealing a hidden ' +
      'tree (no initial value)',
    async () => {
      function App({text}) {
        const renderedText = useDeferredValue(text);
        return (
          <div>
            <Text text={renderedText} />
          </div>
        );
      }

      function Container({text, shouldShow}) {
        return (
          <Activity mode={shouldShow ? 'visible' : 'hidden'}>
            <App text={text} />
          </Activity>
        );
      }

      const root = ReactNoop.createRoot();

      // Prerender some content
      await act(() => root.render(<Container text="A" shouldShow={false} />));
      assertLog(['A']);
      expect(root).toMatchRenderedOutput(<div hidden={true}>A</div>);

      // Update the prerendered tree and reveal it at the same time. Even though
      // this is a sync update, we should update B immediately rather than stay
      // on the old value (A), because conceptually this is a new tree.
      await act(() => root.render(<Container text="B" shouldShow={true} />));
      assertLog(['B']);
      expect(root).toMatchRenderedOutput(<div>B</div>);
    },
  );

  // Regression test for https://github.com/react/react/issues/35821
  it('deferred value catches up when a suspension is resolved during the same render', async () => {
    let setValue;
    function App() {
      const [value, _setValue] = useState('initial');
      setValue = _setValue;
      const deferred = useDeferredValue(value);
      return (
        <Suspense fallback={<Text text="Loading..." />}>
          <AsyncText text={'A:' + deferred} />
          <Sibling text={deferred} />
        </Suspense>
      );
    }

    function Sibling({text}) {
      if (text !== 'initial') {
        // Resolve A during this render, simulating data arriving while
        // a render is already in progress.
        resolveText('A:' + text);
      }
      readText('B:' + text);
      Scheduler.log('B: ' + text);
      return text;
    }

    const root = ReactNoop.createRoot();

    resolveText('A:initial');
    resolveText('B:initial');
    await act(() => root.render(<App />));
    assertLog(['A:initial', 'B: initial']);

    // Pre-resolve B so the sibling won't suspend on retry.
    resolveText('B:updated');

    await act(() => setValue('updated'));
    assertLog([
      'A:initial',
      'B: initial',
      'Suspend! [A:updated]',
      'B: updated',
      'Loading...',
      'A:updated',
    ]);
    expect(root).toMatchRenderedOutput('A:updatedupdated');
  });

  // A suspended inner boundary discards its preview. Its sibling then
  // suspends the outer boundary, discarding the deferred work as well.
  async function checkDiscardedDeferredWork(inList, innerFirst) {
    let attempts = 0;
    let innerReady = false;
    let outerReady = false;
    let resolveInner;
    let resolveOuter;
    const inner = new Promise(r => (resolveInner = r));
    const outer = new Promise(r => (resolveOuter = r));
    function Deferred() {
      const text = useDeferredValue('Final', 'Preview');
      Scheduler.log(text);
      if (++attempts > 100) {
        throw new Error('Expected the deferred retry to settle.');
      }
      if (!innerReady) {
        throw inner;
      }
      return text;
    }
    function Sibling() {
      if (!outerReady) {
        throw outer;
      }
      return 'Sibling';
    }
    const rows = [
      <Suspense key="a" fallback="Inner">
        <Deferred />
      </Suspense>,
      <Sibling key="b" />,
    ];
    const SuspenseList = React.SuspenseList;
    const root = ReactNoop.createRoot();
    root.render(
      <Suspense fallback="Outer">
        {inList ? (
          <SuspenseList revealOrder="together">{rows}</SuspenseList>
        ) : (
          rows
        )}
      </Suspense>,
    );
    // Let the fallback throttle expire. Bound the work so a regression
    // fails instead of spinning indefinitely.
    for (let i = 0; i < 4; i++) {
      await null;
      Scheduler.unstable_flushNumberOfYields(10);
      Scheduler.unstable_clearLog();
      Scheduler.unstable_advanceTime(500);
      jest.advanceTimersByTime(500);
    }
    expect(root).toMatchRenderedOutput('Outer');
    expect(attempts).toBeLessThan(8);
    expect(Scheduler.unstable_hasPendingWork()).toBe(false);

    function finishInner() {
      innerReady = true;
      resolveInner();
    }
    function finishOuter() {
      outerReady = true;
      resolveOuter();
    }
    await act(innerFirst ? finishInner : finishOuter);
    Scheduler.unstable_clearLog();
    expect(root).toMatchRenderedOutput(innerFirst ? 'Outer' : 'InnerSibling');
    await act(innerFirst ? finishOuter : finishInner);
    Scheduler.unstable_clearLog();
    expect(root).toMatchRenderedOutput('FinalSibling');
  }

  it('stops retrying deferred work discarded by an outer fallback', async () => {
    await checkDiscardedDeferredWork(false, false);
    await checkDiscardedDeferredWork(false, true);
  });

  // @gate enableSuspenseList
  it('stops retrying a deferred row behind an outer fallback', async () => {
    await checkDiscardedDeferredWork(true, false);
    await checkDiscardedDeferredWork(true, true);
  });

  it('a Suspense retry that suspends again after spawning a deferred task waits for its data', async () => {
    function Deferred() {
      return <Text text={useDeferredValue('Final', 'Initial')} />;
    }

    function Content() {
      readText('A');
      return (
        <>
          <Deferred />
          <AsyncText text="B" />
        </>
      );
    }

    const root = ReactNoop.createRoot();
    await act(() =>
      root.render(
        <Suspense fallback={<Text text="Loading..." />}>
          <Content />
        </Suspense>,
      ),
    );
    Scheduler.unstable_clearLog();
    expect(root).toMatchRenderedOutput('Loading...');

    // Resolving A retries the boundary. Content mounts the useDeferredValue,
    // which spawns a deferred task, and then B suspends. The retry has to wait
    // for B: it must not be retried again because the spawned task committed.
    // If it is, this never settles, and the test fails with "Potential
    // infinite loop".
    resolveText('A');
    if (gate(flags => flags.alwaysThrottleRetries)) {
      await waitForAll(['Initial', 'Suspend! [B]']);
    } else {
      // Without throttling, the retry commits the fallback right away, and the
      // deferred task spawned by that commit renders the content again with
      // the final value, which also waits for B. This path never marks the
      // retry suspended, so it did not loop before the fix either.
      await waitForAll([
        'Initial',
        'Suspend! [B]',
        'Final',
        'Suspend! [B]',
        'Final',
        'Suspend! [B]',
      ]);
    }
    expect(root).toMatchRenderedOutput('Loading...');

    await act(() => resolveText('B'));
    if (gate(flags => flags.alwaysThrottleRetries)) {
      // Nothing on the page knows that the final value is still to come, so the component is
      // called again.
      assertLog(['Initial', 'B', 'Final']);
    } else {
      // The deferred task is the render waiting for B, with the final value. That was
      // rendered already.
      assertLog(['B']);
    }
    expect(root).toMatchRenderedOutput('FinalB');
  });

  it('commits the initial value if its data resolves while the deferred render is in progress', async () => {
    // The initial value and the final value suspend on different data, and
    // there's no Suspense boundary, so neither can commit a fallback. The data
    // for the initial value resolves while the spawned deferred render is
    // suspended on the final value's data. React must retry the original
    // render, which can now commit the initial value, instead of waiting for
    // the final value.
    function Content({value}) {
      if (value === 'Initial') {
        readText('A');
      } else {
        // Resolve A during the deferred render. The deferred render does not
        // include A, so the ping must not be discarded when it suspends.
        resolveText('A');
        readText('B');
      }
      return <Text text={value} />;
    }

    function App() {
      const value = useDeferredValue('Final', 'Initial');
      return <Content value={value} />;
    }

    const root = ReactNoop.createRoot();
    await act(async () => {
      startTransition(() => root.render(<App />));
      await waitForAll([
        // The initial value suspends.
        'Suspend! [A]',
        // React switches to the deferred value, which also suspends.
        'Suspend! [B]',
        // A was pinged during the deferred render. Retry the original render.
        'Initial',
        // After the initial value commits, the deferred render is attempted
        // again. It's still waiting on B.
        'Suspend! [B]',
      ]);
      expect(root).toMatchRenderedOutput('Initial');
    });

    await act(() => resolveText('B'));
    assertLog(['Final']);
    expect(root).toMatchRenderedOutput('Final');
  });

  it('commits the initial value if its data resolves before the deferred render starts', async () => {
    function Content({value}) {
      readText(value === 'Initial' ? 'A' : 'B');
      return <Text text={value} />;
    }

    function App() {
      const value = useDeferredValue('Final', 'Initial');
      return <Content value={value} />;
    }

    const root = ReactNoop.createRoot();
    await act(async () => {
      startTransition(() => root.render(<App />));
      await waitFor(['Suspend! [A]']);
      expect(root).toMatchRenderedOutput(null);

      // A resolves after the original render suspended, but before the
      // deferred render runs.
      resolveText('A');
      await waitForAll([
        // The deferred render runs first and suspends on B.
        'Suspend! [B]',
        // Then the original render is retried and commits the initial value.
        'Initial',
        // The deferred render is attempted again after the commit.
        'Suspend! [B]',
      ]);
      expect(root).toMatchRenderedOutput('Initial');
    });

    await act(() => resolveText('B'));
    assertLog(['Final']);
    expect(root).toMatchRenderedOutput('Final');
  });

  it("doesn't keep rendering while an update and its deferred render wait for data", async () => {
    const data = new Map();
    function load(text) {
      if (!data.has(text)) {
        let resolve;
        const promise = new Promise(r => (resolve = r));
        data.set(text, {promise, resolve: () => resolve(text)});
      }
      return data.get(text);
    }

    const setText = {};
    function AsyncState({name}) {
      const [text, set] = useState(name + '1');
      setText[name] = set;
      return React.use(load(text).promise);
    }

    let setValue;
    function App() {
      const [value, set] = useState(1);
      setValue = set;
      return (
        <>
          {'Deferred: ' + useDeferredValue(value)}
          <AsyncState name="A" />
          <AsyncState name="B" />
        </>
      );
    }

    const root = ReactNoop.createRoot();
    load('A1').resolve();
    load('B1').resolve();
    await act(() => startTransition(() => root.render(<App />)));
    expect(root).toMatchRenderedOutput('Deferred: 1A1B1');

    ReactNoop.flushSync(() => {
      setValue(2);
      setText.A('A2');
      setText.B('B2');
    });
    startTransition(() => setText.A('A3'));

    // There's no boundary, so nothing can commit until data arrives. Until
    // then, there's nothing to do once everything was attempted.
    await waitForAll([]);
    expect(root).toMatchRenderedOutput('Deferred: 1A1B1');

    await act(() => {
      load('A2').resolve();
      load('A3').resolve();
      load('B2').resolve();
    });
    expect(root).toMatchRenderedOutput('Deferred: 2A3B2');
  });

  it('defers a value that comes from the parent', async () => {
    let setQuery;
    function App() {
      const [query, _setQuery] = useState('a');
      setQuery = _setQuery;
      return (
        <div>
          <Results query={query} />
        </div>
      );
    }
    function Results({query}) {
      return <Text text={useDeferredValue(query)} />;
    }
    const root = ReactNoop.createRoot();
    await act(() => root.render(<App />));
    assertLog(['a']);
    await act(() => setQuery('b'));
    assertLog(['a', 'b']);
    expect(root).toMatchRenderedOutput(<div>b</div>);
    await act(() => setQuery('c'));
    assertLog(['b', 'c']);
    expect(root).toMatchRenderedOutput(<div>c</div>);
  });

  it('does not render forever while an update with an initial value waits for data', async () => {
    let resolve;
    const data = new Promise(r => (resolve = r));
    function Waiting({value}) {
      return value > 0 ? React.use(data) : null;
    }
    function Deferred({value}) {
      const text = useDeferredValue(value, 'initial');
      Scheduler.log(text);
      return text;
    }
    let setValue;
    function App() {
      const [value, _setValue] = useState(0);
      setValue = _setValue;
      return (
        <>
          {value > 0 && (
            <Suspense fallback="new">
              <Waiting value={value} />
            </Suspense>
          )}
          {value > 0 && <Deferred value={value} />}
          <Suspense fallback="A">
            <Waiting value={value} />
          </Suspense>
          <Suspense fallback="B">
            <Waiting value={value} />
          </Suspense>
        </>
      );
    }
    const root = ReactNoop.createRoot();
    await act(() => root.render(<App />));

    // Without `act`, the render can switch to the deferred one whenever something suspends.
    startTransition(() => setValue(1));
    await waitForAll(['initial', 1, 'initial', 1]);

    await act(() => resolve('data '));
    Scheduler.unstable_clearLog();
    expect(root).toMatchRenderedOutput('data 1data data ');
  });

  it('shows the deferred value after a render that failed', async () => {
    let setValue;
    let setOther;
    let shouldThrow = false;
    const data = new Promise(() => {});
    function Deferred({value}) {
      return <b>{useDeferredValue(value)}</b>;
    }
    function Parent() {
      const [value, _setValue] = useState(0);
      setValue = _setValue;
      return <Deferred value={value} />;
    }
    function Other() {
      const [other, _setOther] = useState(0);
      setOther = _setOther;
      if (shouldThrow) {
        shouldThrow = false;
        throw new Error('Only once');
      }
      return other ? (
        <Suspense fallback="Loading">
          <Waiting />
        </Suspense>
      ) : null;
    }
    function Waiting() {
      return React.use(data);
    }
    const root = ReactNoop.createRoot({onRecoverableError() {}});
    await act(() =>
      root.render(
        <>
          <Parent />
          <Other />
        </>,
      ),
    );
    await act(() => {
      ReactNoop.flushSync(() => setValue(1));
      expect(root).toMatchRenderedOutput(<b>0</b>);
      // React tries this again together with the deferred value. That has to wait for
      // data, so it isn't committed either.
      shouldThrow = true;
      setOther(1);
    });
    expect(root).toMatchRenderedOutput(
      <>
        <b>1</b>Loading
      </>,
    );
  });

  async function actWithoutLog(callback) {
    await act(callback);
    Scheduler.unstable_clearLog();
  }

  it('shows a deferred value while a transition that has nothing to do with it waits', async () => {
    let setQuery;
    let setPage;
    function Search() {
      const [query, _setQuery] = useState('A');
      setQuery = _setQuery;
      return <AsyncText text={useDeferredValue(query)} />;
    }
    function Details() {
      return useDeferredValue('Full', 'Preview');
    }
    function Page() {
      const [page, _setPage] = useState(1);
      setPage = _setPage;
      return page === 1 ? (
        'Page 1'
      ) : (
        <>
          <Details />
          <AsyncText text="Page 2" />
        </>
      );
    }
    resolveText('A');
    const root = ReactNoop.createRoot();
    await actWithoutLog(() =>
      root.render(
        <>
          <Suspense>
            <Search />
          </Suspense>
          <hr />
          <Suspense>
            <Page />
          </Suspense>
        </>,
      ),
    );
    await actWithoutLog(() => setQuery('B'));
    await actWithoutLog(() => startTransition(() => setPage(2)));
    expect(root).toMatchRenderedOutput(
      <>
        A
        <hr />
        Page 1
      </>,
    );

    await actWithoutLog(() => resolveText('B'));
    expect(root).toMatchRenderedOutput(
      <>
        B
        <hr />
        Page 1
      </>,
    );
    await actWithoutLog(() => resolveText('Page 2'));
    expect(root).toMatchRenderedOutput(
      <>
        B
        <hr />
        {'Full'}
        {'Page 2'}
      </>,
    );
  });

  it('changes a value that two components defer in the same commit', async () => {
    const setters = {};
    const commits = [];
    const root = ReactNoop.createRoot();
    function useCommitLog(value) {
      React.useLayoutEffect(() => {
        commits.push(root.getChildrenAsJSX());
      }, [value]);
    }
    const Both = React.memo(({a, b}) => {
      const text = useDeferredValue(a) + useDeferredValue(b);
      useCommitLog(text);
      return text;
    });
    const OnlyA = React.memo(({a}) => {
      const text = useDeferredValue(a);
      useCommitLog(text);
      return text;
    });
    function App() {
      const [a, setA] = useState('A1');
      const [b, setB] = useState('B1');
      setters.a = setA;
      setters.b = setB;
      return (
        <>
          <Both a={a} b={b} />
          <hr />
          <OnlyA a={a} />
        </>
      );
    }
    await actWithoutLog(() => root.render(<App />));
    commits.length = 0;
    await actWithoutLog(() => {
      ReactNoop.flushSync(() => setters.a('A2'));
      // This renders only one of them again, so its value gets another lane.
      ReactNoop.flushSync(() => setters.b('B2'));
    });
    const last = (
      <>
        A2B2
        <hr />
        A2
      </>
    );
    expect(root).toMatchRenderedOutput(last);
    expect(commits).toEqual([last, last]);
  });

  // @gate enableSuspenseList
  it('shows the new value in a list that waits if an update next to it fails', async () => {
    const {SuspenseList} = React;
    const setters = {};
    class ErrorBoundary extends React.Component {
      state = {hasFailed: false};
      static getDerivedStateFromError() {
        return {hasFailed: true};
      }
      render() {
        return this.state.hasFailed ? 'Failed' : this.props.children;
      }
    }
    const Fails = () => {
      const [fails, setFails] = useState(false);
      setters.fails = setFails;
      if (fails) {
        throw new Error('Oops');
      }
      return 'Works';
    };
    const Waits = () => {
      const [waits, setWaits] = useState(false);
      setters.waits = setWaits;
      return <i>{waits ? <AsyncText text="Data" /> : 'No data'}</i>;
    };
    const Value = () => {
      const [value, setValue] = useState(0);
      setters.value = setValue;
      return `${value} and ${useDeferredValue(value)}`;
    };
    const root = ReactNoop.createRoot({onCaughtError() {}});
    await actWithoutLog(() =>
      root.render(
        <>
          <ErrorBoundary>
            <Fails />
          </ErrorBoundary>
          <hr />
          <SuspenseList revealOrder="together">
            <Suspense fallback="Loading">
              <Waits />
            </Suspense>
            <Suspense fallback="Loading">
              <p>
                <Value />
              </p>
            </Suspense>
          </SuspenseList>
        </>,
      ),
    );
    await actWithoutLog(() => {
      // All of these commit before the deferred value has rendered.
      ReactNoop.flushSync(() => setters.value(1));
      ReactNoop.flushSync(() => setters.waits(true));
      ReactNoop.flushSync(() => setters.fails(true));
    });
    expect(root).toMatchRenderedOutput(
      <>
        Failed
        <hr />
        <i hidden={true}>No data</i>
        Loading
        <p>1 and 1</p>
      </>,
    );
  });

  // The nested boundary only gets that far on its own because it tries its final value again
  // itself. The outer one can't show its final value yet.
  it('shows a nested final value while the one around it waits', async () => {
    let setNested;
    function DeferredText({name, value}) {
      const text = useDeferredValue(
        `Final ${name} ${value}`,
        `Initial ${name}`,
      );
      readText(text);
      return text + ' ';
    }
    function App() {
      const [value, _setNested] = useState(1);
      setNested = _setNested;
      return (
        <Suspense fallback="Loading">
          <DeferredText name="A" value={1} />
          <Suspense fallback="Loading B">
            <DeferredText name="B" value={value} />
          </Suspense>
        </Suspense>
      );
    }
    const root = ReactNoop.createRoot();
    await actWithoutLog(() => root.render(<App />));
    await actWithoutLog(() => resolveText('Initial A'));
    await actWithoutLog(() => startTransition(() => setNested(2)));
    expect(root).toMatchRenderedOutput('Initial A Loading B');
    await actWithoutLog(() => resolveText('Final B 2'));
    expect(root).toMatchRenderedOutput('Initial A Final B 2 ');
    await actWithoutLog(() => resolveText('Final A 1'));
    expect(root).toMatchRenderedOutput('Final A 1 Final B 2 ');
  });
});

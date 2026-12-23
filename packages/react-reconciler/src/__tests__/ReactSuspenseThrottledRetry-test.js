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
let Suspense;
let startTransition;
let waitForAll;
let waitFor;
let assertLog;

let textCache;

describe('ReactSuspenseThrottledRetry', () => {
  beforeEach(() => {
    jest.resetModules();

    React = require('react');
    ReactNoop = require('react-noop-renderer');
    Scheduler = require('scheduler');
    Suspense = React.Suspense;
    startTransition = React.startTransition;

    const InternalTestUtils = require('internal-test-utils');
    waitForAll = InternalTestUtils.waitForAll;
    waitFor = InternalTestUtils.waitFor;
    assertLog = InternalTestUtils.assertLog;

    textCache = new Map();
  });

  function resolveText(text) {
    const record = textCache.get(text);
    if (record === undefined) {
      textCache.set(text, {status: 'resolved', value: text});
    } else if (record.status === 'pending') {
      record.status = 'resolved';
      record.resolve();
    }
  }

  function readText(text) {
    let record = textCache.get(text);
    if (record === undefined) {
      let resolve;
      const promise = new Promise(r => (resolve = r));
      record = {status: 'pending', value: promise, resolve};
      textCache.set(text, record);
    }
    if (record.status === 'pending') {
      Scheduler.log(`Suspend! [${text}]`);
      throw record.value;
    }
    return text;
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

  let setOtherText;
  function Other({readMore}) {
    const [text, setText] = React.useState('O1');
    setOtherText = setText;
    readText(text);
    if (readMore && text !== 'O1') {
      readText(text + ' (more)');
    }
    Scheduler.log(text);
    return text;
  }

  function App({readMore}) {
    return (
      <>
        <Suspense fallback={<Text text="Loading A..." />}>
          <AsyncText text="A" />
        </Suspense>
        <Suspense fallback={<Text text="Loading other..." />}>
          <Other readMore={readMore} />
        </Suspense>
      </>
    );
  }

  async function renderUntilRetryIsThrottled(readMore) {
    resolveText('O1');
    const root = ReactNoop.createRoot();
    React.startTransition(() => {
      root.render(<App readMore={readMore} />);
    });
    await waitForAll([
      'Suspend! [A]',
      'Loading A...',
      'O1',
      // Pre-warm the suspended content
      'Suspend! [A]',
    ]);
    expect(root).toMatchRenderedOutput('Loading A...O1');

    // Start an unrelated transition that suspends. It stays on the old
    // content because it's a transition.
    startTransition(() => setOtherText('O2'));
    await waitForAll([
      'Suspend! [O2]',
      'Loading other...',
      // Pre-warm the suspended content
      'Suspend! [A]',
    ]);
    expect(root).toMatchRenderedOutput('Loading A...O1');

    // Resolve A. The transition gets another try, too, and suspends again.
    // Then the retry for A renders, but the commit is throttled, so the
    // fallback stays on screen.
    resolveText('A');
    await waitForAll(['Suspend! [O2]', 'Loading other...', 'A']);
    expect(root).toMatchRenderedOutput('Loading A...O1');

    return root;
  }

  // @gate alwaysThrottleRetries
  it('commits a throttled retry after an unrelated transition interrupts it and commits', async () => {
    const root = await renderUntilRetryIsThrottled(false);

    // Resolve the transition's data. Rendering it throws away the throttled
    // retry's finished work.
    resolveText('O2');
    await waitForAll([
      'O2',
      // The retry continues what had finished.
    ]);

    jest.advanceTimersByTime(5000);
    await waitForAll([]);
    expect(root).toMatchRenderedOutput('AO2');
  });

  // @gate alwaysThrottleRetries
  it('commits a throttled retry after an unrelated transition interrupts it and suspends again', async () => {
    const root = await renderUntilRetryIsThrottled(true);

    // Resolve the transition's first piece of data. Rendering it throws away
    // the throttled retry's finished work, then suspends on more data and
    // doesn't commit. The retry still needs to render again, even though
    // nothing will ping it, since its data already resolved.
    resolveText('O2');
    await waitForAll(['Suspend! [O2 (more)]', 'Loading other...']);
    expect(root).toMatchRenderedOutput('Loading A...O1');

    // The retry is throttled again. Once the throttle expires, it commits,
    // even though the unrelated transition is still suspended.
    jest.advanceTimersByTime(5000);
    await waitForAll(['Suspend! [O2 (more)]', 'Loading other...']);
    expect(root).toMatchRenderedOutput('AO1');

    resolveText('O2 (more)');
    await waitForAll(['O2']);
    expect(root).toMatchRenderedOutput('AO2');
  });

  // @gate alwaysThrottleRetries
  it('commits a throttled retry that is interrupted after another root renders', async () => {
    const root = await renderUntilRetryIsThrottled(true);

    // Another root renders while the retry waits for the throttle.
    const otherRoot = ReactNoop.createRoot();
    otherRoot.render(<Text text="Other root" />);
    await waitForAll(['Other root']);
    expect(otherRoot).toMatchRenderedOutput('Other root');

    // Resolve the transition's first piece of data. Rendering it throws away
    // the throttled retry's finished work, then suspends on more data and
    // doesn't commit. The retry still needs to render again.
    resolveText('O2');
    await waitForAll(['Suspend! [O2 (more)]', 'Loading other...']);
    expect(root).toMatchRenderedOutput('Loading A...O1');

    jest.advanceTimersByTime(5000);
    await waitForAll(['Suspend! [O2 (more)]', 'Loading other...']);
    expect(root).toMatchRenderedOutput('AO1');
  });

  // @gate alwaysThrottleRetries
  it('commits a throttled retry after it gives way to an unrelated transition that suspends again', async () => {
    resolveText('O1');
    const root = ReactNoop.createRoot();
    React.startTransition(() => {
      root.render(<App readMore={true} />);
    });
    await waitForAll([
      'Suspend! [A]',
      'Loading A...',
      'O1',
      // Pre-warm the suspended content
      'Suspend! [A]',
    ]);
    expect(root).toMatchRenderedOutput('Loading A...O1');

    // Start an unrelated transition that suspends. It stays on the old
    // content because it's a transition.
    startTransition(() => setOtherText('O2'));
    await waitForAll([
      'Suspend! [O2]',
      'Loading other...',
      // Pre-warm the suspended content
      'Suspend! [A]',
    ]);
    expect(root).toMatchRenderedOutput('Loading A...O1');

    // Resolve A. The transition gets another try, too, and suspends again.
    // Then the retry for A starts to render.
    resolveText('A');
    await waitFor(['Suspend! [O2]', 'Loading other...', 'A']);

    // Before the retry finishes, resolve the transition's first piece of
    // data. This pings the transition.
    resolveText('O2');

    // The retry finishes. Its commit is throttled, and there is other work
    // to do, so React moves on to the transition without scheduling a
    // timeout for the retry. The transition suspends on more data and doesn't
    // commit. The retry still needs to render again, even though nothing
    // will ping it, since its data already resolved.
    await waitForAll(['Suspend! [O2 (more)]', 'Loading other...']);
    expect(root).toMatchRenderedOutput('Loading A...O1');

    // The retry is throttled again. Once the throttle expires, it commits,
    // even though the unrelated transition is still suspended.
    jest.advanceTimersByTime(5000);
    await waitForAll(['Suspend! [O2 (more)]', 'Loading other...']);
    expect(root).toMatchRenderedOutput('AO1');

    resolveText('O2 (more)');
    await waitForAll(['O2']);
    expect(root).toMatchRenderedOutput('AO2');
  });

  // An idle render, like for hidden content, waits for all others. So if one of them waits
  // for the throttle, hidden content requests its data late.
  it.each([false, true])(
    'does not hold back hidden content for a boundary in it (arrived: %s)',
    async hasArrived => {
      if (!gate(flags => flags.enableSuspenseThrottleConfig)) {
        // Then all boundaries share one time, also if they show nothing new.
        return;
      }
      let show;
      function Content() {
        const [isShown, setShown] = React.useState(false);
        show = setShown;
        return (
          <Suspense fallback="Loading A...">
            {isShown && <AsyncText text="A" />}
          </Suspense>
        );
      }
      let hide;
      function Tab() {
        const [isHidden, setHidden] = React.useState(false);
        hide = setHidden;
        return (
          <React.Activity mode={isHidden ? 'hidden' : 'visible'}>
            <Content />
            {isHidden && (
              <Suspense fallback="Loading B...">
                <AsyncText text="B" />
              </Suspense>
            )}
          </React.Activity>
        );
      }
      const root = ReactNoop.createRoot();
      root.render(<Tab />);
      await waitForAll([]);
      ReactNoop.flushSync(() => show(true));
      assertLog(['Suspend! [A]']);
      await waitForAll(['Suspend! [A]']);
      if (hasArrived) {
        resolveText('A');
        // It's ready, but the fallback has only just appeared.
        await waitForAll(['A']);
        expect(root).toMatchRenderedOutput('Loading A...');
      }

      ReactNoop.flushSync(() => hide(true));
      assertLog([]);
      // No time passes.
      await waitForAll([hasArrived ? 'A' : 'Suspend! [A]', 'Suspend! [B]']);
    },
  );

  it.each([true, false])(
    'still waits to show a boundary if one next to it is hidden (before it: %s)',
    async isBefore => {
      if (!gate(flags => flags.enableSuspenseThrottleConfig)) {
        // Then all boundaries share one time.
        return;
      }
      let hide;
      const load = [];
      function Content({text}) {
        const [isShown, setShown] = React.useState(false);
        load.push(setShown);
        return (
          <Suspense fallback={`Loading ${text}...`}>
            {isShown && <AsyncText text={text} />}
          </Suspense>
        );
      }
      function Tab() {
        const [isHidden, setHidden] = React.useState(false);
        hide = setHidden;
        return (
          <React.Activity mode={isHidden ? 'hidden' : 'visible'}>
            <span>
              <Content text="A" />
            </span>
          </React.Activity>
        );
      }
      const root = ReactNoop.createRoot();
      root.render(
        <>
          {isBefore && <Tab key="tab" />}
          <Content text="B" />
          {!isBefore && <Tab key="tab" />}
        </>,
      );
      await waitForAll([]);
      ReactNoop.flushSync(() => load.forEach(show => show(true)));
      Scheduler.unstable_flushAllWithoutAsserting();
      Scheduler.unstable_clearLog();
      resolveText('A');
      resolveText('B');
      await null;
      await waitForAll(isBefore ? ['A', 'B'] : ['B', 'A']);

      ReactNoop.flushSync(() => hide(true));
      Scheduler.unstable_clearLog();
      await null;
      Scheduler.unstable_flushAllWithoutAsserting();
      Scheduler.unstable_clearLog();
      const getText = () => {
        const text = JSON.stringify(root.getChildrenAsJSX());
        return text.includes('Loading B...') ? 'waits' : 'shown';
      };
      expect(getText()).toBe('waits');
      jest.advanceTimersByTime(1000);
      Scheduler.unstable_advanceTime(1000);
      await null;
      Scheduler.unstable_flushAllWithoutAsserting();
      Scheduler.unstable_clearLog();
      expect(getText()).toBe('shown');
    },
  );

  it('still waits to show a row whose data arrives while its render is paused', async () => {
    if (!gate(flags => flags.enableSuspenseThrottleConfig)) {
      // Then all boundaries share one time.
      return;
    }
    const {SuspenseList} = React;
    const promises = new Map();
    const load = text => {
      if (!promises.has(text)) {
        let resolve;
        const promise = new Promise(r => (resolve = r));
        promises.set(text, {promise, resolve});
      }
      return promises.get(text);
    };
    const Data = ({text}) => React.use(load(text).promise);
    let setIsShown;
    function Page() {
      const [isShown, _setIsShown] = React.useState(false);
      setIsShown = _setIsShown;
      return (
        <Suspense fallback="Loading page...">
          <Suspense fallback="Loading A...">
            {isShown && (
              <Suspense fallback="Loading B...">
                <Data text="B" />
              </Suspense>
            )}
            <Data text="A" />
          </Suspense>
          <SuspenseList revealOrder="forwards" tail="hidden">
            <SuspenseList key="rows" revealOrder="forwards" tail="hidden">
              <Suspense key="row" fallback="Loading row...">
                <Data text="Row" />
              </Suspense>
              <span key="last" />
            </SuspenseList>
            <Data key="next" text="Next" />
          </SuspenseList>
        </Suspense>
      );
    }
    const flush = async () => {
      for (let i = 0; i < 4; i++) {
        // Promises that wait for other promises.
        for (let j = 0; j < 10; j++) {
          await null;
        }
        Scheduler.unstable_flushAllWithoutAsserting();
        Scheduler.unstable_clearLog();
      }
    };
    const root = ReactNoop.createRoot();
    root.render(<Page />);
    await flush();
    expect(root).toMatchRenderedOutput('Loading A...');
    startTransition(() => setIsShown(true));
    await flush();

    // No time has passed since the fallback appeared.
    load('Row').resolve('Row');
    load('Next').resolve('Next');
    await flush();
    expect(root).toMatchRenderedOutput('Loading A...');

    Scheduler.unstable_advanceTime(1000);
    jest.advanceTimersByTime(1000);
    await flush();
    expect(root).toMatchRenderedOutput(
      <>
        {'Loading A...'}
        {'Row'}
        <span />
        Next
      </>,
    );
  });
});

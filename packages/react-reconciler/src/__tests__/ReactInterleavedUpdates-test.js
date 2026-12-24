let React;
let ReactNoop;
let Scheduler;
let startTransition;
let useState;
let useEffect;
let act;
let assertLog;
let waitFor;
let waitForPaint;

describe('ReactInterleavedUpdates', () => {
  beforeEach(() => {
    jest.resetModules();

    React = require('react');
    ReactNoop = require('react-noop-renderer');
    Scheduler = require('scheduler');
    act = require('internal-test-utils').act;
    startTransition = React.startTransition;
    useState = React.useState;
    useEffect = React.useEffect;

    const InternalTestUtils = require('internal-test-utils');
    assertLog = InternalTestUtils.assertLog;
    waitFor = InternalTestUtils.waitFor;
    waitForPaint = InternalTestUtils.waitForPaint;
  });

  function Text({text}) {
    Scheduler.log(text);
    return text;
  }

  it('keeps updates in order when other roots flush at a higher priority', async () => {
    const a = ReactNoop.createRoot();
    const b = ReactNoop.createRoot();
    const c = ReactNoop.createRoot();
    const set = {};
    function Log({name}) {
      const [text, setText] = useState(name);
      set[name] = setText;
      return text;
    }
    await act(() => {
      a.render(<Log name="A" />);
      b.render(<Log name="B" />);
      c.render(<Log name="C" />);
    });

    await act(async () => {
      startTransition(() => {
        set.A(text => text + '1');
        set.B(text => text + '1');
        set.A(text => text + '2');
        set.C(text => text + '1');
        set.B(text => text + '2');
      });

      // Flush the last root first, leaving both other queues pending.
      ReactNoop.flushSync(() => set.C(text => text + '!'));
      expect(a).toMatchRenderedOutput('A');
      expect(b).toMatchRenderedOutput('B');
      expect(c).toMatchRenderedOutput('C!');

      // Append to queues that were skipped by the first flush.
      ReactNoop.flushSync(() => {
        set.B(text => text + '!');
        set.A(text => text + '!');
      });
      expect(a).toMatchRenderedOutput('A!');
      expect(b).toMatchRenderedOutput('B!');
    });
    expect(a).toMatchRenderedOutput('A12!');
    expect(b).toMatchRenderedOutput('B12!');
    expect(c).toMatchRenderedOutput('C1!');
  });

  it('keeps root renders queued around an update to a detached component', async () => {
    const a = ReactNoop.createRoot();
    const b = ReactNoop.createRoot();
    const c = ReactNoop.createRoot();
    let updateDetached;
    function Child() {
      const [text, setText] = useState('old');
      updateDetached = setText;
      return text;
    }
    await act(() => c.render(<Child />));
    await act(() => c.render(null));

    await act(() => {
      a.render('A1');
      b.render('B1');
      updateDetached('detached');
      a.render('A2');
      c.render('C1');
      b.render('B2');
    });
    expect(a).toMatchRenderedOutput('A2');
    expect(b).toMatchRenderedOutput('B2');
    expect(c).toMatchRenderedOutput('C1');
  });

  it('update during an interleaved event is not processed during the current render', async () => {
    const updaters = [];

    function Child() {
      const [state, setState] = useState(0);
      useEffect(() => {
        updaters.push(setState);
      }, []);
      return <Text text={state} />;
    }

    function updateChildren(value) {
      for (let i = 0; i < updaters.length; i++) {
        const setState = updaters[i];
        setState(value);
      }
    }

    const root = ReactNoop.createRoot();

    await act(() => {
      root.render(
        <>
          <Child />
          <Child />
          <Child />
        </>,
      );
    });
    assertLog([0, 0, 0]);
    expect(root).toMatchRenderedOutput('000');

    await act(async () => {
      React.startTransition(() => {
        updateChildren(1);
      });
      // Partially render the children. Only the first one.
      await waitFor([1]);

      // In an interleaved event, schedule an update on each of the children.
      // Including the two that haven't rendered yet.
      React.startTransition(() => {
        updateChildren(2);
      });

      // They replace the ones that are rendering, so it continues with both.
      await waitForPaint([2, 2, 2]);
    });
    // The interleaved updates flush in a separate render.
    assertLog([]);
    expect(root).toMatchRenderedOutput('222');
  });

  it('regression for #24350: does not add to main update queue until interleaved update queue has been cleared', async () => {
    let setStep;
    function App() {
      const [step, _setState] = useState(0);
      setStep = _setState;
      return (
        <>
          <Text text={'A' + step} />
          <Text text={'B' + step} />
          <Text text={'C' + step} />
        </>
      );
    }

    const root = ReactNoop.createRoot();
    await act(() => {
      root.render(<App />);
    });
    assertLog(['A0', 'B0', 'C0']);
    expect(root).toMatchRenderedOutput('A0B0C0');

    await act(async () => {
      // Start the render phase.
      startTransition(() => {
        setStep(1);
      });
      await waitFor(['A1', 'B1']);

      // Schedule an interleaved update. This gets placed on a special queue.
      startTransition(() => {
        setStep(2);
      });

      // Finish rendering the first update.
      await waitForPaint(['A2', 'B2', 'C2']);

      // Schedule another update. (In the regression case, this was treated
      // as a normal, non-interleaved update and it was inserted into the queue
      // before the interleaved one was processed.)
      startTransition(() => {
        setStep(3);
      });
    });
    // The last update should win.
    assertLog(['A3', 'B3', 'C3']);
    expect(root).toMatchRenderedOutput('A3B3C3');
  });
});

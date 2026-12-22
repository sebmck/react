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
let waitFor;
let waitForAll;

// A paused render can continue with other updates than it started with. What it
// has finished is kept, unless one of the updates that are different is for it.
describe('ReactResumingLanes', () => {
  beforeEach(() => {
    jest.resetModules();
    React = require('react');
    ReactNoop = require('react-noop-renderer');
    Scheduler = require('scheduler');
    const InternalTestUtils = require('internal-test-utils');
    act = InternalTestUtils.act;
    assertLog = InternalTestUtils.assertLog;
    waitFor = InternalTestUtils.waitFor;
    waitForAll = InternalTestUtils.waitForAll;
  });

  function getText(root) {
    const toText = node =>
      node === null || typeof node !== 'object'
        ? String(node)
        : Array.isArray(node)
          ? node.map(toText).join(' ')
          : toText(node.props.children);
    return toText(root.getChildrenAsJSX());
  }

  function clearLog() {
    Scheduler.unstable_clearLog();
  }

  it('keeps what a deferred value has rendered while someone types', async () => {
    let setQuery;
    const Row = React.memo(function Row({index}) {
      Scheduler.log('Row ' + index);
      return <i>{index}</i>;
    });
    function List({query}) {
      return (
        <ul>
          <b>{query}</b>
          {Array.from({length: 12}, (_, index) => (
            <Row key={index} index={index} />
          ))}
        </ul>
      );
    }
    const MemoList = React.memo(List);
    function App() {
      const [query, _setQuery] = React.useState('');
      setQuery = _setQuery;
      const deferred = React.useDeferredValue(query);
      return (
        <>
          <b>{query}</b>
          {deferred === '' ? null : <MemoList query={deferred} />}
        </>
      );
    }
    const root = ReactNoop.createRoot();
    await act(() => root.render(<App />));
    ReactNoop.flushSync(() => setQuery('a'));
    const text = 'abcde';
    for (let i = 2; i <= text.length; i++) {
      await waitFor([`Row ${2 * i - 4}`, `Row ${2 * i - 3}`]);
      ReactNoop.flushSync(() => setQuery(text.slice(0, i)));
      expect(root.getChildrenAsJSX()).toEqual(<b>{text.slice(0, i)}</b>);
    }
    await waitForAll(Array.from({length: 4}, (_, i) => 'Row ' + (i + 8)));
    expect(getText(root)).toBe('abcde abcde 0 1 2 3 4 5 6 7 8 9 10 11');
  });

  it('does not finish a transition after a newer one replaced it', async () => {
    let setTab;
    const Row = React.memo(function Row({index}) {
      Scheduler.log('Row ' + index);
      return <i>{index}</i>;
    });
    function App() {
      const [tab, _setTab] = React.useState('home');
      setTab = _setTab;
      React.useLayoutEffect(() => {
        Scheduler.log('Commit ' + tab);
      }, [tab]);
      return (
        <section>
          <b>{tab}</b>
          {tab === 'home'
            ? null
            : Array.from({length: 6}, (_, index) => (
                <Row key={index} index={index} />
              ))}
        </section>
      );
    }
    const root = ReactNoop.createRoot();
    await act(() => root.render(<App />));
    assertLog(['Commit home']);
    React.startTransition(() => setTab('posts'));
    await waitFor(['Row 0', 'Row 1']);
    React.startTransition(() => setTab('contact'));
    await waitForAll(['Row 2', 'Row 3', 'Row 4', 'Row 5', 'Commit contact']);
    expect(getText(root)).toBe('contact 0 1 2 3 4 5');
  });

  it('shows the newest of many transitions, with the right content', async () => {
    let setTab;
    const Row = React.memo(function Row({index, tab}) {
      Scheduler.log('Row ' + index);
      return <i>{tab + index}</i>;
    });
    function App() {
      const [tab, _setTab] = React.useState('home');
      setTab = _setTab;
      return (
        <section>
          <b>{tab}</b>
          {Array.from({length: 6}, (_, index) => (
            <Row key={index} index={index} tab={index % 2 === 0 ? tab : '-'} />
          ))}
        </section>
      );
    }
    const root = ReactNoop.createRoot();
    await act(() => root.render(<App />));
    clearLog();
    for (let i = 0; i < 4; i++) {
      React.startTransition(() => setTab('tab' + i));
      await Scheduler.unstable_flushNumberOfYields(1);
      clearLog();
    }
    await act(() => {});
    clearLog();
    expect(getText(root)).toBe('tab3 tab30 -1 tab32 -3 tab34 -5');
  });

  it('shows results in between while something keeps updating in transitions', async () => {
    let setValue;
    function Bar({value, index}) {
      Scheduler.log('Bar ' + index);
      return value;
    }
    function App() {
      const [value, _setValue] = React.useState(0);
      setValue = _setValue;
      React.useLayoutEffect(() => {
        Scheduler.log('Commit ' + value);
      }, [value]);
      return Array.from({length: 4}, (_, index) => (
        <Bar key={index} index={index} value={value} />
      ));
    }
    const root = ReactNoop.createRoot();
    await act(() => root.render(<App />));
    clearLog();
    // Like a slider. There's always another update before all bars have rendered.
    const shown = [];
    for (let i = 1; i <= 12; i++) {
      React.startTransition(() => setValue(i));
      for (let k = 0; k < 2; k++) {
        await Scheduler.unstable_flushNumberOfYields(1);
        shown.push(
          ...Scheduler.unstable_clearLog().filter(entry =>
            entry.startsWith('Commit'),
          ),
        );
      }
    }
    // It doesn't have to be all of them, but it can't wait until the last one.
    expect(shown.length).toBeGreaterThanOrEqual(3);
    await act(() => {});
    clearLog();
    expect(getText(root)).toBe('12121212');
  });

  it('finishes a transition that has waited for too long', async () => {
    let setTab;
    function Row({index}) {
      Scheduler.log('Row ' + index);
      return index;
    }
    function App() {
      const [tab, _setTab] = React.useState(0);
      setTab = _setTab;
      React.useLayoutEffect(() => {
        Scheduler.log('Commit ' + tab);
      }, [tab]);
      return (
        <>
          <Row index={tab + 'a'} />
          <Row index={tab + 'b'} />
        </>
      );
    }
    const root = ReactNoop.createRoot();
    await act(() => root.render(<App />));
    clearLog();
    React.startTransition(() => setTab(1));
    await waitFor(['Row 1a']);
    Scheduler.unstable_advanceTime(10000);
    React.startTransition(() => setTab(2));
    await waitForAll(['Row 1b', 'Commit 1', 'Row 2a', 'Row 2b', 'Commit 2']);
  });

  it('includes an update that a paused render had skipped', async () => {
    let setFirst;
    let setSecond;
    let setShared;
    const First = React.memo(function First() {
      const [count, setCount] = React.useState(0);
      setFirst = setCount;
      Scheduler.log('First ' + count);
      return count;
    });
    const Second = React.memo(function Second() {
      const [count, setCount] = React.useState(0);
      setSecond = setCount;
      Scheduler.log('Second ' + count);
      return count;
    });
    function Shared() {
      const [text, setText] = React.useState('');
      setShared = setText;
      Scheduler.log('Shared ' + text);
      return text;
    }
    const root = ReactNoop.createRoot();
    await act(() =>
      root.render(
        <>
          <First />
          <Second />
          <Shared />
        </>,
      ),
    );
    clearLog();
    React.startTransition(() => {
      setFirst(1);
      setShared('a');
    });
    await waitFor(['First 1']);
    React.startTransition(() => {
      setSecond(1);
      setFirst(n => n + 10);
      setShared(text => text + 'b');
    });
    await act(() => {});
    clearLog();
    expect(root).toMatchRenderedOutput('111ab');
  });

  describe('if an update goes directly to a component deep in the tree', () => {
    let resolves;
    let setCount;
    let setOtherCount;

    beforeEach(() => {
      resolves = [];
    });

    function Counter() {
      const [count, _setCount] = React.useState('');
      const [otherCount, _setOtherCount] = React.useState('');
      setCount = _setCount;
      setOtherCount = _setOtherCount;
      return <b>{count + otherCount}</b>;
    }

    // Once it has an update, it can't do without a fiber.
    const setProfilers = [];
    function OptionalProfiler({index}) {
      const [hasProfiler, setProfiler] = React.useState(false);
      setProfilers[index] = setProfiler;
      return hasProfiler ? (
        <React.Profiler id="profiler" onRender={() => {}}>
          text
        </React.Profiler>
      ) : null;
    }

    const suspends = [];
    function Data({index}) {
      const [promises, setPromises] = React.useState([]);
      suspends[index] = count =>
        setPromises(
          Array.from(
            {length: count},
            () => new Promise(resolve => resolves.push(resolve)),
          ),
        );
      promises.forEach(React.use);
      return null;
    }

    it('continues with the state that another update committed', async () => {
      const Page = React.memo(() => (
        <>
          <div>
            <p>
              <Counter />
            </p>
          </div>
          <Data index={0} />
          <Data index={1} />
        </>
      ));
      const root = ReactNoop.createRoot();
      await act(() => root.render(<Page />));
      React.startTransition(() => {
        setCount('a');
        suspends[0](2);
      });
      await waitForAll([]);
      React.startTransition(() => {
        setOtherCount('b');
        suspends[1](1);
      });
      await waitForAll([]);
      // The first one renders again after the update of the second one was made.
      await act(() => resolves[0]());
      expect(getText(root)).toBe('');
      await act(() => resolves[2]());
      expect(getText(root)).toBe('b');
      await act(() => resolves[1]());
      expect(getText(root)).toBe('ab');
    });

    it('continues if an urgent update did not need a fiber for it', async () => {
      const Page = React.memo(() => (
        <>
          <div>
            <p>
              <OptionalProfiler index={0} />
              <Counter />
            </p>
            <p>
              <OptionalProfiler index={1} />
            </p>
          </div>
          <Data index={0} />
        </>
      ));
      const root = ReactNoop.createRoot();
      await act(() => root.render(<Page />));
      // The counter has a fiber here, because it comes after something that needs one.
      React.startTransition(() => {
        setProfilers[0](true);
        setCount(count => count + 'a');
        suspends[0](1);
      });
      await waitForAll([]);
      // And here it doesn't, but what's around both of its elements does after all.
      ReactNoop.flushSync(() => {
        setCount(count => count + 'b');
        setProfilers[1](true);
      });
      expect(root).toMatchRenderedOutput(
        <div>
          <p>
            <b>b</b>
          </p>
          <p>text</p>
        </div>,
      );
      await act(() => resolves[0]());
      expect(root).toMatchRenderedOutput(
        <div>
          <p>
            text<b>ab</b>
          </p>
          <p>text</p>
        </div>,
      );
      await act(() => setCount('c'));
      expect(root).toMatchRenderedOutput(
        <div>
          <p>
            text<b>c</b>
          </p>
          <p>text</p>
        </div>,
      );
    });
  });
});

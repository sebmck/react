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
let startTransition;
let useState;

// The text of a search field is often in the same component as the page. So the
// component around a new page renders again while the page is still rendering.
describe('ReactResumingParents', () => {
  let setText;
  let setPage;

  beforeEach(() => {
    jest.resetModules();
    React = require('react');
    ReactNoop = require('react-noop-renderer');
    Scheduler = require('scheduler');
    ({startTransition, useState} = React);
    ({act, assertLog, waitFor, waitForAll} = require('internal-test-utils'));
  });

  async function renderApp(renderPage) {
    function App() {
      const [text, _setText] = useState('');
      const [page, _setPage] = useState(0);
      setText = _setText;
      setPage = _setPage;
      return (
        <div>
          <i>{text}</i>
          {page > 0 ? renderPage(page, text) : null}
        </div>
      );
    }
    const root = ReactNoop.createRoot();
    await act(() => root.render(<App />));
    return root;
  }

  function createRow() {
    return React.memo(function Row({row}) {
      Scheduler.log('Row ' + row.id);
      return <b>{row.id}</b>;
    });
  }

  it('keeps the state of a new page, and with it what the page finished', async () => {
    const Row = createRow();
    let setSelected;
    const log = [];
    function Page({name}) {
      Scheduler.log('Page ' + name);
      const [rows] = useState(() => [1, 2, 3, 4].map(id => ({id})));
      const [selected, _setSelected] = useState(0);
      setSelected = _setSelected;
      React.useEffect(() => {
        log.push('effect ' + selected);
        return () => log.push('cleanup ' + selected);
      }, [selected]);
      return (
        <>
          {rows.map(row => (
            <Row key={row.id} row={row} />
          ))}
          <u>{selected}</u>
        </>
      );
    }
    const root = await renderApp(() => <Page name="A" />);
    startTransition(() => setPage(1));
    await waitFor(['Page A', 'Row 1']);
    await waitFor(['Row 2']);
    ReactNoop.flushSync(() => setText('a'));
    await waitFor(['Page A', 'Row 3']);
    ReactNoop.flushSync(() => setText('ab'));
    await waitForAll(['Page A', 'Row 4']);
    expect(log).toEqual(['effect 0']);

    await act(() => setSelected(1));
    assertLog(['Page A']);
    expect(log).toEqual(['effect 0', 'cleanup 0', 'effect 1']);
    expect(root).toMatchRenderedOutput(
      <div>
        <i>ab</i>
        <b>1</b>
        <b>2</b>
        <b>3</b>
        <b>4</b>
        <u>1</u>
      </div>,
    );
  });

  it('begins a new page again if its props changed', async () => {
    const Row = createRow();
    function Page({text}) {
      const [initialText] = useState(text);
      return (
        <>
          <Row row={{id: initialText + 1}} />
          <Row row={{id: initialText + 2}} />
        </>
      );
    }
    const root = await renderApp((page, text) => <Page text={text} />);
    startTransition(() => setPage(1));
    await waitFor(['Row 1']);
    ReactNoop.flushSync(() => setText('a'));
    await waitForAll(['Row a1', 'Row a2']);
    expect(root).toMatchRenderedOutput(
      <div>
        <i>a</i>
        <b>a1</b>
        <b>a2</b>
      </div>,
    );
  });

  it('begins a new page again if a context that it read changed', async () => {
    const Context = React.createContext(null);
    const Row = createRow();
    function Page() {
      const value = React.useContext(Context);
      const [initialValue] = useState(value);
      return (
        <>
          <Row row={{id: initialValue + 1}} />
          <Row row={{id: initialValue + 2}} />
        </>
      );
    }
    await renderApp((page, text) => (
      <Context value={text}>
        <Page />
      </Context>
    ));
    startTransition(() => setPage(1));
    await waitFor(['Row 1']);
    ReactNoop.flushSync(() => setText('a'));
    await waitForAll(['Row a1', 'Row a2']);
  });

  it('calls a new page again, so that it shows what was mutated', async () => {
    const items = ['first'];
    const [row1, row2, row3] = [{id: 1}, {id: 2}, {id: 3}];
    const Row = createRow();
    function Page() {
      const [separator] = useState(',');
      return (
        <>
          <u>{items.join(separator)}</u>
          <Row row={row1} />
          <Row row={row2} />
          <Row row={row3} />
        </>
      );
    }
    const root = await renderApp(() => <Page />);
    startTransition(() => setPage(1));
    await waitFor(['Row 1']);
    await waitFor(['Row 2']);
    items.push('second');
    ReactNoop.flushSync(() => setText('a'));
    await waitForAll(['Row 3']);
    expect(root).toMatchRenderedOutput(
      <div>
        <i>a</i>
        <u>first,second</u>
        <b>1</b>
        <b>2</b>
        <b>3</b>
      </div>,
    );
  });

  it.each(['fewer', 'more'])(
    'can have %s hooks when a new page is called again',
    async kind => {
      const hasFewer = kind === 'fewer';
      const [row1, row2, row3] = [{id: 1}, {id: 2}, {id: 3}];
      const Row = createRow();
      let isReady = false;
      let setCount;
      function Page() {
        const [count, _setCount] = useState(0);
        setCount = _setCount;
        let label = 'loading';
        if (isReady && hasFewer) {
          label = 'ready';
        } else if (isReady || hasFewer) {
          // It only changed before the page was on the screen, so this is fine.
          [label] = useState('ready');
        }
        return (
          <>
            <u>{label + count}</u>
            <Row row={row1} />
            <Row row={row2} />
            <Row row={row3} />
          </>
        );
      }
      const root = await renderApp(() => <Page />);
      startTransition(() => setPage(1));
      await waitFor(['Row 1']);
      await waitFor(['Row 2']);
      isReady = true;
      ReactNoop.flushSync(() => setText('a'));
      await waitForAll(['Row 3']);
      await act(() => setCount(1));
      expect(root).toMatchRenderedOutput(
        <div>
          <i>a</i>
          <u>ready1</u>
          <b>1</b>
          <b>2</b>
          <b>3</b>
        </div>,
      );
    },
  );

  it('runs the action that a new page had when it was called again', async () => {
    const [row1, row2, row3] = [{id: 1}, {id: 2}, {id: 3}];
    const Row = createRow();
    let version = 'old';
    let dispatch;
    function Page() {
      const currentVersion = version;
      const [result, _dispatch] = React.useActionState(
        () => currentVersion,
        'none',
      );
      dispatch = _dispatch;
      return (
        <>
          <u>{result}</u>
          <Row row={row1} />
          <Row row={row2} />
          <Row row={row3} />
        </>
      );
    }
    const root = await renderApp(() => <Page />);
    startTransition(() => setPage(1));
    await waitFor(['Row 1']);
    await waitFor(['Row 2']);
    version = 'new';
    ReactNoop.flushSync(() => setText('a'));
    await waitForAll(['Row 3']);
    await act(() => startTransition(() => dispatch()));
    expect(root).toMatchRenderedOutput(
      <div>
        <i>a</i>
        <u>new</u>
        <b>1</b>
        <b>2</b>
        <b>3</b>
      </div>,
    );
  });

  it('notices a store that changed after a new page that waits was called again', async () => {
    let value = 'old';
    // Nothing is subscribed before it's on the screen, so only React can notice.
    const subscribe = () => () => {};
    const seen = [];
    function Reader() {
      const current = React.useSyncExternalStore(subscribe, () => value);
      React.useLayoutEffect(() => {
        seen.push(current);
      });
      return <u>{current}</u>;
    }
    let resolve;
    const promise = new Promise(_resolve => {
      resolve = _resolve;
    });
    function Data() {
      return React.use(promise);
    }
    const root = await renderApp(() => (
      <React.Suspense fallback="Loading">
        <Reader />
        <Data />
      </React.Suspense>
    ));
    await act(() => setPage(1));
    await act(() => ReactNoop.flushSync(() => setText('a')));
    value = 'new';
    await act(() => resolve('data'));
    expect(root).toMatchRenderedOutput(
      <div>
        <i>a</i>
        <u>new</u>data
      </div>,
    );
    expect(seen).toEqual(['new']);
  });
});

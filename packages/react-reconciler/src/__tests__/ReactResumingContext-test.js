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
let startTransition;
let useState;

// Every router has a context that changes in the transition that opens a page.
describe('ReactResumingContext', () => {
  beforeEach(() => {
    jest.resetModules();
    React = require('react');
    ReactNoop = require('react-noop-renderer');
    Scheduler = require('scheduler');
    startTransition = React.startTransition;
    useState = React.useState;
    const InternalTestUtils = require('internal-test-utils');
    act = InternalTestUtils.act;
    assertLog = InternalTestUtils.assertLog;
    waitFor = InternalTestUtils.waitFor;
  });

  // Opens a page with four rows in a transition, and types into an input after two.
  async function openPageWhileTyping(renderApp) {
    let setText;
    function Input() {
      const [text, _setText] = useState('');
      setText = _setText;
      return <i>{text}</i>;
    }
    const Row = React.memo(function Row({row}) {
      Scheduler.log('Row ' + row.id);
      return <li>{row.id}</li>;
    });
    // If this begins again, it has other rows, and all of them render again.
    function NewPage() {
      const [rows] = useState(() => [1, 2, 3, 4].map(id => ({id})));
      return rows.map(row => <Row key={row.id} row={row} />);
    }
    let setPage;
    function App() {
      const [page, _setPage] = useState('old');
      setPage = _setPage;
      return renderApp(page, Input, NewPage);
    }
    const root = ReactNoop.createRoot();
    await act(() => root.render(<App />));
    await act(async () => {
      startTransition(() => setPage('new'));
      await waitFor(['Row 1', 'Row 2']);
      ReactNoop.flushSync(() => setText('typed'));
      assertLog([]);
    });
    // It continues with what's left.
    assertLog(['Row 3', 'Row 4']);
    return JSON.stringify(root.getChildrenAsJSX(), (key, value) =>
      key === '_owner' ? undefined : value,
    );
  }

  it('continues in an element', async () => {
    await openPageWhileTyping((page, Input, NewPage) => (
      <>
        <Input />
        <main>{page === 'new' ? <NewPage /> : null}</main>
      </>
    ));
  });

  it('continues in a component that rendered before the first pause', async () => {
    let Content;
    await openPageWhileTyping((page, Input, NewPage) => {
      Content =
        Content ||
        React.memo(({name}) => (
          <main>
            <section>{name === 'new' ? <NewPage /> : null}</section>
          </main>
        ));
      return (
        <>
          <Input />
          <Content name={page} />
        </>
      );
    });
  });

  it('renders a new component again if a context that it read changed', async () => {
    const Context = React.createContext(0);
    let setValue;
    let setShow;
    function Reader() {
      const value = React.useContext(Context);
      Scheduler.log('Reader ' + value);
      return value;
    }
    function Text({text}) {
      Scheduler.log(text);
      return null;
    }
    function Content() {
      const [show, _setShow] = useState(false);
      setShow = _setShow;
      return (
        <div>
          {show ? (
            <p>
              <Reader />
              <Text text="A" />
              <Text text="B" />
            </p>
          ) : null}
        </div>
      );
    }
    const content = <Content />;
    function App() {
      const [value, _setValue] = useState(0);
      setValue = _setValue;
      return <Context value={value}>{content}</Context>;
    }
    const root = ReactNoop.createRoot();
    await act(() => root.render(<App />));
    startTransition(() => setShow(true));
    await waitFor(['Reader 0', 'A']);
    ReactNoop.flushSync(() => setValue(1));
    await act(() => {});
    assertLog(['Reader 1', 'B']);
    expect(root).toMatchRenderedOutput(
      <div>
        <p>1</p>
      </div>,
    );
  });
});

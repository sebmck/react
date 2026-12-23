/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @emails react-core
 */

'use strict';

let React;
let ReactDOM;
let findDOMNode;
let ReactDOMClient;
let Suspense;
let Scheduler;
let act;
let textCache;
let assertLog;

describe('ReactDOMSuspensePlaceholder', () => {
  let container;

  beforeEach(() => {
    jest.resetModules();
    React = require('react');
    ReactDOM = require('react-dom');
    ReactDOMClient = require('react-dom/client');
    findDOMNode =
      ReactDOM.__DOM_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE
        .findDOMNode;
    Scheduler = require('scheduler');
    act = require('internal-test-utils').act;
    assertLog = require('internal-test-utils').assertLog;
    Suspense = React.Suspense;
    container = document.createElement('div');
    document.body.appendChild(container);

    textCache = new Map();
  });

  afterEach(() => {
    document.body.removeChild(container);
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

  it('hides and unhides timed out DOM elements', async () => {
    function App({text}) {
      return (
        <Suspense fallback={<Text text="Loading..." />}>
          <div>
            <Text text="A" />
          </div>
          <div>
            <AsyncText text={text} />
          </div>
          <div style={{display: 'inline'}}>
            <Text text="C" />
          </div>
        </Suspense>
      );
    }
    // A concurrent root only shows the fallback on mount, so mount the content
    // first and suspend it with an update.
    resolveText('B');
    const root = ReactDOMClient.createRoot(container);
    await act(() => {
      root.render(<App text="B" />);
    });
    // Refs are detached while hidden, so hold on to the DOM nodes.
    const divs = Array.from(container.querySelectorAll('div'));
    expect(divs.length).toBe(3);
    expect(window.getComputedStyle(divs[0]).display).toEqual('block');
    expect(window.getComputedStyle(divs[1]).display).toEqual('block');
    expect(window.getComputedStyle(divs[2]).display).toEqual('inline');
    assertLog(['A', 'B', 'C']);

    await act(() => {
      root.render(<App text="B2" />);
    });
    // The same DOM nodes are hidden, not deleted.
    container.querySelectorAll('div').forEach((div, i) => {
      expect(div).toBe(divs[i]);
    });
    expect(window.getComputedStyle(divs[0]).display).toEqual('none');
    expect(window.getComputedStyle(divs[1]).display).toEqual('none');
    expect(window.getComputedStyle(divs[2]).display).toEqual('none');
    expect(container.textContent).toEqual('ABCLoading...');
    assertLog([
      'A',
      'Suspend! [B2]',
      'Loading...',
      // pre-warming
      'A',
      'Suspend! [B2]',
      'C',
    ]);
    await act(() => {
      resolveText('B2');
    });

    container.querySelectorAll('div').forEach((div, i) => {
      expect(div).toBe(divs[i]);
    });
    expect(window.getComputedStyle(divs[0]).display).toEqual('block');
    expect(window.getComputedStyle(divs[1]).display).toEqual('block');
    // This div's display was set with a prop.
    expect(window.getComputedStyle(divs[2]).display).toEqual('inline');
    expect(container.textContent).toEqual('AB2C');
    assertLog(['A', 'B2', 'C']);
  });

  describe('when the data of a boundary arrives', () => {
    let portal;
    let resolve;
    let root;

    beforeEach(() => {
      portal = document.createElement('div');
      root = ReactDOMClient.createRoot(container);
    });

    function createData() {
      return new Promise(_resolve => {
        resolve = _resolve;
      });
    }

    function Read({data, children}) {
      if (data) {
        React.use(data);
      }
      return children;
    }

    // Reading the first style on a page is slow in some browsers.
    it('does not read the styles of new content', async () => {
      const readStyle = jest.spyOn(HTMLElement.prototype, 'style', 'get');
      const {Activity} = React;
      const data = createData();
      const App = ({count}) => (
        <Suspense fallback="Loading">
          text
          <p>element {count}</p>
          <Suspense fallback="Loading more">
            <b>nested</b>
          </Suspense>
          <Activity>
            <i>visible</i>
          </Activity>
          {ReactDOM.createPortal(<p>portal</p>, portal)}
          <Read data={data} />
        </Suspense>
      );
      await act(() => root.render(<App count={1} />));
      expect(container.innerHTML).toBe('Loading');
      // What it had so far is outdated.
      await act(() => root.render(<App count={2} />));
      expect(container.innerHTML).toBe('Loading');
      await act(() => resolve());
      expect(container.innerHTML).toBe(
        'text<p>element 2</p><b>nested</b><i>visible</i>',
      );
      expect(portal.innerHTML).toBe('<p>portal</p>');
      expect(readStyle).toHaveBeenCalledTimes(0);
    });

    it('shows what was hidden, also next to new content', async () => {
      const {Activity} = React;
      const App = ({data, isMore, isDone}) => (
        <Suspense fallback="Loading">
          text
          <p style={{display: 'flex'}}>flex</p>
          <p style={{display: 'none'}}>none</p>
          <Suspense fallback="Loading more">
            <b>nested</b>
          </Suspense>
          <Activity mode="hidden">
            <i>hidden</i>
          </Activity>
          {ReactDOM.createPortal(<p>portal</p>, portal)}
          {isMore && <u>more</u>}
          {isDone && <s>new</s>}
          <Read data={data} />
        </Suspense>
      );
      const none = 'style="display: none;"';
      const hidden =
        `<p ${none}>flex</p><p ${none}>none</p><b ${none}>nested</b>` +
        `<i ${none}>hidden</i>`;
      await act(() => root.render(<App />));
      expect(container.innerHTML).toBe(
        `text<p style="display: flex;">flex</p><p ${none}>none</p>` +
          `<b>nested</b><i ${none}>hidden</i>`,
      );
      let data = createData();
      await act(() => root.render(<App data={data} />));
      expect(container.innerHTML).toBe(hidden + 'Loading');
      expect(portal.innerHTML).toBe(`<p ${none}>portal</p>`);
      await act(() => root.render(<App data={data} isMore={true} />));
      expect(container.innerHTML).toBe(hidden + 'Loading');
      await act(() => {
        resolve();
        root.render(<App data={data} isMore={true} isDone={true} />);
      });
      const shown =
        `text<p style="display: flex;">flex</p><p ${none}>none</p>` +
        `<b style="">nested</b><i ${none}>hidden</i>`;
      expect(container.innerHTML).toBe(shown + '<u>more</u><s>new</s>');
      expect(portal.innerHTML).toBe('<p style="">portal</p>');

      // The same again.
      data = createData();
      await act(() =>
        root.render(<App data={data} isMore={true} isDone={true} />),
      );
      expect(container.innerHTML).toBe(
        hidden + `<u ${none}>more</u><s ${none}>new</s>Loading`,
      );
      await act(() => resolve());
      expect(container.innerHTML).toBe(
        shown + '<u style="">more</u><s style="">new</s>',
      );
      expect(portal.innerHTML).toBe('<p style="">portal</p>');
    });

    it('stays hidden in a hidden Activity, and shows with it', async () => {
      const {Activity} = React;
      const data = createData();
      const App = ({mode}) => (
        <Activity mode={mode}>
          <Suspense fallback={<i>Loading</i>}>
            <p>element</p>
            <Read data={data} />
          </Suspense>
        </Activity>
      );
      await act(() => root.render(<App mode="visible" />));
      expect(container.innerHTML).toBe('<i>Loading</i>');
      await act(() => root.render(<App mode="hidden" />));
      expect(container.innerHTML).toBe('<i style="display: none;">Loading</i>');
      await act(() => resolve());
      expect(container.innerHTML).toBe('<p style="display: none;">element</p>');
      await act(() => root.render(<App mode="visible" />));
      expect(container.innerHTML).toBe('<p style="">element</p>');
    });
  });

  it('hides and unhides timed out text nodes', async () => {
    function App() {
      return (
        <Suspense fallback={<Text text="Loading..." />}>
          <Text text="A" />
          <AsyncText text="B" />
          <Text text="C" />
        </Suspense>
      );
    }
    const root = ReactDOMClient.createRoot(container);
    await act(() => {
      root.render(<App />);
    });

    expect(container.textContent).toEqual('Loading...');
    assertLog([
      'A',
      'Suspend! [B]',
      'Loading...',
      // pre-warming
      ...[],
      'Suspend! [B]',
      'C',
    ]);
    await act(() => {
      resolveText('B');
    });
    assertLog(['B']);
    expect(container.textContent).toEqual('ABC');
  });

  // Regression test for https://github.com/react/react/issues/14188
  it('can call legacy findDOMNode() in a suspended component commit phase (#2)', async () => {
    let suspendOnce = Promise.resolve();
    function Suspend() {
      if (suspendOnce) {
        const promise = suspendOnce;
        suspendOnce = null;
        throw promise;
      }
      return null;
    }

    const log = [];
    class Child extends React.Component {
      componentDidMount() {
        log.push('cDM');
        findDOMNode(this);
      }

      componentDidUpdate() {
        log.push('cDU');
        findDOMNode(this);
      }

      render() {
        return null;
      }
    }

    function App() {
      return (
        <Suspense fallback="Loading">
          <Suspend />
          <Child />
        </Suspense>
      );
    }

    const root = ReactDOMClient.createRoot(container);
    await act(() => {
      root.render(<App />);
    });

    expect(log).toEqual(['cDM']);
    await act(() => {
      root.render(<App />);
    });

    expect(log).toEqual(['cDM', 'cDU']);
  });
});

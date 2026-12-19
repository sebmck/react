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
let ReactDOMClient;
let Scheduler;
let act;
let useState;

// After React was idle, every node has one fiber instead of two. Things that
// were created before that, and point to a fiber, have to keep working.
describe('ReactDOMSpareFibers', () => {
  let container;

  beforeEach(() => {
    jest.resetModules();
    React = require('react');
    ReactDOM = require('react-dom');
    ReactDOMClient = require('react-dom/client');
    Scheduler = require('scheduler');
    ({useState} = React);
    ({act} = require('internal-test-utils'));
    container = document.createElement('div');
    document.body.appendChild(container);
  });

  afterEach(() => {
    document.body.removeChild(container);
  });

  // Runs everything, including what React does when there's nothing else to do.
  async function actAndIdle(callback) {
    await act(callback);
    Scheduler.unstable_flushAllWithoutAsserting();
  }

  function countSpareFibers(root) {
    let count = 0;
    const nodes = [root._internalRoot.current];
    while (nodes.length > 0) {
      const fiber = nodes.pop();
      if (fiber.alternate !== null) {
        count++;
      }
      for (let child = fiber.child; child !== null; child = child.sibling) {
        expect(child.return).toBe(fiber);
        nodes.push(child);
      }
    }
    return count;
  }

  // @gate enableFreeingSpareFibers
  it('has one fiber for every node after updates', async () => {
    let setCount;
    function App() {
      const [count, _setCount] = useState(0);
      setCount = _setCount;
      return (
        <ul>
          {Array.from({length: 5}, (_, i) => (
            <li key={(i + count) % 5}>{i + count}</li>
          ))}
        </ul>
      );
    }
    const root = ReactDOMClient.createRoot(container);
    await actAndIdle(() => root.render(<App />));
    expect(countSpareFibers(root)).toBe(0);
    // Both an odd and an even number of updates, since either of the two fibers
    // can be the current one.
    for (let count = 1; count <= 4; count++) {
      for (let i = 0; i < count; i++) {
        ReactDOM.flushSync(() => setCount(c => c + 1));
      }
      expect(countSpareFibers(root)).toBeGreaterThan(0);
      await actAndIdle(() => {});
      expect(countSpareFibers(root)).toBe(0);
    }
    expect(container.textContent).toBe('1011121314');
  });

  it('still handles events, refs and updates after being idle', async () => {
    const log = [];
    const ref = React.createRef();
    let forceUpdate;
    class Class extends React.Component {
      state = {count: 0};
      componentDidUpdate(prevProps, prevState) {
        log.push(`${prevState.count}->${this.state.count}`);
      }
      componentWillUnmount() {
        log.push('unmount ' + this.state.count);
      }
      render() {
        forceUpdate = () => this.setState(s => ({count: s.count + 1}));
        return this.state.count;
      }
    }
    function Button() {
      const [clicks, setClicks] = useState(0);
      React.useEffect(() => {
        log.push('effect ' + clicks);
        return () => log.push('cleanup ' + clicks);
      }, [clicks]);
      return (
        <button ref={ref} onClick={() => setClicks(c => c + 1)}>
          {clicks}
        </button>
      );
    }
    let setShow;
    function App() {
      const [show, _setShow] = useState(true);
      setShow = _setShow;
      return show ? (
        <div>
          <Button />
          <Class />
        </div>
      ) : null;
    }
    const root = ReactDOMClient.createRoot(container);
    await actAndIdle(() => root.render(<App />));
    const button = ref.current;
    log.length = 0;
    for (let i = 1; i <= 3; i++) {
      await actAndIdle(() => button.click());
      expect(button.textContent).toBe(String(i));
      await actAndIdle(() => forceUpdate());
      expect(container.textContent).toBe(`${i}${i}`);
      expect(ref.current).toBe(button);
    }
    expect(log).toEqual([
      'cleanup 0',
      'effect 1',
      '0->1',
      'cleanup 1',
      'effect 2',
      '1->2',
      'cleanup 2',
      'effect 3',
      '2->3',
    ]);
    log.length = 0;
    await actAndIdle(() => setShow(false));
    expect(log.sort()).toEqual(['cleanup 3', 'unmount 3']);
    expect(ref.current).toBe(null);
    expect(container.textContent).toBe('');
  });

  it('hears about store changes after being idle', async () => {
    let value = 0;
    const listeners = new Set();
    function App({label}) {
      const current = React.useSyncExternalStore(
        // A new function every time, so that it subscribes in every render.
        listener => {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
        () => value,
      );
      return `${label}${current}`;
    }
    const root = ReactDOMClient.createRoot(container);
    const labels = ['a', 'b', 'c', 'd'];
    for (let i = 0; i < labels.length; i++) {
      const label = labels[i];
      await actAndIdle(() => root.render(<App label={label} />));
      value++;
      await actAndIdle(() => listeners.forEach(listener => listener()));
      expect(container.textContent).toBe(label + value);
    }
    expect(listeners.size).toBe(1);
  });

  it('finds what a fragment contains after being idle', async () => {
    const fragmentRef = React.createRef();
    const childRef = React.createRef();
    let setCount;
    function App() {
      const [count, _setCount] = useState(0);
      setCount = _setCount;
      return (
        <div>
          <b>before</b>
          <React.Fragment ref={fragmentRef}>
            <i ref={childRef}>{count}</i>
          </React.Fragment>
        </div>
      );
    }
    const root = ReactDOMClient.createRoot(container);
    await actAndIdle(() => root.render(<App />));
    for (let count = 1; count <= 3; count++) {
      await actAndIdle(() => setCount(count));
      const position = fragmentRef.current.compareDocumentPosition(
        childRef.current,
      );
      expect(position & Node.DOCUMENT_POSITION_CONTAINED_BY).toBeTruthy();
      if (gate(flags => flags.enableFreeingSpareFibers)) {
        // With two fibers, this can compare one with the other, and is wrong.
        expect(
          fragmentRef.current.compareDocumentPosition(
            container.getElementsByTagName('b')[0],
          ) & Node.DOCUMENT_POSITION_PRECEDING,
        ).toBeTruthy();
      }
    }
  });
});

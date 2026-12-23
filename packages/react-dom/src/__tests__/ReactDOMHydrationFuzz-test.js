/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @emails react-core
 * @jest-environment ./scripts/jest/ReactDOMServerIntegrationEnvironment
 */

'use strict';

// Hydrates random pages while something interrupts it all the time: urgent updates,
// transitions, stores, data that arrives, clicks and the mouse. At the end, each component has
// to be there once, with the latest contexts and stores, its effects have to be mounted once,
// and no click may be missing.
//
// React drops a click on something that can't hydrate, for example because a component next to
// it waits for data. Only those may be missing.
//
// Set SEED to look at one page and what happens to it, or SEEDS to try more.
describe('ReactDOMHydrationFuzz', () => {
  const SEED = +(process.env.SEED || 0);
  const SEEDS = +(process.env.SEEDS || 100);

  let React;
  let ReactDOM;
  let ReactDOMClient;
  let ReactDOMServer;
  let Scheduler;
  let container;

  function setup() {
    jest.resetModules();
    // React schedules its work in microtasks.
    jest.useFakeTimers({doNotFake: ['queueMicrotask']});
    React = require('react');
    ReactDOM = require('react-dom');
    ReactDOMClient = require('react-dom/client');
    ReactDOMServer = require('react-dom/server');
    Scheduler = require('scheduler');
    container = document.createElement('div');
    document.body.appendChild(container);
  }

  // Whole numbers from 0 to n - 1.
  function createRandom(seed) {
    let state = Math.imul(seed, 2654435761) >>> 0;
    const next = n => {
      state ^= state << 13;
      state >>>= 0;
      state ^= state >>> 17;
      state ^= state << 5;
      state >>>= 0;
      return state % n;
    };
    for (let i = 0; i < 5; i++) {
      next(9);
    }
    return next;
  }

  async function waitForMicrotasks() {
    for (let i = 0; i < 4; i++) {
      await null;
    }
  }

  function createTree(random, mode) {
    let id = 0;
    const createNode = depth => {
      const kind = random(10);
      const node = {id: id++, children: []};
      if (depth > 3 || kind < 4) {
        return {
          ...node,
          kind: 'row',
          readsTheme: random(2) === 0,
          readsParent: random(3) === 0,
          readsStore: random(4) === 0,
          isMemo: random(2) === 0,
          waits: mode.waits && random(5) === 0,
          fails: mode.fails && random(6) === 0,
        };
      }
      node.children = Array.from({length: 1 + random(3)}, () =>
        createNode(depth + 1),
      );
      if (kind < 8) {
        node.kind = random(2) === 0 ? 'activity' : 'suspense';
      } else {
        node.kind = kind === 8 ? 'provider' : 'element';
      }
      return node;
    };
    return [createNode(1), createNode(0), createNode(0)];
  }

  // Whether a click on a row has to count. It doesn't if something waits or throws in the same
  // part of the page, because React may have given up on hydrating a boundary around both. And
  // nothing on the page can update while something waits that no Suspense is around. An
  // Activity has no fallback, so it doesn't help.
  function hasToCount(tree, id, isWaiting) {
    const includes = node => node.id === id || node.children.some(includes);
    const waitsWithoutSuspense = node =>
      isWaiting(node) ||
      (node.kind !== 'suspense' && node.children.some(waitsWithoutSuspense));
    const waitsInside = node =>
      isWaiting(node) || node.children.some(waitsInside);
    return !tree.some(
      node =>
        waitsWithoutSuspense(node) || (includes(node) && waitsInside(node)),
    );
  }

  async function runSeed(seed) {
    setup();
    const random = createRandom(seed);
    const mode = {waits: random(3) === 0, fails: random(5) === 0};
    const tree = createTree(random, mode);
    const log = [];
    const errors = [];
    const clicks = new Map();
    const droppedClicks = new Map();
    const effects = new Map();
    const requests = new Map();
    const listeners = new Set();
    const Theme = React.createContext('none');
    const Parent = React.createContext('none');
    let isClient = false;
    let store = 0;
    let theme = 0;
    let frame = 0;
    let setTheme = null;
    let setFrame = null;

    const subscribe = listener => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    };
    const subscribeToNothing = () => () => {};

    function Row({node}) {
      const {id} = node;
      const htmlId = React.useId();
      const [count, setCount] = React.useState(0);
      const themeValue = React.useContext(Theme);
      const parentValue = React.useContext(Parent);
      const storeValue = React.useSyncExternalStore(
        subscribe,
        () => store,
        () => 0,
      );
      const isHydrating = React.useSyncExternalStore(
        subscribeToNothing,
        () => false,
        () => true,
      );
      Scheduler.log(id);
      if (isClient && node.waits) {
        if (!requests.has(id)) {
          let resolve;
          const promise = new Promise(r => (resolve = r));
          requests.set(id, {promise, resolve, isDone: false});
        }
        React.use(requests.get(id).promise);
      }
      if (isClient && node.fails && isHydrating) {
        throw new Error('Only while it hydrates');
      }
      React.useLayoutEffect(() => {
        effects.set(id, (effects.get(id) || 0) + 1);
        return () => effects.set(id, effects.get(id) - 1);
      }, [id]);
      return (
        <button
          id={htmlId}
          data-row={id}
          data-count={count}
          onClick={() => setCount(c => c + 1)}
          onMouseOver={() => {}}>
          {[
            node.readsTheme ? themeValue : '',
            node.readsParent ? parentValue : '',
            node.readsStore ? storeValue : '',
          ].join()}
        </button>
      );
    }
    const MemoRow = React.memo(Row);
    function Provider({node, children}) {
      const value = node.id + React.useContext(Theme);
      Scheduler.log('provider ' + node.id);
      return <Parent value={value}>{children}</Parent>;
    }
    function createElement(node) {
      const {id, kind} = node;
      const children = node.children.map(createElement);
      switch (kind) {
        case 'row': {
          const Component = node.isMemo ? MemoRow : Row;
          return <Component key={id} node={node} />;
        }
        case 'activity':
          return <React.Activity key={id}>{children}</React.Activity>;
        case 'suspense':
          return (
            <React.Suspense key={id} fallback={<u>loading</u>}>
              {children}
            </React.Suspense>
          );
        case 'provider':
          return (
            <Provider key={id} node={node}>
              {children}
            </Provider>
          );
        default:
          return <div key={id}>{children}</div>;
      }
    }
    // The same elements each time, so that updates go around them.
    const elements = tree.map(createElement);
    function Frame() {
      const [value, _setFrame] = React.useState(0);
      React.useLayoutEffect(() => {
        setFrame = _setFrame;
      }, []);
      return <b>{value}</b>;
    }
    function App() {
      const [value, _setTheme] = React.useState('theme0');
      React.useLayoutEffect(() => {
        setTheme = _setTheme;
      }, []);
      return (
        <Theme value={value}>
          <Frame />
          {elements}
        </Theme>
      );
    }

    container.innerHTML = ReactDOMServer.renderToString(<App />);
    Scheduler.unstable_clearLog();
    isClient = true;
    ReactDOMClient.hydrateRoot(container, <App />, {
      onRecoverableError: error => errors.push(error),
    });

    const getRows = () => Array.from(container.querySelectorAll('button'));
    // Nobody can click on what a fallback replaced.
    const isVisible = element =>
      element === container ||
      (element.style.display !== 'none' && isVisible(element.parentNode));
    const pickRow = () => {
      const rows = getRows().filter(isVisible);
      return rows.length > 0 ? rows[random(rows.length)] : null;
    };
    const getCount = row => +row.dataset.count;
    const isWaiting = node =>
      node.fails ||
      (node.waits && !(requests.has(node.id) && requests.get(node.id).isDone));
    const click = async row => {
      const id = +row.dataset.row;
      const before = getCount(row);
      const mustCount = hasToCount(tree, id, isWaiting);
      row.click();
      await waitForMicrotasks();
      if (mustCount || getCount(row) > before) {
        clicks.set(id, (clicks.get(id) || 0) + 1);
      } else {
        // It's dropped, or it counts once what it's in is there.
        droppedClicks.set(id, (droppedClicks.get(id) || 0) + 1);
      }
    };
    const resolveRequest = () => {
      const waiting = Array.from(requests.values()).filter(r => !r.isDone);
      if (waiting.length > 0) {
        const request = waiting[random(waiting.length)];
        request.isDone = true;
        request.resolve();
      }
    };
    const finish = async () => {
      for (let i = 0; i < 12; i++) {
        requests.forEach(request => {
          request.isDone = true;
          request.resolve();
        });
        await waitForMicrotasks();
        Scheduler.unstable_flushAllWithoutAsserting();
        Scheduler.unstable_clearLog();
        Scheduler.unstable_advanceTime(1000);
        jest.advanceTimersByTime(1000);
      }
    };

    let didWait = false;
    const stepCount = 5 + random(60);
    for (let i = 0; i < stepCount; i++) {
      await waitForMicrotasks();
      Scheduler.unstable_clearLog();
      if (!didWait) {
        const count = 1 + random(6);
        log.push('render ' + count);
        Scheduler.unstable_flushNumberOfYields(count);
      } else {
        // The mock never stops in the middle of a task that has expired, but it still tells
        // React to yield. So nothing would happen, forever.
        log.push('finish');
        Scheduler.unstable_flushAllWithoutAsserting();
      }
      Scheduler.unstable_clearLog();
      // All of this takes less time than the most urgent task may wait, except if nothing
      // happens for long.
      didWait = random(12) === 0;
      Scheduler.unstable_advanceTime(didWait ? 5200 : random(4));

      const step = random(12);
      if (step === 0) {
        log.push('data');
        resolveRequest();
      } else if (setTheme === null) {
        // The page around the boundaries isn't hydrated yet.
      } else if (step < 6) {
        log.push('frame');
        ReactDOM.flushSync(() => setFrame(++frame));
      } else if (step < 8) {
        const value = 'theme' + ++theme;
        if (step === 6) {
          log.push('theme in a transition');
          React.startTransition(() => setTheme(value));
        } else {
          log.push('theme');
          ReactDOM.flushSync(() => setTheme(value));
        }
      } else if (step === 8) {
        log.push('store');
        store++;
        ReactDOM.flushSync(() => listeners.forEach(listener => listener()));
      } else {
        const row = pickRow();
        if (row !== null) {
          log.push((step === 9 ? 'mouse over ' : 'click ') + row.dataset.row);
          if (step === 9) {
            row.dispatchEvent(
              new document.defaultView.MouseEvent('mouseover', {
                bubbles: true,
                relatedTarget: document.body,
              }),
            );
          } else {
            await click(row);
          }
        }
      }
      Scheduler.unstable_clearLog();
    }
    await finish();
    // Each of them still belongs to its component.
    const rowsAtEnd = getRows();
    for (let i = 0; i < rowsAtEnd.length; i++) {
      await click(rowsAtEnd[i]);
    }
    await finish();

    const problems = [];
    const check = (node, parentValue) => {
      const {id} = node;
      if (node.kind !== 'row') {
        node.children.forEach(child =>
          check(
            child,
            node.kind === 'provider' ? id + 'theme' + theme : parentValue,
          ),
        );
        return;
      }
      const rows = container.querySelectorAll(`button[data-row="${id}"]`);
      if (rows.length !== 1) {
        problems.push(`${id} is there ${rows.length} times`);
        return;
      }
      const expected = [
        node.readsTheme ? 'theme' + theme : '',
        node.readsParent ? parentValue : '',
        node.readsStore ? store : '',
      ].join();
      if (rows[0].textContent !== expected) {
        problems.push(`${id} shows ${rows[0].textContent}, not ${expected}`);
      }
      const missingClicks = (clicks.get(id) || 0) - getCount(rows[0]);
      if (missingClicks > 0 || -missingClicks > (droppedClicks.get(id) || 0)) {
        problems.push(
          `${id} counted ${getCount(rows[0])} of ${clicks.get(id)} clicks`,
        );
      }
      if (effects.get(id) !== 1) {
        problems.push(
          `the effects of ${id} are there ${effects.get(id)} times`,
        );
      }
    };
    tree.forEach(node => check(node, 'none'));
    if (container.querySelector('u') !== null) {
      problems.push('a fallback is still there');
    }
    if (container.querySelector('b').textContent !== String(frame)) {
      problems.push('the last frame is missing');
    }
    const ids = getRows().map(row => row.id);
    if (new Set(ids).size !== ids.length) {
      problems.push('two rows have the same id');
    }
    document.body.removeChild(container);
    if (problems.length > 0) {
      throw new Error(
        `SEED=${seed}: ${problems.join('; ')}\n${log.join(', ')}\n` +
          JSON.stringify(tree),
      );
    }
  }

  it('shows the same as if nothing had interrupted it', async () => {
    if (SEED !== 0) {
      await runSeed(SEED);
      return;
    }
    for (let seed = 1; seed <= SEEDS; seed++) {
      await runSeed(seed);
    }
  }, 120000);
});

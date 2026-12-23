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

let React;
let ReactDOM;
let ReactDOMClient;
let Scheduler;
let SuspenseList;
let container;

// LIST_FUZZ_SEEDS=2000 runs more apps, and LIST_FUZZ_START says with which to begin.
const SEEDS = parseInt(process.env.LIST_FUZZ_SEEDS, 10) || 60;
const START = parseInt(process.env.LIST_FUZZ_START, 10) || 1;
// In milliseconds. A list stops to render its rows after 500.
const RENDER_TIMES = [0, 0, 0, 10, 60, 200, 300, 700, 700];

// Random lists in lists, whose rows take long, wait for data or stylesheets, are deferred,
// hidden, and are added later. Other updates interrupt them. Once everything is there, each row has
// to be on the page, and nothing may render again and again.
describe('ReactDOMSuspenseListFuzz', () => {
  beforeEach(() => {
    jest.resetModules();
    jest.mock('scheduler', () => require('scheduler/unstable_mock'));
    // Nothing here waits for everything to finish, like act does.
    global.IS_REACT_ACT_ENVIRONMENT = false;
    window.matchMedia = query => ({matches: query === 'all', media: query});
    // The rows are random, so some lists have only one.
    jest.spyOn(console, 'error').mockImplementation(() => {});
    React = require('react');
    ReactDOM = require('react-dom');
    ReactDOMClient = require('react-dom/client');
    Scheduler = require('scheduler');
    SuspenseList = React.SuspenseList;
    container = document.createElement('div');
    document.body.appendChild(container);
  });

  afterEach(() => {
    console.error.mockRestore();
    container.remove();
  });

  function createRandom(seed) {
    let state = seed * 7919 + 17;
    return max => {
      state = (state * 48271) % 2147483647;
      return state % max;
    };
  }

  // Describes the app. `since` is the version from which on something is in it.
  function createTree(random) {
    const has = {
      data: random(3) > 0,
      stylesheets: random(3) === 0,
      deferred: random(3) > 0,
      slowRows: random(4) > 0,
    };
    const versions = random(2) * random(4);
    let nextId = 0;
    let rowsLeft = 4 + random(12);
    const createRow = () => {
      rowsLeft--;
      return {
        kind: 'row',
        id: nextId++,
        since: random(3) === 0 ? random(versions + 1) : 0,
        time: has.slowRows ? RENDER_TIMES[random(RENDER_TIMES.length)] : 0,
        waitsForData: has.data && random(3) === 0,
        hasStylesheet: has.stylesheets && random(3) === 0,
      };
    };
    const createChildren = (depth, count) =>
      Array.from({length: count}, () => createNode(depth));
    const createList = depth => {
      const revealOrder = [
        undefined,
        'forwards',
        'forwards',
        'backwards',
        'together',
        'independent',
        'unstable_legacy-backwards',
      ][random(7)];
      const canHaveTail =
        revealOrder !== 'together' && revealOrder !== 'independent';
      return {
        kind: 'list',
        id: nextId++,
        since: random(5) === 0 ? random(versions + 1) : 0,
        revealOrder,
        tail: canHaveTail
          ? [undefined, 'collapsed', 'hidden', 'visible'][random(4)]
          : undefined,
        children: createChildren(depth, 1 + random(5)),
      };
    };
    const createNode = depth => {
      const kind = random(10);
      if (rowsLeft <= 0 || depth > 6 || kind < 2) {
        return createRow();
      }
      if (kind < 6) {
        return {
          kind: 'boundary',
          id: nextId++,
          since: random(4) === 0 ? random(versions + 1) : 0,
          isDeferred: has.deferred && random(2) === 0,
          children: createChildren(depth + 1, 1 + random(2)),
        };
      }
      if (kind < 9) {
        return createList(depth + 1);
      }
      return {
        kind: ['element', 'shown', 'hidden'][random(3)],
        id: nextId++,
        since: 0,
        children: createChildren(depth + 1, 1 + random(3)),
      };
    };
    return {tree: createList(0), versions, getRowCount: () => nextId};
  }

  // A hidden Activity is shown from one of the versions on, or never.
  function isHidden(node, version) {
    return node.kind === 'hidden' && version <= node.id % 3;
  }

  // Which rows there are, and whether they're hidden.
  function getRows(node, version, isInHidden = false) {
    return node.since > version
      ? []
      : node.kind === 'row'
        ? [[node.id, isInHidden]]
        : node.children.flatMap(child =>
            getRows(child, version, isInHidden || isHidden(node, version)),
          );
  }

  // The data that the rows wait for.
  function createData() {
    const entries = new Map();
    return {
      read(key) {
        if (!entries.has(key)) {
          let resolve;
          const promise = new Promise(r => (resolve = r));
          entries.set(key, {promise, resolve, isResolved: false});
        }
        return React.use(entries.get(key).promise);
      },
      resolve(pick) {
        const waiting = Array.from(entries.values()).filter(
          entry => !entry.isResolved,
        );
        const picked = pick === null ? waiting : waiting.slice(pick, pick + 1);
        picked.forEach(entry => {
          entry.isResolved = true;
          entry.resolve();
        });
      },
    };
  }

  function createApp(seed, tree, data, onRender) {
    const Version = React.createContext(0);
    const setters = {};
    function Row({node}) {
      const version = React.useContext(Version);
      onRender();
      Scheduler.unstable_advanceTime(node.time);
      if (node.waitsForData) {
        data.read(node.id + ' in version ' + version);
      }
      return (
        <b data-id={node.id}>
          {version}
          {node.hasStylesheet ? (
            <link
              rel="stylesheet"
              href={`${seed}-${node.id}`}
              precedence="default"
            />
          ) : null}
        </b>
      );
    }
    function Fallback() {
      onRender();
      return <u />;
    }
    function createElements(node, version) {
      if (node.since > version) {
        return null;
      }
      if (node.kind === 'row') {
        return <Row key={node.id} node={node} />;
      }
      const children = node.children.map(child =>
        createElements(child, version),
      );
      switch (node.kind) {
        case 'boundary': {
          const props = node.isDeferred ? {defer: true} : null;
          return (
            <React.Suspense key={node.id} fallback={<Fallback />} {...props}>
              {children}
            </React.Suspense>
          );
        }
        case 'list':
          return (
            <SuspenseList
              key={node.id}
              revealOrder={node.revealOrder}
              tail={node.tail}>
              {children}
            </SuspenseList>
          );
        case 'shown':
        case 'hidden':
          return (
            <React.Activity
              key={node.id}
              mode={isHidden(node, version) ? 'hidden' : 'visible'}>
              {children}
            </React.Activity>
          );
        default:
          return <div key={node.id}>{children}</div>;
      }
    }
    function Counter() {
      const [count, setCount] = React.useState(0);
      setters.setCount = setCount;
      return <i>{count}</i>;
    }
    const counter = <Counter />;
    function App() {
      const [version, setVersion] = React.useState(0);
      setters.setVersion = setVersion;
      return (
        <Version value={version}>
          {counter}
          <React.Suspense fallback={<Fallback />}>
            {createElements(tree, version)}
          </React.Suspense>
        </Version>
      );
    }
    return {App, setters};
  }

  async function waitForPromises() {
    for (let i = 0; i < 6; i++) {
      await null;
    }
  }

  // Set by render().
  let rendersUntilPause = Infinity;

  // Stops after this many components, or a commit. Without a count, it does everything.
  async function render(count = Infinity) {
    rendersUntilPause = count;
    await waitForPromises();
    let tasks = 0;
    while (Scheduler.unstable_hasPendingWork()) {
      if (++tasks > 5000) {
        throw new Error('It schedules tasks again and again.');
      }
      // Like in a browser, each task begins with some time left. With
      // unstable_flushNumberOfYields, a task that expired can have none, and never ends.
      Scheduler.unstable_flushUntilNextPaint();
      Scheduler.unstable_clearLog();
      await waitForPromises();
      if (count !== Infinity) {
        break;
      }
    }
    rendersUntilPause = Infinity;
  }

  function letTimePass(time) {
    Scheduler.unstable_advanceTime(time);
    jest.advanceTimersByTime(time);
  }

  const seeds = Array.from({length: SEEDS}, (_, i) => START + i);
  // @gate enableSuspenseList
  it.each(seeds)('shows all rows of app %s', async seed => {
    const random = createRandom(seed);
    const {tree, versions, getRowCount} = createTree(random);
    const data = createData();
    const errors = [];
    const maxRenders = 400 + 60 * getRowCount();
    let rendersAtEnd = null;
    const onRender = () => {
      if (--rendersUntilPause === 0) {
        // React pauses before the next one.
        Scheduler.unstable_requestPaint();
      }
      if (rendersAtEnd !== null && ++rendersAtEnd > maxRenders) {
        throw new Error('It renders again and again.');
      }
    };
    const {App, setters} = createApp(seed, tree, data, onRender);
    const loadedStylesheets = new Set();
    const loadStylesheets = () => {
      Array.from(document.querySelectorAll('link')).forEach(link => {
        if (!loadedStylesheets.has(link)) {
          loadedStylesheets.add(link);
          link.dispatchEvent(new window.Event('load'));
        }
      });
    };
    let version = 0;
    const changeVersion = () => {
      version++;
      const next = version;
      if (random(2) === 0) {
        setters.setVersion(next);
      } else {
        React.startTransition(() => setters.setVersion(next));
      }
    };

    const root = ReactDOMClient.createRoot(container, {
      onUncaughtError: error => errors.push(error.message),
    });
    if (random(2) === 0) {
      root.render(<App />);
    } else {
      React.startTransition(() => root.render(<App />));
    }
    for (let i = 5 + random(25); i > 0; i--) {
      await render(1 + random(5));
      const isMounted = container.firstChild !== null;
      switch (random(8)) {
        case 0:
          letTimePass([5, 50, 350, 1000][random(4)]);
          break;
        case 1:
        case 2:
          data.resolve(random(3));
          break;
        case 3:
          loadStylesheets();
          break;
        case 4:
          if (isMounted) {
            ReactDOM.flushSync(() => setters.setCount(i));
          }
          break;
        case 5:
          if (isMounted && version < versions) {
            changeVersion();
          }
          break;
      }
    }

    rendersAtEnd = 0;
    // What's in a boundary can need something that isn't known before the one around it. So
    // this goes on until nothing rendered for a while. maxRenders ends it otherwise.
    for (let calmRounds = 0; calmRounds < 10 && errors.length === 0; ) {
      const rendersBefore = rendersAtEnd;
      data.resolve(null);
      loadStylesheets();
      await render();
      letTimePass(1000);
      await render();
      calmRounds = rendersAtEnd === rendersBefore ? calmRounds + 1 : 0;
      if (calmRounds === 9 && version < versions) {
        changeVersion();
        calmRounds = 0;
      }
    }

    expect(errors).toEqual([]);
    expect(container.querySelector('u')).toBe(null);
    const rows = Array.from(container.querySelectorAll('b'));
    expect(
      rows
        .map(row => [
          +row.dataset.id,
          row.closest('[style*="display: none"]') !== null,
        ])
        .sort(),
    ).toEqual(getRows(tree, version).sort());
    rows.forEach(row => expect(row.textContent).toBe(String(version)));
    await render();
    ReactDOM.flushSync(() => root.unmount());
  });
});

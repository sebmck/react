/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @emails react-core
 */

'use strict';

// Makes up apps that provide and read contexts in every way there is, and updates them
// while renders are paused, suspended or failing. In between, each app has to look as if
// it had just been rendered for the first time with the same state. That finds values
// that are too old, also if React has always kept them. Some components defer values that
// they get from their parent, because those need a second render to be right.
//
//   CONTEXT_FUZZ_SEEDS=5000    runs more apps,
//   CONTEXT_FUZZ_START=1000    starts from another one,
//   CONTEXT_FUZZ_BIG=1         makes long lists,
//   CONTEXT_FUZZ_CASE='{...}'  runs the case that a failure printed,
//   CONTEXT_FUZZ_DEBUG=1       prints each action and what's on the page after it,
//   CONTEXT_FUZZ_DOM=1         renders with React DOM. If a case only fails without
//                              this, look at the test renderer first.
//
// A failure is reduced to a small case before it's printed.

let React;
// Either the test renderer or React DOM.
let renderer;
let Scheduler;
let act;
let internalErrors = [];

const SEEDS = +process.env.CONTEXT_FUZZ_SEEDS || 100;
const START = +process.env.CONTEXT_FUZZ_START || 1;
const IS_DOM = process.env.CONTEXT_FUZZ_DOM === '1';
const IS_DEBUG = process.env.CONTEXT_FUZZ_DEBUG === '1';
const IS_BIG = process.env.CONTEXT_FUZZ_BIG === '1';
const ROUNDS = 14;
const ERROR = 'This only happens once.';

const KINDS = [
  ...['A', 'B', 'fixed', 'div', 'div', 'memo', 'plain'],
  ...['toggle', 'toggle', 'toggle', 'reader', 'reader', 'reader'],
  ...['suspense', 'activity', 'fragment', 'profiler', 'list', 'class'],
  ...['fragment', 'hidden', 'single', 'deferred', 'deferred', 'deferred'],
  ...['error', 'error', 'suspenseList', 'moving', 'switching', 'nested'],
  ...['strict', 'forwardRef'],
];

function createRandom(seed) {
  let state = (seed * 2654435761) >>> 0;
  return max => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) % max;
  };
}

function createNoopRenderer() {
  const {createRoot, flushSync} = require('react-noop-renderer');
  return {
    flushSync,
    createRoot,
    print: (root, isIgnored) =>
      JSON.stringify(root.getChildrenAsJSX(), (name, value) => {
        if (name === 'key' || /^[$_]/.test(name)) {
          return undefined;
        }
        // Hidden text is empty.
        const isHidden =
          value === '' || (value && value.props && value.props.hidden === true);
        return isHidden && isIgnored ? undefined : value;
      }),
  };
}

function createDOMRenderer() {
  const {flushSync} = require('react-dom');
  const {createRoot} = require('react-dom/client');
  const containers = new Map();
  return {
    flushSync,
    createRoot(options) {
      const container = document.createElement('main');
      const root = createRoot(container, options);
      containers.set(root, container);
      return root;
    },
    print(root, isIgnored) {
      const copy = containers.get(root).cloneNode(true);
      copy.querySelectorAll('[style]').forEach(element => {
        if (element.style.display === 'none' && isIgnored) {
          element.remove();
        } else if (element.style.display !== 'none') {
          // It was hidden before.
          element.removeAttribute('style');
        }
      });
      return copy.innerHTML;
    },
  };
}

// Whether it has a boundary that can keep showing an error that's gone. React only tries
// again once, and sometimes not at all.
function handlesErrors(node) {
  return node.kind === 'error' || node.children.some(handlesErrors);
}

function createRandomTree(random) {
  let count = 0;
  const maxCount = IS_BIG ? 1500 : 60;
  function getChildCount(kind, depth) {
    if (kind === 'single') {
      return 1;
    }
    if (kind === 'list' && IS_BIG) {
      return 40 + random(60);
    }
    return 1 + random(depth < 2 ? 4 : 3);
  }
  function createNode(depth) {
    const kind =
      depth > 6
        ? 'reader'
        : depth === 0
          ? random(2)
            ? 'A'
            : 'B'
          : KINDS[random(KINDS.length)];
    const node = {id: count++, kind, variant: random(100), children: []};
    if (kind !== 'reader' && kind !== 'plain' && kind !== 'hidden') {
      const childCount = getChildCount(kind, depth);
      const nextDepth =
        kind === 'list' && IS_BIG ? Math.max(depth + 1, 5) : depth + 1;
      for (let i = 0; i < childCount && count < maxCount; i++) {
        node.children.push(createNode(nextDepth));
      }
    }
    return node;
  }
  const id = count++;
  const children = [createNode(0), createNode(0), createNode(1)];
  return {id, kind: 'fragment', variant: 0, children};
}

// Each action is a small array, so that a failure can print them.
//
//   ['transition' | 'default' | 'sync', [[id, state], ...], tick?]
//   ['work', n]    Renders n components.
//   ['load']       Everything that suspended gets its data.
//   ['throw']      The next component that renders throws once.
//   ['compare']    Finishes everything, and compares it with a new root.
async function pickRandomActions(random, getMountedIds, run) {
  const pickUpdates = () => {
    const ids = getMountedIds();
    const count = 1 + random(3);
    const updates = [];
    for (let i = 0; i < count && ids.length > 0; i++) {
      updates.push([ids[random(ids.length)], random(4)]);
    }
    return updates;
  };
  let tick = 0;
  for (let round = 0; round < ROUNDS; round++) {
    const pauses = 1 + random(3);
    for (let i = 0; i < pauses; i++) {
      const kind = random(10);
      if (kind < 7) {
        const updates = pickUpdates();
        await run(
          random(4) ? ['transition', updates, ++tick] : ['transition', updates],
        );
      } else if (kind < 8) {
        await run(['default', pickUpdates()]);
      }
      if (random(8) === 0) {
        await run(['throw']);
      }
      await run(['work', 1 + random(8)]);
      if (random(4) === 0) {
        await run(['load']);
      }
      for (let urgent = random(3); urgent > 0; urgent--) {
        await run(['sync', pickUpdates()]);
      }
    }
    if (random(2)) {
      await run(['compare']);
    }
  }
}

function createApp(tree) {
  const {createElement} = React;
  const A = React.createContext('a');
  const B = React.createContext('b');
  // The state of every component, also of those that aren't mounted now.
  const states = new Map();
  const setters = new Map();
  let promises = new Map();
  let waiting = [];
  let setTick = null;
  let throwsNext = false;
  let isGone = false;
  let didThrow = false;
  // Whether this is the new root that the app is compared with.
  let isExpected = false;

  function getData(key) {
    let promise = promises.get(key);
    if (promise === undefined) {
      if (isExpected) {
        promise = {then() {}, status: 'fulfilled', value: key};
      } else {
        promise = new Promise(resolve => waiting.push(() => resolve(key)));
      }
      promises.set(key, promise);
    }
    return promise;
  }

  function useCounter(id) {
    const [state, setState] = React.useState(() => states.get(id) || 0);
    React.useLayoutEffect(() => {
      if (!isExpected) {
        setters.set(id, setState);
        // It can have mounted in another place while the old one still got updates.
        setState(states.get(id) || 0);
        return () => setters.delete(id);
      }
    }, [id]);
    pauseOrThrow();
    return state;
  }

  function pauseOrThrow() {
    if (!isExpected) {
      Scheduler.log('render');
      if (throwsNext) {
        throwsNext = false;
        didThrow = true;
        throw new Error(ERROR);
      }
    }
  }

  const HookReader = () =>
    'hook ' + React.useContext(A) + React.useContext(B) + ' ';
  const MemoReader = React.memo(() => {
    const value = React.useContext(A);
    React.useEffect(() => {}, [value]);
    return 'memo ' + value + ' ';
  });
  const RefReader = React.memo(
    React.forwardRef((props, ref) => 'ref ' + React.useContext(B) + ' '),
  );
  class ClassReader extends React.Component {
    static contextType = A;
    shouldComponentUpdate() {
      return false;
    }
    render() {
      return createElement('i', null, 'class ' + this.context);
    }
  }
  // It doesn't always read the same ones.
  function ChangingReader({id}) {
    const state = useCounter(id);
    const a = state % 2 ? React.use(A) : '-';
    const b = state > 1 ? React.use(B) : '-';
    return 'use ' + a + b + ' ';
  }
  function SuspendingReader({id}) {
    const state = useCounter(id);
    const data = React.use(getData(id + ':' + state));
    return 'data ' + data + React.useContext(A) + ' ';
  }

  function renderReader({id, variant}) {
    switch (variant % 10) {
      case 0:
        return createElement(HookReader);
      case 1:
        return createElement(MemoReader);
      case 2:
        return createElement(RefReader);
      case 3:
        return createElement(ClassReader);
      case 4:
      case 5:
        return createElement(ChangingReader, {id});
      case 6:
        return createElement('b', null, A);
      case 7:
        return createElement(A.Consumer, null, value => 'consumer ' + value);
      case 8:
        return createElement(
          React.Suspense,
          {fallback: 'loading'},
          createElement(SuspendingReader, {id}),
        );
      default:
        return createElement(
          'u',
          null,
          createElement('b', null, B),
          createElement('i', null, A),
        );
    }
  }

  function renderChildren(node) {
    return node.children.map((child, i) =>
      React.cloneElement(renderNode(child), {key: i}),
    );
  }

  function Provider({node}) {
    const state = useCounter(node.id);
    const sameChildren = React.useMemo(() => renderChildren(node), [node]);
    return createElement(
      node.kind === 'A' ? A : B,
      {value: state},
      node.variant % 3 ? sameChildren : renderChildren(node),
    );
  }
  const Memo = React.memo(({node}) =>
    createElement('p', {title: useCounter(node.id)}, renderChildren(node)),
  );
  function Toggle({node}) {
    const {id, variant} = node;
    const isOdd = useCounter(id) % 2 === 1;
    if (isOdd !== (variant % 2 === 1)) {
      return variant % 5 ? null : createElement('hr');
    }
    const children = renderChildren(node);
    return variant % 3 ? createElement('span', null, children) : children;
  }
  function Hideable({node}) {
    const isHidden = useCounter(node.id) % 2 === 1;
    return createElement(
      React.Activity,
      {mode: isHidden ? 'hidden' : 'visible'},
      renderChildren(node),
    );
  }
  function Boundary({node}) {
    useCounter(node.id);
    return createElement(
      React.Suspense,
      {fallback: 'loading'},
      node.variant % 2
        ? createElement(SuspendingReader, {id: node.id + 'x'})
        : null,
      ...renderChildren(node),
    );
  }
  function List({node}) {
    const state = useCounter(node.id);
    const children = renderChildren(node);
    const rows = children.map(
      (_, i) => children[(i + state) % children.length],
    );
    if (state % 3 === 1) {
      rows.reverse();
    }
    if (state % 4 === 3) {
      rows.pop();
    }
    return createElement('ul', null, rows);
  }
  class ClassWithChildren extends React.Component {
    render() {
      return createElement('em', null, this.props.children);
    }
  }

  class ErrorBoundary extends React.Component {
    state = {hasError: false};
    static getDerivedStateFromError() {
      return {hasError: true};
    }
    render() {
      return this.state.hasError
        ? createElement('em', null, 'error ', createElement(HookReader))
        : this.props.children;
    }
  }
  function Throwing({id, state, canSuspend}) {
    if (canSuspend) {
      React.use(getData(id + ' throwing ' + state));
    }
    if (state % 2) {
      throw new Error(ERROR);
    }
    return 'works ' + React.useContext(B);
  }
  // Each state has another boundary, so it's only the state that decides about the error.
  function HandlesError({node}) {
    const {id, variant} = node;
    const state = useCounter(id);
    const throwing = createElement(Throwing, {
      key: 'throwing',
      id,
      state,
      canSuspend: variant % 3 === 0,
    });
    return createElement(
      ErrorBoundary,
      {key: state},
      renderChildren(node),
      variant % 2
        ? createElement('div', {key: 'throwing'}, throwing)
        : throwing,
    );
  }
  function Rows({node}) {
    const {id, variant} = node;
    useCounter(id);
    const revealOrder = ['forwards', 'backwards', 'together'][variant % 3];
    return createElement(
      // It's only in the experimental channel.
      React.unstable_SuspenseList || React.Fragment,
      React.unstable_SuspenseList && {
        revealOrder,
        tail: revealOrder === 'together' ? undefined : 'visible',
      },
      renderChildren(node).map((child, i) =>
        createElement(
          React.Suspense,
          {key: i, fallback: 'loading'},
          child,
          createElement(A.Consumer, null, value => value),
          createElement(SuspendingReader, {id: id + 'row' + i}),
        ),
      ),
    );
  }
  // Moves its children to another place, with other providers around them.
  function Moving({node}) {
    const state = useCounter(node.id);
    const children = renderChildren(node);
    if (state % 3 === 0) {
      return children;
    }
    if (state % 3 === 1) {
      return createElement(A, {value: 'moved ' + state}, children);
    }
    return createElement(
      'div',
      null,
      createElement(
        B,
        {value: state},
        createElement(A, {value: state}, children),
      ),
    );
  }
  // Two providers of the same context that change places.
  function Switching({node}) {
    const {id} = node;
    const state = useCounter(id);
    const value = useCounter(id + 'value');
    const [firstChild, ...otherChildren] = renderChildren(node);
    const first = createElement(
      A,
      {key: 1, value: 'first ' + value},
      firstChild,
    );
    const second = createElement(
      A,
      {key: 2, value: 'second ' + value},
      createElement(HookReader),
      otherChildren,
    );
    return createElement(
      'div',
      null,
      state % 2
        ? [first, second]
        : [second, createElement('hr', {key: 3}), first],
    );
  }
  // The same context twice, around children that never change.
  function Nested({node}) {
    const state = useCounter(node.id);
    const children = React.useMemo(() => renderChildren(node), [node]);
    return createElement(
      A,
      {value: state % 2},
      createElement(
        'div',
        {title: state},
        createElement(
          B,
          {value: state >> 1},
          createElement(
            A,
            {value: state},
            createElement('span', {title: state}, children),
          ),
        ),
      ),
    );
  }
  const ForwardsRef = React.forwardRef(({node}, ref) => {
    const state = useCounter(node.id);
    const a = React.useContext(A);
    const b = React.useContext(B);
    return createElement(
      A,
      {value: b + '.' + state},
      createElement(
        'div',
        {ref: state % 2 ? ref : null},
        a,
        renderChildren(node),
      ),
    );
  });

  // These get their value from the parent, so they can render without a fiber.
  const deferringComponents = [
    ({value}) => React.useDeferredValue(value),
    ({value}) => React.useDeferredValue(React.useDeferredValue(value)),
    ({value}) => React.useDeferredValue(value, 'initial'),
    ({value}) => {
      const object = React.useMemo(() => ({value}), [value]);
      return React.useDeferredValue(object).value;
    },
    ({value}) => {
      const [previous, setPrevious] = React.useState(value);
      const deferred = React.useDeferredValue(value);
      if (previous !== value) {
        setPrevious(value);
      }
      return previous + '/' + deferred;
    },
    ({value}) => React.useDeferredValue(value + '/' + React.useContext(A)),
    ({value, id}) =>
      React.use(getData(id + ' deferred ' + React.useDeferredValue(value))),
    ({value}) => {
      const deferred = React.useDeferredValue(value);
      pauseOrThrow();
      return deferred;
    },
  ].map((Component, i) => (i % 2 ? React.memo(Component) : Component));
  function PassesValue({node}) {
    const {id, variant} = node;
    const value = useCounter(id);
    const Deferring = deferringComponents[variant % deferringComponents.length];
    const deferring = createElement(Deferring, {value, id});
    return createElement(
      'section',
      null,
      createElement(
        React.Suspense,
        {fallback: 'loading'},
        variant % 3 ? createElement('b', null, deferring) : deferring,
      ),
      renderChildren(node),
    );
  }

  function renderNode(node) {
    switch (node.kind) {
      case 'A':
      case 'B':
        return createElement(Provider, {node});
      case 'fixed':
        return createElement(
          node.variant % 2 ? A : B,
          {value: 'x'},
          renderChildren(node),
        );
      case 'div':
      case 'single':
        return createElement('div', null, renderChildren(node));
      case 'memo':
        return createElement(Memo, {node});
      case 'plain':
        return createElement('s', null, createElement('q'));
      case 'toggle':
        return createElement(Toggle, {node});
      case 'reader':
        return renderReader(node);
      case 'suspense':
        return createElement(Boundary, {node});
      case 'activity':
        return createElement(Hideable, {node});
      case 'fragment':
        return createElement(React.Fragment, null, renderChildren(node));
      case 'profiler':
        return createElement(
          React.Profiler,
          {id: 'profiler', onRender() {}},
          renderChildren(node),
        );
      case 'list':
        return createElement(List, {node});
      case 'deferred':
        return createElement(PassesValue, {node});
      case 'class':
        return createElement(ClassWithChildren, null, renderChildren(node));
      case 'error':
        return createElement(HandlesError, {node});
      case 'suspenseList':
        return createElement(Rows, {node});
      case 'moving':
        return createElement(Moving, {node});
      case 'switching':
        return createElement(Switching, {node});
      case 'nested':
        return createElement(Nested, {node});
      case 'strict':
        return createElement(React.StrictMode, null, renderChildren(node));
      case 'forwardRef':
        return createElement(ForwardsRef, {node, ref: () => {}});
      case 'hidden':
        return createElement(
          React.Activity,
          {mode: 'hidden'},
          createElement('b'),
        );
      default:
        throw new Error('Unknown kind: ' + node.kind);
    }
  }

  // There's always something left to render after a pause.
  function Tick() {
    Scheduler.log('render');
    return null;
  }
  function Ticks() {
    const [tick, _setTick] = React.useState(0);
    setTick = _setTick;
    return [0, 1, 2, 3].map(i => createElement(Tick, {key: i, tick}));
  }

  const app = renderNode(tree);
  const root = renderer.createRoot({
    onRecoverableError() {},
    onUncaughtError(error) {
      if (error.message === ERROR) {
        // React tries again once. If it throws again, the root is empty.
        isGone = true;
      } else {
        internalErrors.push('uncaught: ' + error.message);
      }
    },
  });

  function load() {
    waiting.splice(0).forEach(resolve => resolve());
  }

  function update(updates) {
    updates.forEach(([id, state]) => {
      states.set(id, state);
      const setState = setters.get(id);
      if (setState !== undefined) {
        setState(state);
      }
    });
  }

  async function finish(callback) {
    Scheduler.unstable_clearLog();
    await act(callback);
    Scheduler.unstable_clearLog();
  }

  // React only tries once to render what's hidden. If that threw an error, it's still
  // missing, or as it was before.
  const print = someRoot => renderer.print(someRoot, didThrow);

  async function renderExpected() {
    const previousPromises = promises;
    const previousWaiting = waiting;
    promises = new Map();
    waiting = [];
    isExpected = true;
    const expectedRoot = renderer.createRoot();
    await finish(() =>
      expectedRoot.render(createElement(React.Fragment, null, app, null)),
    );
    const expected = print(expectedRoot);
    await finish(() => expectedRoot.render(null));
    isExpected = false;
    promises = previousPromises;
    waiting = previousWaiting;
    return expected;
  }

  return {
    isGone: () => isGone,
    getMountedIds: () => Array.from(setters.keys()),
    async mount() {
      await finish(() =>
        root.render(
          createElement(React.Fragment, null, app, createElement(Ticks)),
        ),
      );
      await finish(load);
      await finish(load);
    },
    // Returns what was different, or null.
    async run([kind, value, tick]) {
      switch (kind) {
        case 'transition':
          React.startTransition(() => {
            update(value);
            if (tick !== undefined) {
              setTick(tick);
            }
          });
          return null;
        case 'default':
          update(value);
          return null;
        case 'sync':
          renderer.flushSync(() => update(value));
          Scheduler.unstable_clearLog();
          return null;
        case 'work':
          await null;
          await null;
          Scheduler.unstable_clearLog();
          Scheduler.unstable_flushNumberOfYields(value);
          Scheduler.unstable_clearLog();
          return null;
        case 'load':
          load();
          await null;
          await null;
          return null;
        case 'throw':
          throwsNext = !handlesErrors(tree);
          return null;
        case 'compare': {
          throwsNext = false;
          for (let i = 0; i < 6; i++) {
            await finish(load);
          }
          const actual = print(root);
          const expected = await renderExpected();
          return actual === expected ? null : {actual, expected};
        }
        default:
          throw new Error('Unknown action: ' + kind);
      }
    },
    print: () => print(root),
    unmount: () => finish(() => root.render(null)),
  };
}

describe('ReactResumingContextFuzz', () => {
  let consoleError;

  function reset() {
    jest.resetModules();
    React = require('react');
    renderer = IS_DOM ? createDOMRenderer() : createNoopRenderer();
    Scheduler = require('scheduler');
    act = require('internal-test-utils').act;
  }

  beforeEach(() => {
    reset();
    internalErrors = [];
    consoleError = console.error;
    // Other tests check the warnings.
    console.error = (...args) => {
      const message = args.map(String).join(' ');
      if (message.includes('Internal React error')) {
        internalErrors.push(message);
      }
    };
  });

  afterEach(() => {
    console.error = consoleError;
  });

  // Returns why it failed, or null. `actions` is null for random ones.
  async function runCase(tree, actions, random, isDebug) {
    const done = [];
    let failure = null;
    let isDone = false;
    const STOP = {};
    try {
      const app = createApp(tree);
      await app.mount();
      const run = async action => {
        done.push(action);
        const difference = await app.run(action);
        if (isDebug) {
          process.stdout.write(`${JSON.stringify(action)}\n  ${app.print()}\n`);
        }
        if (app.isGone()) {
          throw STOP;
        }
        const missing = global.missingInFiberTree;
        if (missing.length > 0) {
          failure = {reason: 'missing in the tree', message: missing[0]};
          global.missingInFiberTree = [];
        } else if (difference !== null) {
          failure = {reason: 'different', ...difference};
        } else if (internalErrors.length > 0) {
          failure = {reason: internalErrors[0]};
        }
        if (failure !== null) {
          throw STOP;
        }
      };
      if (actions === null) {
        await pickRandomActions(random, app.getMountedIds, run);
      } else {
        for (let i = 0; i < actions.length; i++) {
          await run(actions[i]);
        }
      }
      await app.unmount();
      isDone = true;
    } catch (error) {
      if (error !== STOP) {
        failure = {reason: 'error', message: error.message};
      }
    }
    internalErrors = [];
    if (!isDone) {
      // The root is still there, and may have work left.
      reset();
    }
    return failure === null ? null : {...failure, actions: done};
  }

  // Leaves out parts of the app and the actions as long as it still fails.
  async function shrinkCase(tree, failure) {
    let smallest = {tree, actions: failure.actions};
    const stillFails = async next => {
      const nextFailure = await runCase(next.tree, next.actions, null);
      if (nextFailure === null || nextFailure.reason !== failure.reason) {
        return false;
      }
      smallest = {tree: next.tree, actions: nextFailure.actions};
      return true;
    };
    const getPaths = (node, path = []) =>
      node.children.flatMap((child, i) => [
        [...path, i],
        ...getPaths(child, [...path, i]),
      ]);
    const replaceAt = (node, [index, ...rest], replacement) => ({
      ...node,
      children: node.children.flatMap((child, i) =>
        i !== index
          ? [child]
          : rest.length > 0
            ? [replaceAt(child, rest, replacement)]
            : replacement(child),
      ),
    });
    let didShrink = true;
    while (didShrink) {
      didShrink = false;
      for (let size = smallest.actions.length; size >= 1; size >>= 1) {
        for (let i = 0; i < smallest.actions.length; ) {
          const actions = smallest.actions.slice();
          actions.splice(i, size);
          if (await stillFails({tree: smallest.tree, actions})) {
            didShrink = true;
          } else {
            i += size;
          }
        }
      }
      for (let i = 0; i < smallest.actions.length; i++) {
        const [kind, value, tick] = smallest.actions[i];
        for (let j = 0; Array.isArray(value) && j < value.length; j++) {
          const actions = smallest.actions.slice();
          const updates = value.filter((_, k) => k !== j);
          actions[i] =
            tick === undefined ? [kind, updates] : [kind, updates, tick];
          if (await stillFails({tree: smallest.tree, actions})) {
            didShrink = true;
            break;
          }
        }
        for (let count = 1; kind === 'work' && count < value; count++) {
          const actions = smallest.actions.slice();
          actions[i] = [kind, count];
          if (await stillFails({tree: smallest.tree, actions})) {
            didShrink = true;
            break;
          }
        }
      }
      // Removes a node, or only what's around its children.
      const replacements = [() => [], node => node.children];
      for (let r = 0; r < replacements.length; r++) {
        const replacement = replacements[r];
        for (let i = 0; i < getPaths(smallest.tree).length; ) {
          const path = getPaths(smallest.tree)[i];
          const nextTree = replaceAt(smallest.tree, path, replacement);
          if (
            getPaths(nextTree).length < getPaths(smallest.tree).length &&
            (await stillFails({tree: nextTree, actions: smallest.actions}))
          ) {
            didShrink = true;
          } else {
            i++;
          }
        }
      }
    }
    return smallest;
  }

  async function check(name, tree, actions, random) {
    const isDebug = IS_DEBUG && actions !== null;
    const failure = await runCase(tree, actions, random, isDebug);
    if (failure === null) {
      return;
    }
    const smallest = await shrinkCase(tree, failure);
    const {reason, message, actual, expected} =
      (await runCase(smallest.tree, smallest.actions, null, IS_DEBUG)) ||
      failure;
    throw new Error(
      `${name}: ${reason} ${message || ''}\n` +
        (actual === undefined
          ? ''
          : `\nActual:   ${actual}\nExpected: ${expected}\n`) +
        `\nRun it again with CONTEXT_FUZZ_CASE='${JSON.stringify(smallest)}'`,
    );
  }

  if (process.env.CONTEXT_FUZZ_CASE) {
    it('runs one case', async () => {
      const {tree, actions} = JSON.parse(process.env.CONTEXT_FUZZ_CASE);
      await check('This case', tree, actions, null);
    });
    return;
  }

  const node = (id, kind, variant, ...children) => ({
    id,
    kind,
    variant,
    children,
  });

  // Two renders were paused, and both had worked on the same component. When the second one
  // continued, the first one lost it.
  it('keeps components that belong to two paused renders', async () => {
    const tree = node(
      0,
      'fragment',
      0,
      node(
        1,
        'A',
        94,
        node(
          3,
          'suspense',
          23,
          node(
            42,
            'B',
            75,
            node(43, 'B', 89),
            node(
              48,
              'suspense',
              55,
              node(49, 'toggle', 21),
              node(53, 'reader', 91),
            ),
          ),
        ),
      ),
      node(61, 'B', 94),
    );
    const actions = [
      [
        'sync',
        [
          [1, 2],
          [48, 3],
        ],
      ],
      ['transition', [['48x', 2]]],
      ['transition', [[42, 2]]],
      ['work', 6],
      [
        'sync',
        [
          [61, 3],
          [3, 3],
        ],
      ],
      ['work', 4],
      ['load'],
      ['sync', [[61, 0]]],
      ['work', 5],
    ];
    await check('This case', tree, actions, null);
  });

  // The same for a component that had only rendered while its parent was compared.
  it('keeps components that rendered early in two paused renders', async () => {
    const tree = node(
      0,
      'fragment',
      0,
      node(
        1,
        'B',
        90,
        node(3, 'A', 22, node(27, 'deferred', 42)),
        node(42, 'deferred', 70),
      ),
    );
    const actions = [
      [
        'transition',
        [
          [27, 1],
          [1, 1],
        ],
        5,
      ],
      ['work', 4],
      ['sync', [[27, 1]]],
      ['sync', [[42, 2]]],
      ['compare'],
    ];
    await check('This case', tree, actions, null);
  });

  it('shows the same as a new root', async () => {
    const failures = [];
    for (let seed = START; seed < START + SEEDS; seed++) {
      const random = createRandom(seed);
      const tree = createRandomTree(random);
      try {
        await check('Seed ' + seed, tree, null, random);
      } catch (error) {
        failures.push(error.message);
      }
    }
    if (failures.length > 0) {
      throw new Error(failures.join('\n\n'));
    }
  }, 1000000);
});

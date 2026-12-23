'use strict';

/**
 * Checks that two builds of React behave the same.
 *
 * It makes up random apps, and runs each of them with both builds. Both get the
 * same updates and clicks, and their renders are interrupted at the same
 * points. After every step it compares:
 *
 * - the DOM, and the state of inputs
 * - the order in which effects, cleanups, refs, class lifecycles, setState
 *   callbacks and event handlers ran
 * - the errors that were reported
 *
 * For each build alone, it also counts how often every effect, ref and class was mounted and
 * cleaned up. In the end, when everything is unmounted, both have to be the same.
 *
 * How to run it
 *
 *   yarn compare-apps <build a> <build b> [first seed] [last seed] [features]
 *
 *   See the README for how to make the builds.
 *
 *   A seed is one app with its updates, and it's always the same one. The
 *   default is seeds 1 to 70. By default, the apps have function components,
 *   memo, classes, PureComponent, lists that change their order, fragments,
 *   context, inputs and refs. `features` adds more, either `all`, or some of
 *   these with commas in between. `all` doesn't have the last three:
 *
 *     portal, suspense, store, activity, error, deferred
 *     toggle          Components that are added and removed.
 *     suspenselist    SuspenseList.
 *     viewtransition  ViewTransition, with a stand-in for what the browser does.
 *     kinds           What's rarer: StrictMode, Context.Consumer, keys that
 *                     change, innerHTML, getSnapshotBeforeUpdate, and others.
 *     lateeffect      Suspense and Activity without passive effects at first.
 *     memorows        Lists of memoized rows, where only some change.
 *     longrows        More than 32 rows of all kinds, where a few come and go.
 *     single          Elements that have one child, or the same one next to others.
 *     longlists       Lists of 34 to 100 rows, where a few read a context, in all
 *                     the ways there are. Which ones do changes, from inside of a
 *                     row or from above, and the contexts change often.
 *     children        Everything that can be a child in JSX, as the only one, without
 *                     a key next to others, and as what a component returns. It
 *                     changes from one to another: elements, components, texts,
 *                     numbers, nothing, fragments, arrays in arrays, iterables,
 *                     promises, lazy components, contexts and portals. Also elements
 *                     that treat their children in another way, such as a select.
 *     editable        Text that people edit, with contentEditable.
 *     forms           Forms with actions that wait or fail, useActionState,
 *                     useFormStatus and useOptimistic.
 *     throws          Everything that can throw: children that can't be rendered, code
 *                     and data that doesn't load, effects, refs, and cleanups.
 *     inputs          Each hook with a value from each place that it can come from: own
 *                     state, props, contexts, stores, promises and others.
 *     deep            Components inside of up to 150 levels that stay the same: elements,
 *                     memo, classes, providers, boundaries, and others. Also updates in
 *                     the middle of a render, from effects, and with other priorities.
 *                     Those depend a lot on when a render is done, so this isn't in `all`,
 *                     and it says more about two builds that are almost the same.
 *     time            Components take time, and time passes between steps. So
 *                     transitions expire, lists stop, and data arrives late. This
 *                     only compares the page, the inputs and the errors once
 *                     everything is done, because the order depends on how much a
 *                     build renders. The end of the output says how often it happened.
 *     roots           A second root in the same document, with its own components. Its
 *                     updates are in the same transitions as those of the first one.
 *                     With `time`, view transitions take time too, so that both
 *                     roots want to start one while another one runs.
 *
 *   More features also change what the app of each seed is.
 *
 *   SHOW=10           Print the first 10 differences, instead of 3.
 *   VERBOSE=1         Print every step of every app.
 *   INTERRUPT_TWICE=1 Interrupt about half of the transitions a second time.
 *   DECISIONS=<folder>
 *                     Some differences are on purpose, see Decisions in BRANCH.md.
 *                     This has builds of the first version with those changes, made
 *                     by `yarn build-decisions`. If an app is the same with one of
 *                     them, that's what explains it, and it's only counted.
 *   DEV=1             Use the development build, with StrictMode around the app.
 *                     Make the builds with DEV=1 for this.
 *   DEVTOOLS=<file>   Install DevTools for b, and inspect a few components after
 *                     each step. React has to do the same as without it, and
 *                     DevTools mustn't throw. The file is dist/backend.js of
 *                     react-devtools-core. For the version in this repository,
 *                     from its root:
 *
 *     yarn build-for-devtools
 *     cd packages/react-devtools-core && yarn build:backend
 *
 *                     Released versions don't attach to this branch on purpose, but
 *                     they do to React without it:
 *
 *     mkdir /tmp/devtools
 *     curl https://registry.npmjs.org/react-devtools-core/-/react-devtools-core-8.0.1.tgz \
 *       | tar -xz -C /tmp/devtools
 *
 *                     Then the file is /tmp/devtools/package/dist/backend.js.
 *   FILTERS=none      With DEVTOOLS, show elements like <div> in DevTools too. With
 *                     FILTERS=change, they show and hide them while the app runs.
 *
 *   It exits with 1 if anything was different.
 *
 * How to read a difference
 *
 *   It shows the first step of an app that was different, because what's after
 *   it is often a result of it. Components have paths: r/2/5 is node 5, in node
 *   2, in the root. r/2/5#3 is what's in row 3 of the list r/2/5. The numbers
 *   after a path are the state or props that the component had.
 *
 * A difference isn't always a bug
 *
 *   If one version has less left to render after an interruption, it can commit
 *   earlier than the other one. With INTERRUPT_TWICE, a transition can then be
 *   done before the second urgent update in one version, and after it in the
 *   other. With Suspense, Activity and useDeferredValue, more than one commit
 *   depends on when a render is done. Both orders are correct, but the effects
 *   aren't in the same order, and what's waiting can be different too. So look
 *   at each difference before you call it a bug.
 *
 *   How often components render is only counted, not compared, because a version
 *   can be meant to render less.
 *
 * What it can't check
 *
 *   - Bugs that both versions have. It only knows that they do the same, not that
 *     it's right.
 *   - Anything jsdom doesn't have, like layout and painting. Run the same apps with
 *     compare-apps-in-browser.js for that.
 *   - Server rendering and hydration.
 *   - How long anything takes. Scheduler is replaced with its mock, so that a
 *     render can be stopped after an exact number of components.
 */

const fs = require('fs');
const path = require('path');
const esbuild = require('esbuild');
// These come from the root of the repository.
const {diff} = require('jest-diff');
const {JSDOM} = require('jsdom');
const {installDevTools, inspectComponents} = require('./src/devtools-backend');
const {STRICT, findBuilds} = require('./builds');
const {createInputComponents} = require('./src/random-inputs');
const {
  getRenderTime,
  watchTime,
  letPromisesSettle,
  installSlowViewTransitions,
  pickDelay,
  SKIPPED_BY_NEXT,
} = require('./src/random-time');
const {createClock, loadDecisions} = require('./src/compare-runs');
const {
  createSharedComponents,
  createWaitingActions,
  usesForms,
  pickFormStep,
} = require('./src/random-components');

const EXTRA_FEATURES = [
  'portal',
  'suspense',
  'store',
  'activity',
  'error',
  'deferred',
  'toggle',
  'suspenselist',
  'viewtransition',
  'kinds',
  'lateeffect',
  'single',
  'memorows',
  'longrows',
  'longlists',
  'children',
  'editable',
  'forms',
  'throws',
  'inputs',
  'deep',
  'time',
  'roots',
];
// These aren't components.
const APP_FEATURES = ['time', 'roots'];
// See above. With `time`, it compares less.
const NOT_IN_ALL = ['deep', ...APP_FEATURES];
const STEPS_PER_APP = 18;
const MAX_DIFF_LINES = 40;

const IS_DEV = process.env.DEV === '1';

// -----------------------------------------------------------------------------
// Making up an app
// -----------------------------------------------------------------------------

// The same seed always gives the same numbers, so both versions get the same
// app and the same updates. `random(n)` is a whole number from 0 to n - 1.
function createRandom(seed) {
  let state = seed * 7919 + 1;
  return n => {
    state = (state * 48271) % 2147483647;
    return state % n;
  };
}

function getComponentKinds(features) {
  // Kinds that are in here more often are picked more often.
  const kinds = ['host', 'host', 'host', 'function', 'function', 'memo'];
  kinds.push('class', 'pure', 'list', 'fragment', 'provider', 'consumer');
  kinds.push('input', 'ref');
  for (const feature of EXTRA_FEATURES) {
    if (features.includes(feature) && !APP_FEATURES.includes(feature)) {
      kinds.push(feature);
      if (feature === 'kinds') {
        kinds.pop();
        kinds.push(
          'strict',
          'contextconsumer',
          'newkey',
          'html',
          'snapshot',
          'image',
          'keyed',
          'bigadd',
          'memocontext'
        );
      }
      if (
        feature === 'toggle' ||
        feature === 'lateeffect' ||
        feature === 'single' ||
        feature === 'memorows' ||
        feature === 'longrows' ||
        feature === 'longlists' ||
        feature === 'children' ||
        feature === 'editable' ||
        feature === 'forms' ||
        feature === 'throws' ||
        feature === 'inputs' ||
        feature === 'deep'
      ) {
        kinds.push(feature, feature);
      }
      if (feature === 'suspense' || feature === 'viewtransition') {
        kinds.push(feature, feature);
      }
      if (feature === 'suspenselist' && features.includes('time')) {
        // Much of what depends on the time only happens in these.
        kinds.push(feature, feature, feature);
      }
    }
  }
  return kinds;
}

function getRandomChildCount(random, kind, depth) {
  if (depth > 4) {
    return 0;
  }
  if (depth === 0) {
    return 4 + random(3);
  }
  if (kind === 'list') {
    // A list only has rows, see `row` below.
    return 0;
  }
  return depth < 3 ? 1 + random(3) : random(3);
}

// An app is a tree of these descriptions. `createComponents` renders them.
function createRandomTree(random, kinds) {
  let lastId = 0;
  function createNode(depth) {
    const kind = depth === 0 ? 'function' : kinds[random(kinds.length)];
    const node = {
      id: ++lastId,
      kind,
      // Which dependencies the effects have, and whether a host element has a
      // ref or a click handler.
      variant: random(3),
      // Whether the value of the parent reaches the children.
      passesValue: random(2) === 0,
      children: [],
      row: null,
    };
    if (kind === 'inputs') {
      node.pick = random(1e9);
    }
    const childCount = getRandomChildCount(random, kind, depth);
    for (let i = 0; i < childCount; i++) {
      node.children.push(createNode(depth + 1));
    }
    if (kind === 'list') {
      node.row = createNode(depth + 2);
    }
    return node;
  }
  return createNode(0);
}

// -----------------------------------------------------------------------------
// The components
// -----------------------------------------------------------------------------

// What the components of one running app share with the code that updates it.
function createAppState() {
  return {
    // Everything that happened since the last step, in order.
    log: [],
    // How to update each mounted component. The key is its path: r/2/5 is node
    // 5 in node 2 in the root, and r/2/5#3 is row 3 of the list r/2/5.
    setters: new Map(),
    renderCount: 0,
    // What components suspend on.
    requests: new Map(),
    // By boundary, up to which state its data is there.
    resolvedStates: new Map(),
    store: {value: 0, listeners: new Set()},
    actions: createWaitingActions(),
    // Only with the feature `time`.
    time: null,
  };
}

function createRequest() {
  const request = {isDone: false, promise: null, resolve: null};
  request.promise = new Promise(resolve => {
    request.resolve = () => {
      request.isDone = true;
      resolve();
    };
  });
  return request;
}

// Returns the component that renders a node of the tree. Each app gets its own
// components, because each version has its own React.
//
// All of them get the same props: `node` is the description, `id` the path, and
// `value` a number from the parent. Most have a number as state, which updates
// increase, and which changes what they render.
function createComponents({React, ReactDOM, Scheduler}, app, document) {
  const {createElement} = React;
  const ThemeContext = React.createContext(0);
  const stableRefs = new Map();

  function log(message) {
    app.log.push(message);
  }

  // Every component calls this when it renders. The mock Scheduler counts these,
  // and can stop a render after any number of them.
  function trackRender(id) {
    app.renderCount++;
    Scheduler.log(id);
    if (IS_DEV) {
      // React only measures components that take some time.
      Scheduler.unstable_advanceTime(0.1);
    }
    if (app.time !== null) {
      app.time.onRender();
      Scheduler.unstable_advanceTime(getRenderTime(id));
    }
  }

  function renderChildren(node, id, value) {
    return node.children.map(child =>
      createElement(Node, {
        key: child.id,
        node: child,
        id: id + '/' + child.id,
        value,
      })
    );
  }

  // Makes it possible to update a component from outside, while it's mounted.
  function useSetter(id, setState) {
    React.useInsertionEffect(() => {
      if (id === null) {
        return undefined;
      }
      app.setters.set(id, setState);
      return () => {
        if (app.setters.get(id) === setState) {
          app.setters.delete(id);
        }
      };
    }, [id, setState]);
  }

  function useCounter(id) {
    const [state, setState] = React.useState(0);
    useSetter(id, setState);
    if (app.time !== null) {
      // Unlike the others, this one also runs in hidden content.
      React.useInsertionEffect(() => {
        app.time.onShow(id, setState, state);
      });
    }
    return state;
  }

  // One effect of each type. Depending on the node, one of them never runs again
  // or always does.
  function useLoggedEffects(node, id, state) {
    React.useInsertionEffect(
      () => {
        log(`insertion effect ${id} ${state}`);
        return () => log(`insertion cleanup ${id} ${state}`);
      },
      node.variant === 0 ? [] : [state]
    );
    React.useLayoutEffect(
      () => {
        log(`layout effect ${id} ${state}`);
        return () => log(`layout cleanup ${id} ${state}`);
      },
      node.variant === 1 ? undefined : [state]
    );
    React.useEffect(
      () => {
        log(`effect ${id} ${state}`);
        return () => log(`effect cleanup ${id} ${state}`);
      },
      node.variant === 2 ? [] : [state]
    );
  }

  // A ref callback that stays the same between renders. Some have a cleanup, and
  // the others are called with null.
  function getStableRef(id) {
    if (!stableRefs.has(id)) {
      const hasCleanup = Number(id[id.length - 1]) % 2 === 1;
      stableRefs.set(id, element => {
        if (element === null) {
          log(`ref ${id} null`);
          return undefined;
        }
        log(`ref ${id} ${element.nodeName}`);
        return hasCleanup ? () => log(`ref cleanup ${id}`) : undefined;
      });
    }
    return stableRefs.get(id);
  }

  function HostElement({node, id, value}) {
    return createElement(
      'div',
      {
        className: 'c' + value,
        ref: node.variant === 0 ? getStableRef(id) : undefined,
        onClick:
          node.variant === 1 ? () => log(`click ${id} ${value}`) : undefined,
      },
      node.id,
      renderChildren(node, id, value)
    );
  }

  function FunctionComponent({node, id, value}) {
    trackRender(id);
    const state = useCounter(id);
    useLoggedEffects(node, id, state);

    const committedState = React.useRef(state);
    React.useLayoutEffect(() => {
      if (committedState.current !== state) {
        log(`changed ${id} ${committedState.current}->${state}`);
      }
      committedState.current = state;
    });

    // The ids themselves can be different, because a render that's started again
    // uses up more of them.
    const hasId = React.useId().length > 0;
    return createElement(
      'div',
      {
        title: state,
        'data-value': node.passesValue ? value : undefined,
        'data-has-id': hasId,
        onClick: () => log(`click ${id} ${state}`),
      },
      state,
      renderChildren(node, id, node.passesValue ? value + state : state)
    );
  }

  const MemoComponent = React.memo(FunctionComponent);

  // Classes can't use the hook.
  function ClassSetter({id, setState}) {
    useSetter(id, setState);
    return null;
  }

  class ClassComponent extends React.Component {
    state = {count: 0, valueFromProps: null};
    element = null;

    static getDerivedStateFromProps(props) {
      return {valueFromProps: props.value};
    }

    updateCount = update => {
      this.setState(
        state => ({count: update(state.count)}),
        () => log(`setState callback ${this.props.id} ${this.state.count}`)
      );
    };

    componentDidMount() {
      log(`didMount ${this.props.id}`);
    }

    getSnapshotBeforeUpdate(prevProps, prevState) {
      const childCount = this.element ? this.element.childNodes.length : '-';
      return `${prevState.count}>${this.state.count} ${childCount}`;
    }

    componentDidUpdate(prevProps, prevState, snapshot) {
      const props = `${prevProps.value}>${this.props.value}`;
      const state = `${prevState.count}>${this.state.count}`;
      log(`didUpdate ${this.props.id} ${props} ${state} ${snapshot}`);
    }

    componentWillUnmount() {
      log(`willUnmount ${this.props.id} ${this.state.count}`);
    }

    render() {
      const {node, id} = this.props;
      const {count, valueFromProps} = this.state;
      trackRender(id);
      return createElement(
        'section',
        {
          // A new function every time, so React detaches and attaches it again.
          ref: element => {
            this.element = element;
          },
          title: count,
        },
        createElement(ClassSetter, {id, setState: this.updateCount}),
        count,
        '/',
        valueFromProps,
        renderChildren(node, id, count)
      );
    }
  }

  class PureClassComponent extends ClassComponent {
    shouldComponentUpdate(nextProps, nextState) {
      return (
        nextProps.value !== this.props.value ||
        nextState.count !== this.state.count
      );
    }
  }

  // Adds, removes and moves rows, depending on the state.
  function List({node, id}) {
    trackRender(id);
    const state = useCounter(id);
    const rows = [0, 1, 2, 3, 4, 5].filter(
      row => (state >> row) % 2 === 0 || row === state % 6
    );
    if (state % 2 === 1) {
      rows.reverse();
    }
    if (state % 3 === 1) {
      rows.push(rows.shift());
    }
    return createElement(
      'ul',
      null,
      rows.map(row => {
        const rowId = id + '#' + row;
        return createElement(
          'li',
          {key: row, ref: getStableRef(rowId)},
          row,
          createElement(Node, {node: node.row, id: rowId, value: state % 2})
        );
      })
    );
  }

  function Provider({node, id}) {
    trackRender(id);
    const state = useCounter(id);
    return createElement(
      ThemeContext,
      {value: state},
      renderChildren(node, id, 0)
    );
  }

  // It's memo, so that only the context can make it render again.
  const Consumer = React.memo(function Consumer({node, id}) {
    trackRender(id);
    const theme = React.useContext(ThemeContext);
    React.useLayoutEffect(() => {
      log(`theme ${id} ${theme}`);
    }, [theme]);
    return createElement(
      'i',
      {title: theme},
      theme,
      renderChildren(node, id, 0)
    );
  });

  function Inputs({id}) {
    trackRender(id);
    const state = useCounter(id);
    return createElement(
      'label',
      null,
      createElement('input', {
        value: 'v' + state,
        disabled: state % 4 === 3,
        onChange() {},
      }),
      createElement('input', {
        type: 'checkbox',
        checked: state % 2 === 1,
        onChange() {},
      })
    );
  }

  // The ref changes with every second state, and the element with every fifth.
  function ElementWithRef({node, id}) {
    trackRender(id);
    const state = useCounter(id);
    const ref = React.useCallback(
      element => {
        log(`own ref ${id} ${state} ${element ? element.nodeName : null}`);
      },
      [state % 2]
    );
    return createElement(
      state % 5 === 4 ? 'em' : 'b',
      {ref},
      state,
      renderChildren(node, id, state)
    );
  }

  function Portal({node, id}) {
    trackRender(id);
    const state = useCounter(id);
    if (state % 3 === 2) {
      return null;
    }
    return ReactDOM.createPortal(
      createElement('aside', {title: state}, renderChildren(node, id, state)),
      document.getElementById('portal'),
      'portal' + id
    );
  }

  function SuspendingText({id, state}) {
    trackRender(id + '!');
    const key = id + ':' + state;
    if (!app.requests.has(key)) {
      const request = createRequest();
      app.requests.set(key, request);
      if (state <= (app.resolvedStates.get(id) || 0)) {
        request.resolve();
      }
    }
    React.use(app.requests.get(key).promise);
    return createElement('u', null, key);
  }

  function SuspenseBoundary({node, id}) {
    trackRender(id);
    if (app.time !== null) {
      app.time.boundaries.add(id);
    }
    const state = useCounter(id);
    return createElement(
      React.Suspense,
      {
        fallback: createElement('s', null, 'waiting for ', id),
        // The first time, it shows its fallback although it doesn't wait for anything.
        defer: app.time !== null && node.variant === 2,
      },
      createElement('q', null, state),
      state % 2 === 1 ? createElement(SuspendingText, {id, state}) : null,
      renderChildren(node, id, state)
    );
  }

  function StoreReader({node, id}) {
    trackRender(id);
    const value = React.useSyncExternalStore(
      // A new function every time, so React subscribes again.
      listener => {
        app.store.listeners.add(listener);
        log(`subscribe ${id}`);
        return () => {
          app.store.listeners.delete(listener);
          log(`unsubscribe ${id}`);
        };
      },
      () => app.store.value
    );
    React.useLayoutEffect(() => {
      log(`store ${id} ${value}`);
    }, [value]);
    return createElement('tt', null, value, renderChildren(node, id, value));
  }

  function ActivityBoundary({node, id}) {
    trackRender(id);
    const state = useCounter(id);
    return createElement(
      React.Activity,
      {mode: state % 2 === 1 ? 'hidden' : 'visible'},
      createElement('p', null, state),
      renderChildren(node, id, state)
    );
  }

  // Shows the error until it's clicked.
  class ErrorBoundary extends React.Component {
    state = {message: null};

    static getDerivedStateFromError(error) {
      return {message: error.message};
    }

    componentDidCatch(error) {
      log(`caught ${this.props.id} ${error.message}`);
    }

    render() {
      const {message} = this.state;
      if (message === null) {
        return this.props.children;
      }
      return createElement(
        'strong',
        {onClick: () => this.setState({message: null})},
        message
      );
    }
  }

  function ThrowingComponent({node, id}) {
    trackRender(id);
    const state = useCounter(id);
    if (state % 4 === 3) {
      throw new Error('error in ' + id);
    }
    return createElement('dfn', null, state, renderChildren(node, id, state));
  }

  function DeferredValue({node, id}) {
    trackRender(id);
    const state = useCounter(id);
    const deferred = React.useDeferredValue(state);
    React.useLayoutEffect(() => {
      log(`deferred ${id} ${deferred}`);
    }, [deferred]);
    return createElement(
      'var',
      null,
      state,
      '~',
      deferred,
      renderChildren(node, id, deferred)
    );
  }

  const MemoRow = React.memo(function MemoRow({id, value}) {
    trackRender(id);
    const state = useCounter(id);
    React.useEffect(() => {
      log(`row effect ${id} ${value}`);
    }, [value]);
    return createElement('li', {title: value}, state);
  });

  // The rows change their order, and a few of them get another value.
  function MemoRows({node, id}) {
    trackRender(id);
    const state = useCounter(id);
    const order = [0, 1, 2, 3, 4].filter(row => (state + row) % 4 !== 3);
    for (let i = 0; i < state % 3; i++) {
      order.push(order.shift());
    }
    return createElement(
      'ol',
      null,
      order.map(row =>
        createElement(MemoRow, {
          key: row,
          id: id + '#' + row,
          value: row % 3 === node.variant ? state : 0,
        })
      )
    );
  }

  // Its first child is the same component, but it's not always the only one.
  function OneOrMoreChildren({node, id, value}) {
    trackRender(id);
    const state = useCounter(id);
    const child = createElement(FunctionComponent, {
      node: {...node, children: node.children.slice(0, 1)},
      id: id + '/one',
      value,
    });
    const next = [
      [null, child],
      [child],
      [false, null, child, 'text'],
      [child, createElement('i', null, state)],
      [createElement('i', null, state), child],
    ][(state + node.variant) % 5];
    return createElement(
      node.passesValue ? 'div' : React.Fragment,
      null,
      createElement('article', null, ...next)
    );
  }

  const RowContext = React.createContext(0);

  class ClassReader extends React.Component {
    static contextType = ThemeContext;
    render() {
      trackRender(this.props.id);
      return createElement('u', null, 'class ', this.context);
    }
  }

  const HookReader = React.memo(function HookReader({id}) {
    trackRender(id);
    const theme = React.useContext(ThemeContext);
    React.useLayoutEffect(() => {
      log(`row theme ${id} ${theme}`);
      return () => log(`row theme cleanup ${id} ${theme}`);
    }, [id, theme]);
    return 'hook ' + theme;
  });

  const OtherReader = React.memo(function OtherReader({id}) {
    trackRender(id);
    return createElement('i', null, 'other ', React.useContext(RowContext));
  });

  const LazyReader = React.lazy(() => Promise.resolve({default: HookReader}));

  // Reads one, the other, both, or none of them, without being mounted again.
  function ChangingReader({id, reads}) {
    trackRender(id);
    const theme = reads % 2 === 1 ? React.use(ThemeContext) : '-';
    const other = reads > 1 ? React.use(RowContext) : '-';
    return createElement('small', null, theme, '/', other);
  }

  const readers = [
    id => createElement(HookReader, {id}),
    id => createElement(ClassReader, {id}),
    id => createElement(OtherReader, {id}),
    () => createElement('b', null, ThemeContext),
    () => createElement(ThemeContext.Consumer, null, theme => theme),
    id =>
      createElement(
        React.Suspense,
        {fallback: 'loading'},
        createElement(LazyReader, {id})
      ),
    id =>
      createElement(
        React.Activity,
        {mode: 'hidden'},
        createElement(HookReader, {id})
      ),
    id =>
      createElement(React.StrictMode, null, createElement(HookReader, {id})),
    id =>
      ReactDOM.createPortal(
        createElement(HookReader, {id}),
        document.getElementById('portal')
      ),
    id =>
      createElement(
        RowContext,
        {value: 'inside'},
        createElement(OtherReader, {id}),
        createElement(ClassReader, {id: id + '/2'})
      ),
    // It waits for data, and only reads the context once that's there.
    id =>
      createElement(
        React.Suspense,
        {fallback: 'waiting'},
        createElement(SuspendingText, {id: id + '/data', state: 1}),
        createElement(HookReader, {id})
      ),
    () => createElement(React.Fragment, null, 'theme ', ThemeContext),
  ];

  // With only these, a list can change without a fiber for it.
  const CONTEXT_AS_CHILD = 3;

  // Some change by themselves, so nothing above them renders.
  const RowThatChanges = React.memo(function RowThatChanges({node, id, index}) {
    trackRender(id);
    const state = useCounter(id);
    const kind = (node.id + index * 5 + state) % readers.length;
    return createElement(
      'li',
      null,
      createElement(
        'p',
        null,
        createElement(ChangingReader, {id: id + '/c', reads: state % 4}),
        state % 3 === 1 ? readers[kind](id + '/reader') : null
      )
    );
  });

  const RowWithReader = React.memo(function RowWithReader({id, kind}) {
    trackRender(id);
    return createElement('div', null, kind < 0 ? null : readers[kind](id));
  });

  function getRowsOfLongList(node, id, state) {
    const count = [34, 40, 65, 100][node.id % 4];
    // Which row gets a reader from above.
    const target = (node.id * 13 + state * 17) % count;
    const rows = Array.from({length: count}, (_, i) => {
      const key = node.variant === 2 && state % 5 === 4 ? count - i : i;
      const rowId = `${id}#${key}`;
      if (key % 19 === node.id % 19) {
        return createElement(RowThatChanges, {
          key,
          node,
          id: rowId,
          index: key,
        });
      }
      if (key % 7 === 3) {
        // Elements with only elements in them.
        return createElement(
          'li',
          {key, title: 'plain'},
          createElement('b', null)
        );
      }
      const kind =
        key === target
          ? node.variant === 1
            ? CONTEXT_AS_CHILD
            : (node.id + state) % readers.length
          : key === 1
            ? 0
            : -1;
      return node.passesValue && key % 7 === 4
        ? createElement(
            'li',
            {key},
            createElement(
              React.Fragment,
              null,
              kind < 0 ? null : readers[kind](rowId)
            )
          )
        : createElement(RowWithReader, {key, id: rowId, kind});
    });
    return rows;
  }

  // Its children are the rows.
  const ReadersInList = React.memo(function ReadersInList({node, id}) {
    trackRender(id);
    return getRowsOfLongList(node, id, useCounter(id));
  });

  // There's something around the rows.
  const ReadersInElements = React.memo(function ReadersInElements({node, id}) {
    trackRender(id);
    const state = useCounter(id);
    return createElement(
      'div',
      null,
      createElement(
        'ol',
        {title: state % 2},
        getRowsOfLongList(node, id, state)
      )
    );
  });

  // Updates are picked by their path, so with several paths, these change more often.
  function ReadersWithContexts({node, id}) {
    trackRender(id);
    const [theme, setTheme] = React.useState(0);
    const [other, setOther] = React.useState(0);
    useSetter(id + '/theme1', setTheme);
    useSetter(id + '/theme2', setTheme);
    useSetter(id + '/theme3', setTheme);
    useSetter(id + '/other1', setOther);
    useSetter(id + '/other2', setOther);
    // What's directly below the contexts matters, because the search for what reads them
    // begins at the first one that doesn't render.
    const [listState, setListState] = React.useState(0);
    useSetter(id + '/list', setListState);
    const listId = id + '/list';
    const element = React.useMemo(
      () =>
        createElement(
          'ol',
          {title: listState % 2},
          getRowsOfLongList(node, listId, listState)
        ),
      [node, listId, listState]
    );
    const kind = node.id % 5;
    return createElement(
      ThemeContext,
      {value: theme},
      createElement(
        RowContext,
        {value: other},
        createElement(
          'section',
          null,
          kind === 0
            ? createElement(ReadersInElements, {node, id: listId})
            : null,
          kind === 1 ? createElement(ReadersInList, {node, id: listId}) : null,
          kind === 2 ? createElement('div', null, element) : null,
          kind > 2 ? element : null,
          renderChildren(node, id, 0)
        )
      )
    );
  }

  // These only have a passive effect while their state is odd, and nothing else that
  // the passive phase has to visit.
  function PassiveEffect({id, state}) {
    React.useEffect(() => {
      log(`late effect ${id} ${state}`);
      return () => log(`late cleanup ${id} ${state}`);
    }, [id, state]);
    return null;
  }

  function LateEffect({id}) {
    trackRender(id);
    const state = useCounter(id);
    return createElement(
      'span',
      null,
      state % 2 === 1 ? createElement(PassiveEffect, {id, state}) : null
    );
  }

  // A boundary without any passive effects when it mounts. The first one can come from
  // an update around the boundary, which doesn't have to visit it, or from one inside.
  function BoundaryWithLateEffects({node, id}) {
    trackRender(id);
    const state = useCounter(id);
    return createElement(
      node.variant === 0 ? React.Suspense : React.Activity,
      node.variant === 0
        ? {fallback: null}
        : {mode: state % 3 === 2 ? 'hidden' : 'visible'},
      createElement('p', null, state),
      createElement(
        'div',
        null,
        state % 3 > 0 ? createElement(PassiveEffect, {id, state: 0}) : null
      ),
      createElement(LateEffect, {id: id + '/inside'})
    );
  }

  // Its children have no keys, and come and go with its state, or with the value of the
  // parent. So they can be added and removed without a fiber around them.
  function Toggle({node, id, value}) {
    trackRender(id);
    const state = useCounter(id);
    const shown = node.variant === 0 ? value : state;
    const children = node.children.map((child, i) =>
      (shown + i) % 2 === 0
        ? createElement(Node, {
            node: child,
            id: id + '/' + child.id,
            value: node.passesValue ? value : state,
          })
        : i % 3 === 2
          ? createElement('em', {title: shown}, shown)
          : null
    );
    return node.variant === 2
      ? createElement(
          React.Fragment,
          null,
          ...children,
          shown % 3 === 1 ? 'text' : null
        )
      : createElement(
          'nav',
          {title: shown},
          ...children,
          createElement('b', null, shown)
        );
  }

  // Two of the classes are different, so it shows which kind of animation was picked.
  function Animated({node, id, value}) {
    trackRender(id);
    const say = event => instance => {
      log(
        `${event} ${id} ${instance.name.startsWith('named') ? instance.name : ''}`
      );
    };
    return createElement(
      React.ViewTransition,
      {
        name:
          node.variant === 0 ? 'named' + (node.id % 5) + '-' + id : undefined,
        default: node.variant === 1 ? 'none' : 'auto',
        enter: 'enter' + node.id,
        exit: 'exit' + node.id,
        update: node.passesValue ? 'update' + value : undefined,
        onEnter: say('onEnter'),
        onExit: say('onExit'),
        onUpdate: say('onUpdate'),
        onShare: say('onShare'),
      },
      renderChildren(node, id, value)
    );
  }

  function Strict({node, id, value}) {
    trackRender(id);
    return createElement(
      React.StrictMode,
      null,
      renderChildren(node, id, value)
    );
  }

  function RendersConsumer({node, id, value}) {
    trackRender(id);
    const state = useCounter(id);
    return createElement(ThemeContext.Consumer, null, theme => {
      return node.variant === 0
        ? createElement('tt', {title: theme}, theme, state)
        : createElement(
            'tt',
            {title: theme},
            renderChildren(node, id, node.passesValue ? value : theme)
          );
    });
  }

  // An element or a component gets another key, next to others that keep theirs.
  function NewKey({node, id, value}) {
    trackRender(id);
    const state = useCounter(id);
    return createElement(
      'dl',
      null,
      createElement('dt', null, state),
      createElement(
        node.variant === 0 ? 'dd' : 'dd',
        {
          key: 'k' + (state % 4),
          ref: node.variant === 1 ? getStableRef(id) : undefined,
        },
        renderChildren(node, id, value)
      ),
      node.variant === 2 ? createElement('dd', {key: 'other'}, value) : null
    );
  }

  function InnerHTML({node, id}) {
    trackRender(id);
    const state = useCounter(id);
    return createElement('pre', {
      title: node.passesValue ? state : 0,
      ...(node.variant === 2 && state % 3 === 1
        ? {children: 'text' + state}
        : {
            dangerouslySetInnerHTML: {
              __html:
                '<b>' + (node.variant === 1 ? state >> 1 : state) + '</b>',
            },
          }),
    });
  }

  class Snapshot extends React.Component {
    getSnapshotBeforeUpdate() {
      const element = document.getElementById(this.props.id);
      const snapshot = element ? element.textContent.length : -1;
      log(`snapshot ${this.props.id} ${snapshot}`);
      return snapshot;
    }
    componentDidUpdate(_, __, snapshot) {
      log(`snapshotted ${this.props.id} ${snapshot}`);
    }
    render() {
      const {node, id, value} = this.props;
      trackRender(id);
      return createElement(
        'figure',
        {id, title: value},
        renderChildren(node, id, value)
      );
    }
  }

  // Something that has more to do once it's on the page is added next to other elements.
  function Images({node, id, value}) {
    trackRender(id);
    const state = useCounter(id);
    return createElement(
      'menu',
      null,
      Array.from({length: state % 4}, (_, i) =>
        createElement(
          'li',
          {key: i},
          i,
          i % 2
            ? createElement('img', {alt: 'x' + i})
            : node.variant === 0
              ? createElement('button', {autoFocus: true}, 'focus')
              : null
        )
      ),
      renderChildren(node, id, value)
    );
  }

  // Rows with keys that are added, removed and replaced anywhere, but rarely move.
  function KeyedRows({node, id, value}) {
    trackRender(id);
    const state = useCounter(id);
    const rows = [];
    for (let i = 0; i < 6; i++) {
      if (((state * 7 + i * 5) >> 1) % 3 !== 0) {
        rows.push(i + (node.variant === 1 ? state % 2 : 0));
      }
    }
    if (node.variant === 2 && state % 4 === 3) {
      rows.reverse();
    }
    const items = rows.map(row =>
      createElement(
        row % 3 === 0 && node.passesValue ? KeyedRow : 'li',
        {
          key: row,
          id: row % 3 === 0 && node.passesValue ? id + '~' + row : undefined,
          title: row,
        },
        row % 3 === 0 && node.passesValue ? state : [row, ' ', state]
      )
    );
    return createElement(
      'ol',
      null,
      node.passesValue ? [items] : items,
      node.variant === 0 ? renderChildren(node, id, value) : null
    );
  }

  function KeyedRow({id, title, children}) {
    trackRender(id);
    const first = React.useRef(children);
    React.useLayoutEffect(() => {
      log(`row ${id} ${children} since ${first.current}`);
      return () => log(`row cleanup ${id} ${children}`);
    }, [id, children]);
    return createElement('li', {title}, title, children);
  }

  // More rows than what's searched one by one. A few of them come and go in each update,
  // next to others that change on their own.
  const contextReader = createElement(ReadsContext);

  function ReadsContext() {
    const theme = React.useContext(ThemeContext);
    const [first] = React.useState(theme);
    React.useLayoutEffect(() => {
      log(`reads ${theme} since ${first}`);
      return () => log(`read ${theme}`);
    }, [theme, first]);
    return createElement('var', null, theme, ' ', first);
  }

  function LongRow({id, value, isEmpty}) {
    trackRender(id);
    // If every row could be updated on its own, the lists themselves would hardly be.
    const [state, setState] = React.useState(0);
    useSetter(id.endsWith('~20') || id.endsWith('~33') ? id : null, setState);
    const first = React.useRef(value);
    React.useLayoutEffect(() => {
      log(`long row ${id} ${value} ${state} since ${first.current}`);
      return () => log(`long row cleanup ${id} ${value} ${state}`);
    }, [id, value, state]);
    React.useEffect(() => {
      log(`long row effect ${id}`);
      return () => log(`long row effect cleanup ${id}`);
    }, [id]);
    return isEmpty === state % 2
      ? null
      : createElement('li', {title: state}, id, value, first.current);
  }

  const MemoLongRow = React.memo(LongRow);

  class LongClassRow extends React.Component {
    componentDidMount() {
      log(`long class mount ${this.props.id}`);
    }
    componentDidUpdate(prevProps) {
      log(`long class ${this.props.id} ${prevProps.value} ${this.props.value}`);
    }
    componentWillUnmount() {
      log(`long class unmount ${this.props.id}`);
    }
    render() {
      trackRender(this.props.id);
      return createElement('li', null, this.props.value, contextReader);
    }
  }

  function createLongRow(node, id, i, state) {
    const key = 'r' + i;
    const rowId = id + '~' + i;
    let kind = (i * 5 + node.id) % 16;
    if (node.id % 4 !== 0 && kind >= 8 && kind <= 12) {
      // If one of these comes or goes, the whole list is updated in another way. So most
      // lists only have one of them, which stays.
      kind = i === 20 && node.id % 4 === 1 ? 8 + (node.id % 3) : 13;
    }
    // The same if something in a row changes that can't be updated without a fiber.
    const isSimple = node.id % 4 > 1;
    switch (kind) {
      case 0:
        return createElement('li', {key, ref: getStableRef(rowId)}, i);
      case 1:
        return createElement(LongRow, {key, id: rowId, value: state});
      case 2:
        return createElement(MemoLongRow, {key, id: rowId, value: state >> 2});
      case 3:
        return createElement(LongRow, {
          key,
          id: rowId,
          value: state >> 1,
          isEmpty: 0,
        });
      case 4:
        return createElement(
          React.Fragment,
          {key},
          createElement('li', null, i),
          state % 3 === 0 ? createElement('li', null, state) : null,
          createElement(LongRow, {id: rowId, value: 0, isEmpty: 1})
        );
      case 5:
        return createElement(
          ThemeContext.Provider,
          {key, value: isSimple ? i : state + i},
          contextReader,
          createElement('li', null, contextReader)
        );
      case 6:
        return createElement(isSimple && i % 3 > 0 ? LongRow : LongClassRow, {
          key,
          id: rowId,
          value: state,
          ref:
            node.variant === 0 && !isSimple ? getStableRef(rowId) : undefined,
        });
      case 7:
        return createElement('li', {key}, createElement('input', {title: i}));
      case 8:
        return createElement(
          node.passesValue ? React.Suspense : React.Fragment,
          {key},
          createElement(MemoLongRow, {id: rowId, value: state >> 1})
        );
      case 9:
        return createElement(
          React.Activity || React.Fragment,
          {key, mode: (state + i) % 5 === 0 ? 'hidden' : 'visible'},
          createElement(LongRow, {id: rowId, value: state >> 1})
        );
      case 10:
        return createElement(
          'li',
          {key},
          ReactDOM.createPortal(
            createElement(LongRow, {id: rowId, value: state}),
            getPortalOf(id)
          ),
          i
        );
      case 11:
        return node.variant === 2
          ? ReactDOM.createPortal(
              createElement(LongRow, {id: rowId, value: state}),
              getPortalOf(id),
              key
            )
          : createElement('li', {key}, [
              createElement('i', {key: 'a'}, state),
              state % 2 === 0 ? createElement('i', {key: 'b'}, i) : null,
            ]);
      case 12:
        return createElement(
          state % 7 === 3 ? 'div' : 'li',
          {key, id: rowId},
          i
        );
      default:
        return createElement('li', {key, className: 'c' + (state >> 2)}, i);
    }
  }

  const portalsOfLists = new Map();
  function getPortalOf(id) {
    let element = portalsOfLists.get(id);
    if (element === undefined) {
      element = document.createElement('aside');
      document.body.appendChild(element);
      portalsOfLists.set(id, element);
    }
    return element;
  }

  function LongList({node, id, value}) {
    trackRender(id);
    const state = useCounter(id);
    const items = [];
    const count = 36 + node.id;
    for (let i = 0; i < count; i++) {
      const isShown =
        i === 20 ||
        (node.passesValue && state % 5 === 4
          ? i % 2 === 0
          : (i * 13 + state * 17) % 23 > 2 || (i + state) % 4 === 0);
      if (isShown) {
        items.push(createLongRow(node, id, i, state));
      } else if (i % 5 === 0) {
        items.push(null);
      }
      if (node.variant === 1 && i % 9 === 0) {
        // They have no key, so they stay in their place.
        items.push(state % 3 === 0 ? 'text' : state % 3 === 1 ? null : i);
      }
    }
    if (state % 9 === 7) {
      items.push(items.shift());
    }
    const list = node.variant === 2 ? [items] : items;
    return createElement(
      'section',
      // A list that has changed once is updated in another way for a while.
      {key: state >> 1, title: node.passesValue ? value : 0},
      createElement(
        'ul',
        null,
        list,
        node.passesValue ? renderChildren(node, id, value) : null
      ),
      createElement(
        'ol',
        null,
        ...items.slice(0, 40).map((_, i) =>
          (i + state) % 6 === 0
            ? null
            : createElement(
                'u',
                {
                  key:
                    (i * 7 + state) % 3 === 0
                      ? undefined
                      : 'u' + (i - (state % 3)),
                },
                i
              )
        )
      ),
      state % 2 === 0 ? createElement('b', null, state) : null
    );
  }

  const MemoWithoutContext = React.memo(function MemoWithoutContext({
    node,
    id,
  }) {
    trackRender(id);
    return createElement('address', null, renderChildren(node, id, 0));
  });

  function BigAdd({node, id, value}) {
    trackRender(id);
    const state = useCounter(id);
    return createElement(
      'dir',
      null,
      state % 2 === 1
        ? Array.from({length: 30}, (_, i) =>
            createElement(
              'q',
              {key: i},
              createElement('i', null, i),
              i === 20 && node.variant === 0
                ? createElement(MemoWithoutContext, {node, id: id + '*'})
                : 'x'
            )
          )
        : null
    );
  }

  function RevealTogether({node, id}) {
    trackRender(id);
    const state = useCounter(id);
    return createElement(
      React.unstable_SuspenseList || React.SuspenseList,
      {
        revealOrder: ['forwards', 'backwards', 'together'][node.variant],
        tail:
          node.variant < 2
            ? node.passesValue
              ? 'collapsed'
              : 'hidden'
            : undefined,
      },
      node.children.map(child =>
        createElement(SuspenseBoundary, {
          key: child.id,
          node: child,
          id: id + '/' + child.id,
        })
      ),
      ...[]
    );
  }

  const tools = {
    log,
    trackRender,
    renderChildren,
    ThemeContext,
    useCounter,
    useFormStatus: ReactDOM.useFormStatus,
    getPathProps: () => null,
    createPortal: children =>
      ReactDOM.createPortal(children, document.getElementById('portal')),
    waitForAction: () => app.actions.wait(),
    countsChanges: app.time === null,
  };
  const shared = createSharedComponents(React, tools);
  const inputs = createInputComponents(React, tools);

  // None of these levels has anything to do for an update of what's inside.
  const MemoLevel = React.memo(({children}) =>
    createElement('u', null, children)
  );
  const ForwardedLevel = React.forwardRef(({children}, ref) =>
    createElement('i', {ref}, children)
  );
  class ClassLevel extends React.Component {
    static contextType = ThemeContext;
    render() {
      return createElement('b', {lang: this.context}, this.props.children);
    }
  }
  const OtherContext = React.createContext(0);
  const levels = [
    child => createElement('div', null, child, 'after'),
    child => createElement(MemoLevel, null, child),
    child => [createElement(React.Fragment, {key: 'a'}, child), null],
    child => createElement(OtherContext, {value: 'same'}, child),
    child => createElement(ForwardedLevel, null, child),
    child => createElement(ClassLevel, null, child),
    child => createElement(React.Suspense, {fallback: 'waiting'}, child),
    child => createElement('p', null, 'before', child),
    child => createElement(React.Activity, null, child),
    child => createElement(React.StrictMode, null, child),
    child => createElement(ThemeContext.Consumer, null, () => child),
    child => createElement(React.Profiler, {id: 'p', onRender() {}}, child),
  ];

  // Memoized, so that only updates of what's inside get there.
  const Deep = React.memo(function Deep({node, id}) {
    trackRender(id);
    const state = useCounter(id);
    const count = [3, 12, 40, 97, 103, 150][node.id % 6];
    // Most apps don't have a boundary or a profiler around everything.
    const kindCount = node.passesValue ? levels.length : 8;
    let child = createElement(DeepContent, {node, id, value: state});
    for (let i = 0; i < count; i++) {
      child = levels[(node.id + i * (1 + node.variant)) % kindCount](child);
    }
    return child;
  });

  const DeepContent = React.memo(function DeepContent({node, id, value}) {
    trackRender(id + '/content');
    const state = useCounter(id + '/content');
    const theme = React.useContext(ThemeContext);
    useLoggedEffects(node, id + '/content', state);
    React.useLayoutEffect(() => {
      // An update from an effect, of something above or next to it.
      if (state % 4 === 3) {
        const ids = [...app.setters.keys()].sort();
        const other = ids[(node.id * 31 + state) % ids.length];
        log(`effect of ${id} updates ${other}`);
        app.setters.get(other)(count => count + 1);
      }
    }, [state]);
    return createElement(
      React.Fragment,
      null,
      createElement('em', {title: theme}, value, ' ', state),
      state % 3 === 1
        ? createElement(shared.Leaf, {id: id + '/leaf', value: 0})
        : null,
      renderChildren(node, id, node.passesValue ? state : 0)
    );
  });

  // Components that don't use `value` don't get it, so that memo can skip them.
  // Some get only two different values, for the same reason.
  function Node({node, id, value}) {
    if (app.time !== null) {
      app.time.kinds.set(id, node.kind);
    }
    switch (node.kind) {
      case 'host':
        // Not a component of its own, so that `Node` returns the element.
        return HostElement({node, id, value});
      case 'function':
        return createElement(FunctionComponent, {node, id, value});
      case 'memo':
        return createElement(MemoComponent, {node, id, value: value % 2});
      case 'class':
        return createElement(ClassComponent, {node, id, value});
      case 'pure':
        return createElement(PureClassComponent, {
          node,
          id,
          value: value % 2,
        });
      case 'list':
        return createElement(List, {node, id});
      case 'fragment':
        return createElement(
          React.Fragment,
          null,
          'f',
          renderChildren(node, id, value)
        );
      case 'provider':
        return createElement(Provider, {node, id});
      case 'consumer':
        return createElement(Consumer, {node, id});
      case 'input':
        return createElement(Inputs, {id});
      case 'ref':
        return createElement(ElementWithRef, {node, id});
      case 'portal':
        return createElement(Portal, {node, id});
      case 'suspense':
        return createElement(SuspenseBoundary, {node, id});
      case 'store':
        return createElement(StoreReader, {node, id});
      case 'activity':
        return createElement(ActivityBoundary, {node, id});
      case 'error':
        return createElement(
          ErrorBoundary,
          {id},
          createElement(ThrowingComponent, {node, id})
        );
      case 'deferred':
        return createElement(DeferredValue, {node, id});
      case 'toggle':
        return createElement(Toggle, {node, id, value});
      case 'memorows':
        return createElement(MemoRows, {node, id});
      case 'longrows':
        return createElement(LongList, {node, id, value});
      case 'single':
        return createElement(OneOrMoreChildren, {node, id, value});
      case 'longlists':
        return createElement(ReadersWithContexts, {node, id});
      case 'children':
        return createElement(shared.AllKindsOfChildren, {node, id, value});
      case 'inputs':
        return createElement(inputs.Input, {node, id, value});
      case 'editable':
        return createElement(shared.EditableText, {node, id});
      case 'forms':
        return createElement(shared.FormWithAction, {node, id, value});
      case 'throws':
        return createElement(shared.ErrorsOfChildren, {node, id, value});
      case 'lateeffect':
        return createElement(BoundaryWithLateEffects, {node, id});
      case 'strict':
        return createElement(Strict, {node, id, value});
      case 'contextconsumer':
        return createElement(RendersConsumer, {node, id, value});
      case 'newkey':
        return createElement(NewKey, {node, id, value});
      case 'html':
        return createElement(InnerHTML, {node, id});
      case 'snapshot':
        return createElement(Snapshot, {node, id, value});
      case 'image':
        return createElement(Images, {node, id, value});
      case 'keyed':
        return createElement(KeyedRows, {node, id, value});
      case 'bigadd':
        return createElement(BigAdd, {node, id, value});
      case 'memocontext':
        return createElement(MemoWithoutContext, {node, id});
      case 'viewtransition':
        return createElement(Animated, {node, id, value});
      case 'suspenselist':
        return createElement(RevealTogether, {node, id});
      case 'deep':
        return createElement(Deep, {node, id});
      default:
        throw new Error('Unknown kind: ' + node.kind);
    }
  }

  return Node;
}

// -----------------------------------------------------------------------------
// Running an app with one version
// -----------------------------------------------------------------------------

// Puts one build into a single script. Running that gives a fresh copy of React,
// so each app starts without anything from the one before.
async function loadVersion(name, folder) {
  const result = await esbuild.build({
    stdin: {
      contents: `
        const Scheduler = require('scheduler');
        // React keeps its functions, so this has to be before it.
        if (globalThis.onSchedulerLoad) {
          globalThis.onSchedulerLoad(Scheduler);
        }
        module.exports = {
          React: require('react'),
          ReactDOM: require('react-dom'),
          ReactDOMClient: require('react-dom/client'),
          Scheduler,
        };`,
      resolveDir: folder,
    },
    // React DOM requires these too, and has to get the same ones.
    alias: {
      react: path.join(folder, 'react'),
      'react-dom': path.join(folder, 'react-dom'),
      scheduler: path.join(folder, 'scheduler/unstable_mock.js'),
    },
    define: {
      'process.env.NODE_ENV': IS_DEV ? '"development"' : '"production"',
    },
    bundle: true,
    write: false,
    format: 'iife',
    banner: STRICT,
    globalName: 'version',
  });
  const code = result.outputFiles[0].text + '\nreturn version;';
  return {name, folder, code, createReact: new Function(code)};
}

// React expects a browser, so this puts the globals it uses in place. Returns a
// function that puts the previous ones back.
function installGlobals(window, clock, reportError) {
  window.reportError = reportError;
  const globals = {
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
    reportError,
    // compare-apps-in-browser.js runs this in a page that has all of these.
    ...(window !== globalThis && {
      window,
      self: window,
      document: window.document,
      navigator: window.navigator,
      FormData: window.FormData,
      HTMLFormElement: window.HTMLFormElement,
    }),
  };
  const previous = new Map();
  for (const name in globals) {
    previous.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, {
      value: globals[name],
      configurable: true,
      writable: true,
    });
  }
  return () => {
    previous.forEach((descriptor, name) => {
      if (descriptor === undefined) {
        delete globalThis[name];
      } else {
        Object.defineProperty(globalThis, name, descriptor);
      }
    });
  };
}

// React schedules its work in a microtask, so a render only starts after this.
async function waitForMicrotasks(count = 3) {
  for (let i = 0; i < count; i++) {
    await null;
  }
}

// Does all the work that's left, including what's started by promises and what
// waits for a while, like retries of Suspense boundaries.
async function finishAllWork({Scheduler, clock, app}) {
  let idleCount = 0;
  // Without `time`, this is always enough.
  const maxCount = app.time === null ? 8 : 200;
  for (let i = 0; i < maxCount; i++) {
    Scheduler.unstable_flushAllWithoutAsserting();
    Scheduler.unstable_clearLog();
    await waitForMicrotasks(6);
    await new Promise(resolve => setImmediate(resolve));
    Scheduler.unstable_advanceTime(600);
    clock.runDueTimers();
    if (app.time !== null) {
      const isIdle = !Scheduler.unstable_hasPendingWork() && !clock.hasTimers();
      idleCount = isIdle ? idleCount + 1 : 0;
      if (idleCount === 8) {
        return;
      }
    }
  }
  if (app.time !== null) {
    app.time.onNeverEnds();
  }
}

// Lets some time pass while there's work left.
async function wait({Scheduler, clock}, delay) {
  Scheduler.unstable_advanceTime(delay);
  clock.runDueTimers();
  await waitForMicrotasks();
}

// What's compared after each step. This also empties the logs for the next one.
function saveStep(session, description) {
  const {app, window, reportedErrors, devTools} = session;
  if (devTools !== null) {
    inspectComponents(devTools, session.devToolsRandom);
    reportedErrors.push(
      ...devTools.errors.splice(0).map(error => `DevTools, ${error}`)
    );
  }
  if (app.time !== null) {
    // They're in the order in which they were added.
    const portal = window.document.getElementById('portal');
    const html = [...portal.childNodes].map(
      node => node.outerHTML ?? node.textContent
    );
    session.portals = html.sort().join('');
  }
  const inputs = [
    ...window.document.querySelectorAll(
      app.time === null ? 'input' : '#root input'
    ),
  ];
  session.steps.push({
    description,
    html: (app.time === null
      ? window.document.body.innerHTML
      : window.document.getElementById('root').innerHTML + session.portals
    )
      // A view transition leaves an empty style where it only measured something.
      .replaceAll(' style=""', '')
      // It's always important. jsdom only writes that once the style changes again.
      .replaceAll('display: none !important', 'display: none'),
    inputs: inputs.map(
      input => `${input.value} ${input.checked} ${input.disabled}`
    ),
    log: app.log.splice(0).filter(
      line =>
        app.time === null ||
        // An urgent update can skip a view transition, and that depends on the time.
        (/^(uncaught|recoverable) /.test(line) && !/abort|skip/i.test(line))
    ),
    errors: reportedErrors.splice(0),
  });
}

// Steps call this right after their last update, without waiting for anything
// before it. Otherwise React could already start on what's left.
async function finishStep(session, description) {
  await finishAllWork(session);
  if (session.app.time !== null) {
    // Only what waits for nothing has to be the same.
    await resolveAllRequests(session);
    const {setters, time} = session.app;
    const lost = time.findLostUpdates(
      (id, setState) => setters.get(id) === setState
    );
    session.reportedErrors.push(...lost);
  }
  saveStep(session, description);
}

// Does one random thing to the app. It's picked from what's on the page, so both
// versions get the same update as long as they were the same before.
function doRandomStep(session) {
  const {random, app, window} = session;
  // An update can unmount other components, so remember what there was.
  const setters = new Map(app.setters);
  const ids = [...setters.keys()].sort();
  const pickIds = count =>
    Array.from({length: count}, () => ids[random(ids.length)]);
  const update = idsToUpdate => {
    idsToUpdate.forEach(id => {
      const setState = setters.get(id);
      setState(count => count + 1);
      if (app.time !== null) {
        app.time.onUpdate(setState);
      }
    });
  };

  if (usesForms(session.options.features) && random(3) === 0) {
    const step = pickFormStep(session, window.document);
    if (step !== null) {
      return doFormStep(session, step, pickIds, update);
    }
  }
  if (app.time !== null && random(4) > 0) {
    return doSeveralThings(session, pickIds, update);
  }
  const kind = random(10);
  if (
    app.time === null &&
    session.options.features.includes('deep') &&
    random(2) === 0
  ) {
    return mixUpdates(session, pickIds, update);
  }
  if (kind < 2) {
    return updateSynchronously(session, pickIds, update);
  }
  if (kind < 8) {
    return interruptTransition(session, pickIds, update);
  }
  if (kind === 8) {
    return clickRandomElement(session);
  }
  return updateStore(session);
}

// Sometimes there's an urgent update right after the action started, or while it waits. It
// can't stop in the middle of a render. One with less left to do would show the result
// before the urgent update, and the other one after it.
async function doFormStep(session, step, pickIds, update) {
  const {random, app, ReactDOM, options} = session;
  // An error shows at once here, and in React without this branch only after the action.
  const canThrow = ['throws', 'error'].some(name =>
    options.features.includes(name)
  );
  const when = canThrow ? 2 : random(3);
  const ids = pickIds(1 + random(2));
  let {description} = step;
  step.run();
  if (when === 1) {
    await finishAllWork(session);
  }
  if (when < 2) {
    ReactDOM.flushSync(() => update(ids));
    description += `, urgently update ${ids.join(', ')}`;
  }
  await finishAllWork(session);
  // The next action of a form only starts when the one before it is done.
  while (app.actions.finish()) {
    await finishAllWork(session);
  }
  saveStep(session, description);
}

function updateSynchronously(session, pickIds, update) {
  const {random, ReactDOM} = session;
  const ids = pickIds(1 + random(3));
  ReactDOM.flushSync(() => update(ids));
  return finishStep(session, `update ${ids.join(', ')}`);
}

// Starts a transition, stops it after a few components, and then does an urgent
// update before the transition can continue.
async function interruptTransition(session, pickIds, update) {
  const {random, app, React, ReactDOM, Scheduler, options} = session;
  const transitionIds = pickIds(2 + random(5));
  const urgentIds = pickIds(1 + random(2));
  // Always pick this number, so that the option doesn't change the other ones.
  const interruptAgain = random(2) === 1 && options.interruptTwice;

  React.startTransition(() => {
    update(transitionIds);
    session.updateTail();
  });
  await waitForMicrotasks();
  const renderCountBefore = app.renderCount;
  const componentCount = 1 + random(14);
  // It counts what was logged since the last time this was cleared.
  Scheduler.unstable_clearLog();
  Scheduler.unstable_flushNumberOfYields(componentCount);
  if (
    Scheduler.unstable_hasPendingWork() &&
    app.renderCount > renderCountBefore
  ) {
    session.interruptedCount++;
  }
  const delay = app.time === null ? 0 : pickDelay(random);
  if (app.time !== null) {
    await wait(session, delay);
  }
  ReactDOM.flushSync(() => update(urgentIds));
  let description =
    `start a transition that updates ${transitionIds.join(', ')}, ` +
    `stop after ${componentCount} components, ` +
    (app.time === null ? '' : `wait ${delay} ms, `) +
    `urgently update ${urgentIds.join(', ')}`;

  if (interruptAgain) {
    const nextComponentCount = 1 + random(14);
    await waitForMicrotasks();
    // It counts what was logged since the last time this was cleared.
    Scheduler.unstable_clearLog();
    Scheduler.unstable_flushNumberOfYields(nextComponentCount);
    const nextUrgentIds = pickIds(1);
    ReactDOM.flushSync(() => update(nextUrgentIds));
    description +=
      `, stop after ${nextComponentCount} more, ` +
      `urgently update ${nextUrgentIds[0]}`;
  }
  return finishStep(session, description);
}

// The boundaries that show their fallback.
function getWaitingBoundaries({window}) {
  return [...window.document.querySelectorAll('s')].map(fallback =>
    fallback.textContent.replace('waiting for ', '')
  );
}

function resolveBoundary(app, id) {
  const resolvedState = (app.resolvedStates.get(id) || 0) + 4;
  app.resolvedStates.set(id, resolvedState);
  app.requests.forEach((request, key) => {
    const split = key.lastIndexOf(':');
    if (
      !request.isDone &&
      key.slice(0, split) === id &&
      Number(key.slice(split + 1)) <= resolvedState
    ) {
      request.resolve();
    }
  });
}

// Transitions, urgent updates and data arrive one after the other, before what they
// started is done, and time passes in between.
async function doSeveralThings(session, pickIds, update) {
  const {random, app, React, ReactDOM, Scheduler} = session;
  const parts = [];
  const boundaries = [...app.time.boundaries].sort();
  const updated = new Set();
  for (let i = 2 + random(4); i > 0; i--) {
    const kind = random(boundaries.length > 0 ? 6 : 4);
    const ids = app.time.pickIndependent(pickIds(1 + random(4)), updated);
    const id = boundaries[random(boundaries.length)];
    const componentCount = 1 + random(20);
    const delay = pickDelay(random);
    if (kind < 3) {
      React.startTransition(() => {
        update(ids);
        session.updateTail();
      });
      parts.push(`start a transition that updates ${ids.join(', ')}`);
    } else if (kind === 3) {
      ReactDOM.flushSync(() => update(ids));
      parts.push(`urgently update ${ids.join(', ')}`);
    } else {
      resolveBoundary(app, id);
      parts.push(`resolve what ${id} waits for`);
    }
    await waitForMicrotasks(6);
    const renderCountBefore = app.renderCount;
    Scheduler.unstable_clearLog();
    Scheduler.unstable_flushNumberOfYields(componentCount);
    if (
      Scheduler.unstable_hasPendingWork() &&
      app.renderCount > renderCountBefore
    ) {
      session.interruptedCount++;
      if (kind > 3) {
        app.time.onInterruptedRetry();
      }
    }
    await wait(session, delay);
    parts.push(`stop after ${componentCount} components`, `wait ${delay} ms`);
  }
  return finishStep(session, parts.join(', '));
}

// Several updates with different priorities. Some come in the middle of a render, for what
// has rendered already and for what hasn't.
async function mixUpdates(session, pickIds, update) {
  const {random, React, ReactDOM, Scheduler} = session;
  const descriptions = [];
  const count = 2 + random(3);
  for (let i = 0; i < count; i++) {
    const ids = pickIds(1 + random(3));
    const kind = random(4);
    if (kind === 0) {
      ReactDOM.flushSync(() => update(ids));
    } else if (kind === 1) {
      update(ids);
    } else {
      React.startTransition(() => {
        update(ids);
        session.updateTail();
      });
    }
    const name = ['urgently', 'normally', 'in a transition'][Math.min(kind, 2)];
    descriptions.push(`${name} update ${ids.join(', ')}`);
    if (random(2) === 0) {
      const componentCount = 1 + random(10);
      await waitForMicrotasks();
      Scheduler.unstable_clearLog();
      Scheduler.unstable_flushNumberOfYields(componentCount);
      descriptions.push(`stop after ${componentCount} components`);
    }
  }
  return finishStep(session, descriptions.join(', '));
}

function clickRandomElement(session) {
  const {random, window} = session;
  const elements = window.document.querySelectorAll('#root *');
  if (elements.length === 0) {
    return finishStep(session, 'nothing to click');
  }
  const index = random(elements.length);
  elements[index].dispatchEvent(
    new window.MouseEvent('click', {bubbles: true, cancelable: true})
  );
  return finishStep(session, `click element ${index}`);
}

function updateStore(session) {
  const {app, ReactDOM} = session;
  app.store.value++;
  const listeners = [...app.store.listeners];
  ReactDOM.flushSync(() => listeners.forEach(listener => listener()));
  return finishStep(session, 'update the store');
}

function getWaitingRequests(app) {
  return [...app.requests.keys()]
    .sort()
    .map(key => app.requests.get(key))
    .filter(request => !request.isDone);
}

async function resolveAllRequests(session) {
  // Components can suspend again on something else, but not forever.
  for (let i = 0; i < 10; i++) {
    const waiting = getWaitingRequests(session.app);
    if (waiting.length === 0) {
      return;
    }
    waiting.forEach(request => request.resolve());
    await finishAllWork(session);
  }
}

async function runSteps(session, trees) {
  const {random, app, window, React, ReactDOMClient} = session;
  const Node = createComponents(session, app, window.document);
  const container = window.document.getElementById('root');
  const createRoot = element =>
    ReactDOMClient.createRoot(element, {
      onUncaughtError: error => app.log.push('uncaught ' + error.message),
      onCaughtError() {},
      onRecoverableError: error => app.log.push('recoverable ' + error.message),
    });
  const roots =
    trees.length === 1
      ? [createRoot(container)]
      : trees.map(() =>
          createRoot(
            container.appendChild(window.document.createElement('div'))
          )
        );
  // A version that renders components earlier can be done after the last one, and commit
  // before the urgent update. So there are always more components left than it stops
  // after. They come last, and render in every transition.
  const Tail = ({value}) => {
    session.Scheduler.log('tail');
    return React.createElement('wbr', {title: value});
  };
  const Tails = () => {
    const [state, setState] = React.useState(0);
    // Only the first one, because DevTools also calls this to find its hooks, and
    // then setState does nothing.
    session.updateTail ??= () => setState(count => count + 1);
    return Array.from({length: 40}, (_, i) =>
      React.createElement(Tail, {key: i, value: state})
    );
  };
  roots.forEach((root, i) => {
    root.render(
      React.createElement(
        IS_DEV ? React.StrictMode : React.Fragment,
        null,
        React.createElement(Node, {
          node: trees[i],
          id: i === 0 ? 'r' : 'q',
          value: 0,
        }),
        i === 0 ? React.createElement(Tails) : null
      )
    );
  });
  await finishStep(session, 'mount');

  for (let i = 0; i < STEPS_PER_APP; i++) {
    if (app.setters.size === 0) {
      // An error unmounted everything.
      break;
    }
    await doRandomStep(session);

    if (random(3) === 0) {
      // Which requests there are depends on what rendered so far, and that can be
      // different. So this picks one of the fallbacks on the page.
      const fallbacks = getWaitingBoundaries(session);
      const index = random(1000);
      if (fallbacks.length > 0) {
        const id = fallbacks[index % fallbacks.length];
        resolveBoundary(app, id);
        await finishStep(session, `resolve what ${id} waits for`);
      }
    }
  }

  await resolveAllRequests(session);
  saveStep(session, 'resolve all promises');
  roots.forEach(root => root.unmount());
  await finishStep(session, 'unmount');
}

// Stands in for the browser. It logs which elements have a name and a class before and
// after the update. What changes its text also changes its size, and moves what's after it.
function installViewTransitions(window, log) {
  const {document, Element} = window;
  const getNames = () =>
    [...document.querySelectorAll('*')].flatMap((element, i) => {
      const {viewTransitionName, viewTransitionClass} = element.style;
      return viewTransitionName
        ? [
            `${i} ${element.tagName} ${
              viewTransitionName.startsWith('named') ||
              viewTransitionName === 'root' ||
              viewTransitionName === 'none'
                ? viewTransitionName
                : 'auto'
            } ${viewTransitionClass || ''}`,
          ]
        : [];
    });
  Element.prototype.animate = () => ({
    cancel() {},
    finished: Promise.resolve(),
  });
  Element.prototype.getAnimations = () => [];
  // Where the text of each element starts and ends, until something changes.
  let positions = null;
  const observer = new window.MutationObserver(() => {});
  observer.observe(document, {
    childList: true,
    characterData: true,
    subtree: true,
  });
  const getPositions = () => {
    if (observer.takeRecords().length > 0 || positions === null) {
      positions = new Map();
      let end = 0;
      const visit = node => {
        const start = end;
        if (node.nodeType === 3) {
          end += node.data.length;
        }
        for (
          let child = node.firstChild;
          child !== null;
          child = child.nextSibling
        ) {
          visit(child);
        }
        positions.set(node, [start, end]);
      };
      visit(document.documentElement);
    }
    return positions;
  };
  Element.prototype.getBoundingClientRect = function () {
    const [top, end] = getPositions().get(this) || [0, 0];
    const bottom = end + 1;
    return {
      x: 0,
      y: top,
      left: 0,
      top,
      width: 100,
      height: bottom - top,
      right: 100,
      bottom,
    };
  };
  Object.defineProperty(document, 'fonts', {
    value: {status: 'loaded', ready: Promise.resolve()},
  });
  window.innerHeight = 1e6;
  window.CSS = {escape: string => string};
  globalThis.CSS = window.CSS;
  globalThis.getComputedStyle = window.getComputedStyle = element => ({
    display:
      element.style.display ||
      (/^(DIV|P|UL|LI|NAV|SECTION|ASIDE)$/.test(element.tagName)
        ? 'block'
        : 'inline'),
    position: 'static',
    clipPath: 'none',
    overflow: 'visible',
    filter: 'none',
    mixBlendMode: 'normal',
    contain: 'none',
    mask: 'none',
    borderRadius: '0px',
  });
  document.startViewTransition = ({update}) => {
    log('transition before: ' + getNames().join(', '));
    const finished = Promise.resolve().then(async () => {
      await update();
      log('transition after: ' + getNames().join(', '));
    });
    return {ready: finished, finished, skipTransition() {}};
  };
}

// Makes up the app of this seed, and runs it with one version.
async function runApp(version, seed, options) {
  const {window} = new JSDOM(
    '<!doctype html><body><div id="root"></div><div id="portal"></div></body>',
    {pretendToBeVisual: true}
  );
  const reportedErrors = [];
  const clock = createClock(() => session.Scheduler.unstable_now());
  const restoreGlobals = installGlobals(window, clock, error => {
    reportedErrors.push(String((error && error.message) || error));
  });
  // Before React, because React looks for it when it starts.
  const devTools =
    version.devToolsFile === undefined
      ? null
      : installDevTools(window, version.devToolsFile);
  if (devTools !== null) {
    globalThis.__REACT_DEVTOOLS_GLOBAL_HOOK__ = devTools.hook;
  }
  const time = options.features.includes('time') ? watchTime() : null;
  if (time !== null) {
    globalThis.__REACT_DEVTOOLS_GLOBAL_HOOK__ = time.hook;
    globalThis.onSchedulerLoad = Scheduler =>
      letPromisesSettle(Scheduler, time);
    const {setTimeout} = clock;
    globalThis.setTimeout = (callback, delay, ...args) => {
      time.onTimeout(delay);
      return setTimeout(callback, delay, ...args);
    };
  }
  const random = createRandom(seed);
  const kinds = getComponentKinds(options.features);
  const trees = [createRandomTree(random, kinds)];
  if (options.features.includes('roots')) {
    trees.push(createRandomTree(random, kinds));
  }
  const session = {
    ...version.createReact(),
    window,
    clock,
    devTools,
    devToolsRandom: createRandom(seed),
    // The steps continue with the random numbers that come after the app's.
    random,
    options,
    app: {...createAppState(), time},
    reportedErrors,
    interruptedCount: 0,
    steps: [],
  };
  if (options.features.includes('viewtransition')) {
    installViewTransitions(window, line => session.app.log.push(line));
    if (time !== null) {
      installSlowViewTransitions(window.document, clock, time);
    }
  }
  if (options.onStart) {
    options.onStart(session);
  }
  try {
    await runSteps(session, trees);
  } catch (error) {
    // Compare this too, because it can be what's different.
    reportedErrors.push(String(error && error.stack));
    saveStep(session, 'an error stopped the app');
  } finally {
    restoreGlobals();
    delete globalThis.__REACT_DEVTOOLS_GLOBAL_HOOK__;
    delete globalThis.onSchedulerLoad;
    window.close();
  }
  if (devTools !== null && devTools.updateCount === 0) {
    throw new Error(
      "DevTools didn't notice any update. It may not support this build of React."
    );
  }
  return {
    inspectedCount: devTools === null ? 0 : devTools.inspectedCount,
    steps: session.steps,
    renderCount: session.app.renderCount,
    interruptedCount: session.interruptedCount,
    timeCounts: time === null ? {} : time.counts,
  };
}

// -----------------------------------------------------------------------------
// Comparing two runs
// -----------------------------------------------------------------------------

function areListsEqual(a, b) {
  return a.length === b.length && a.every((item, i) => item === b[i]);
}

function compareStep(a, b) {
  if (!a || !b || a.description !== b.description) {
    // The updates are picked from what's mounted, so something was different
    // before, and the rest can't be compared.
    return {
      kind: 'different steps',
      a: [a ? a.description : 'no more steps'],
      b: [b ? b.description : 'no more steps'],
    };
  }
  if (a.html !== b.html) {
    return {
      kind: 'different DOM',
      a: splitHTML(a.html),
      b: splitHTML(b.html),
    };
  }
  if (!areListsEqual(a.inputs, b.inputs)) {
    return {kind: 'different inputs', a: a.inputs, b: b.inputs};
  }
  if (!areListsEqual(a.errors, b.errors)) {
    return {kind: 'different errors', a: a.errors, b: b.errors};
  }
  if (!areListsEqual(a.log, b.log)) {
    const isSameWhenSorted = areListsEqual(
      [...a.log].sort(),
      [...b.log].sort()
    );
    return {
      kind: isSameWhenSorted ? 'different order' : 'different log',
      a: a.log,
      b: b.log,
    };
  }
  return null;
}

// What the apps log when something mounts, and when it's cleaned up. The first group is
// what both have in common.
const MOUNTS_AND_CLEANUPS = [
  [/^(insertion|layout) effect (.*)$/, /^(insertion|layout) cleanup (.*)$/],
  [/^(effect) (?!cleanup |of |event )(.*)$/, /^(effect) cleanup (.*)$/],
  [
    /^(ref) (?!cleanup )(\S+) (?!null$)\S+$/,
    /^(ref) (?:cleanup )?(\S+)(?: null)?$/,
  ],
  [/^(own ref) (\S+) \S+ (?!null$)\S+$/, /^(own ref) (\S+) \S+ null$/],
  [/^(did)Mount (\S+)$/, /^(will)Unmount (\S+) .*$/],
  [/^(subscribe) (.*)$/, /^(unsubscribe) (.*)$/],
  [/^(late) effect (.*)$/, /^(late) cleanup (.*)$/],
  [/^(row theme) (?!cleanup )(.*)$/, /^(row theme) cleanup (.*)$/],
  [/^(row) (?!cleanup |effect |theme )(.*) since .*$/, /^(row) cleanup (.*)$/],
  [/^(long row) effect (?!cleanup )(.*)$/, /^(long row) effect cleanup (.*)$/],
  [
    /^(long row) (?!cleanup |effect )(.*) since .*$/,
    /^(long row) cleanup (.*)$/,
  ],
  [/^(long class) mount (.*)$/, /^(long class) unmount (.*)$/],
];

// Everything is unmounted in the end. By then, each effect, ref and class that mounted has to
// be cleaned up, exactly once. This looks at each version alone, so it also finds what's
// wrong in both, and doesn't mind if they commit in another order.
function findLostCleanups(run) {
  const counts = new Map();
  const problems = [];
  run.steps.forEach((step, stepIndex) => {
    for (const message of step.log) {
      for (const [mount, cleanup] of MOUNTS_AND_CLEANUPS) {
        const mounted = mount.exec(message);
        const cleanedUp = mounted === null ? cleanup.exec(message) : null;
        const match = mounted || cleanedUp;
        if (match === null) {
          continue;
        }
        const key = [
          MOUNTS_AND_CLEANUPS.findIndex(pair => pair[0] === mount),
          match[1].replace(/^(will|unsubscribe)$/, name =>
            name === 'will' ? 'did' : 'subscribe'
          ),
          match[2],
        ].join(' ');
        const count = (counts.get(key) || 0) + (mounted !== null ? 1 : -1);
        counts.set(key, count);
        if (count < 0) {
          problems.push(
            `step ${stepIndex}: "${message}", but it's not mounted`
          );
        }
        break;
      }
    }
  });
  counts.forEach((count, key) => {
    if (count > 0) {
      problems.push(`${key}: ${count} never cleaned up`);
    }
  });
  return problems;
}

// Only finds the first one, because what's after it is often a result of it.
function findDifference(runA, runB) {
  const stepCount = Math.max(runA.steps.length, runB.steps.length);
  for (let i = 0; i < stepCount; i++) {
    const difference = compareStep(runA.steps[i], runB.steps[i]);
    if (difference !== null) {
      const step = runA.steps[i] || runB.steps[i];
      return {...difference, stepIndex: i, description: step.description};
    }
  }
  return null;
}

// Returns the decision that explains why an app is different, or null.
async function findDecision(runB, decisions, seed, options) {
  for (const version of decisions) {
    const run = await runApp(version, seed, options);
    if (findDifference(run, runB) === null) {
      return version.name;
    }
  }
  return null;
}

// -----------------------------------------------------------------------------
// Printing the result
// -----------------------------------------------------------------------------

// Prints what's only in a with a minus, and what's only in b with a plus.
function printLineDifference(a, b) {
  const lines = diff(a.join('\n'), b.join('\n'), {
    aAnnotation: 'a',
    bAnnotation: 'b',
    contextLines: 2,
    expand: false,
  }).split('\n');
  const shown = lines.slice(0, MAX_DIFF_LINES);
  if (shown.length < lines.length) {
    shown.push(`(${lines.length - shown.length} more lines)`);
  }
  console.log(shown.map(line => ('    ' + line).trimEnd()).join('\n'));
}

function splitHTML(html) {
  return html.replace(/></g, '>\n<').split('\n');
}

function printDifference({seed, kind, stepIndex, description, a, b}) {
  console.log(`\nSeed ${seed}, step ${stepIndex}: ${kind}`);
  console.log(`  The step: ${description}\n`);
  printLineDifference(a, b);
}

function printEveryStep(seed, runA, runB) {
  console.log(`\nSeed ${seed}`);
  runA.steps.forEach((step, i) => {
    const difference = compareStep(step, runB.steps[i]);
    const result = difference === null ? 'same' : difference.kind;
    console.log(`  ${i}. ${step.description}: ${result}`);
  });
}

// Printed first, because it takes a while until there's a result.
function printWhatIsCompared(versions, options) {
  const {firstSeed, lastSeed, features} = options;
  for (const {name, folder} of versions) {
    console.log(`${name}: ${folder}`);
  }
  console.log(`seeds: ${firstSeed} to ${lastSeed}`);
  console.log(`extra features: ${features.join(', ') || 'none'}\n`);
}

function printSummary(totals, differences) {
  const counts = new Map();
  for (const {kind} of differences) {
    counts.set(kind, (counts.get(kind) || 0) + 1);
  }
  const kinds = [...counts].map(([kind, count]) => `${count} ${kind}`);
  const explained = [...totals.explained];
  const explainedCount = explained.reduce(
    (sum, [, seeds]) => sum + seeds.length,
    0
  );
  console.log(
    `apps that were the same: ${totals.apps - differences.length - explainedCount}`
  );
  for (const [decision, seeds] of explained) {
    console.log(`  different because of "${decision}": ${seeds.join(', ')}`);
  }
  console.log(
    `apps that were different: ${differences.length}` +
      (kinds.length > 0 ? ` (${kinds.join(', ')})` : '')
  );
  console.log(`steps: ${totals.steps}`);
  console.log(`interrupted renders: ${totals.interrupted}`);
  for (const [name, count] of totals.timeCounts) {
    console.log(`${name}: ${count[0]} in a, ${count[1]} in b`);
  }
  console.log(`effects, refs, lifecycles and events: ${totals.logged}`);
  console.log(`components rendered by a: ${totals.rendersA}`);
  console.log(`components rendered by b: ${totals.rendersB}`);
  if (totals.inspected > 0) {
    console.log(`components inspected with DevTools: ${totals.inspected}`);
  }
}

// -----------------------------------------------------------------------------
// The command
// -----------------------------------------------------------------------------

function exitWithUsage(message) {
  console.error(message);
  console.error(
    '\nUsage: yarn compare-apps <build a> <build b> ' +
      '[first seed] [last seed] [features]\n' +
      'See the top of the file for what these are.'
  );
  process.exit(2);
}

function parseFeatures(text) {
  if (text === 'none') {
    return [];
  }
  if (text === 'all') {
    return EXTRA_FEATURES.filter(name => !NOT_IN_ALL.includes(name));
  }
  const features = text.split(',');
  for (const feature of features) {
    if (!EXTRA_FEATURES.includes(feature)) {
      exitWithUsage(`There's no feature called "${feature}".`);
    }
  }
  return features;
}

function parseArguments() {
  const [folderA, folderB, first = '1', last = '70', features = 'none'] =
    process.argv.slice(2);
  if (folderA === undefined || folderB === undefined) {
    exitWithUsage('It needs the folders of two builds.');
  }
  const folders = findBuilds([folderA, folderB], {allowFastBuilds: true}).map(
    build => build.root
  );
  const firstSeed = Number(first);
  const lastSeed = Number(last);
  if (!(firstSeed >= 1 && lastSeed >= firstSeed)) {
    exitWithUsage('The seeds have to be numbers, from 1, the lowest first.');
  }
  return {
    folders,
    firstSeed,
    lastSeed,
    features: parseFeatures(features),
    interruptTwice: process.env.INTERRUPT_TWICE === '1',
    verbose: process.env.VERBOSE === '1',
    maxShown: Number(process.env.SHOW || 3),
    decisionsFolder: process.env.DECISIONS,
  };
}

// A browser throws if a time is negative. Node doesn't, or not for everything.
function checkMeasuredTimes() {
  const check = (...times) => {
    if (times.some(time => time < 0)) {
      throw new TypeError('A measured time cannot be negative.');
    }
  };
  console.timeStamp = (name, start, end) => check(start, end);
  performance.measure = (name, {start, end}) => check(start, end);
}

async function main() {
  const options = parseArguments();
  checkMeasuredTimes();
  const versionA = await loadVersion('a', options.folders[0]);
  const versionB = await loadVersion('b', options.folders[1]);
  versionB.devToolsFile = process.env.DEVTOOLS;
  const decisions = await loadDecisions(options.decisionsFolder, loadVersion);
  printWhatIsCompared([versionA, versionB], options);

  const differences = [];
  const lostCleanups = [];
  const totals = {
    apps: 0,
    lostInA: 0,
    steps: 0,
    interrupted: 0,
    timeCounts: new Map(),
    logged: 0,
    rendersA: 0,
    rendersB: 0,
    inspected: 0,
    explained: new Map(),
  };

  for (let seed = options.firstSeed; seed <= options.lastSeed; seed++) {
    const runA = await runApp(versionA, seed, options);
    const runB = await runApp(versionB, seed, options);
    totals.apps++;
    totals.steps += runA.steps.length;
    totals.interrupted += runA.interruptedCount;
    for (const name in runA.timeCounts) {
      const count = totals.timeCounts.get(name) || [0, 0];
      count[0] += runA.timeCounts[name];
      count[1] += runB.timeCounts[name];
      totals.timeCounts.set(name, count);
    }
    if (runB.timeCounts[SKIPPED_BY_NEXT] > 0) {
      console.log(
        `\nSeed ${seed}: b skipped a view transition with the next one`
      );
    }
    totals.rendersA += runA.renderCount;
    totals.rendersB += runB.renderCount;
    totals.inspected += runB.inspectedCount;
    for (const step of runA.steps) {
      totals.logged += step.log.length;
    }
    if (options.verbose) {
      printEveryStep(seed, runA, runB);
    }
    if (findLostCleanups(runA).length > 0) {
      totals.lostInA++;
    }
    const problems = findLostCleanups(runB);
    if (problems.length > 0) {
      lostCleanups.push({seed, problems});
    }
    const difference = findDifference(runA, runB);
    if (difference !== null) {
      const decision = await findDecision(runB, decisions, seed, options);
      if (decision === null) {
        differences.push({seed, ...difference});
      } else {
        const seeds = totals.explained.get(decision) || [];
        totals.explained.set(decision, [...seeds, seed]);
      }
    }
  }

  printSummary(totals, differences);
  differences.slice(0, options.maxShown).forEach(printDifference);
  if (differences.length > options.maxShown) {
    console.log(
      `\n${differences.length - options.maxShown} more are different. ` +
        'Use SHOW=<number> to see them.'
    );
  }
  console.log(
    '\napps where something was not cleaned up exactly once: ' +
      `${totals.lostInA} in a, ${lostCleanups.length} in b`
  );
  lostCleanups.slice(0, options.maxShown).forEach(({seed, problems}) => {
    console.log(`  Seed ${seed}`);
    problems.slice(0, 10).forEach(problem => console.log(`    ${problem}`));
  });
  process.exitCode = differences.length > 0 || lostCleanups.length > 0 ? 1 : 0;
}

if (require.main === module) {
  main();
}

module.exports = {
  loadVersion,
  runApp,
  findDifference,
  printDifference,
  parseFeatures,
};

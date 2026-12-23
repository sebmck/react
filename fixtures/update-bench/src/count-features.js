'use strict';

// Finds out which features really meet in a random app, and in which situations. Every bug that
// random apps found late needed two features next to each other that no app had until then. So
// yarn count-pairs shows which ones are missing, before somebody runs into them.
//
// It puts a function around each component, so that it knows which hooks it calls. That can change
// what React does, so this is only for counting, never for comparing.

const {readField, getPermanentRootFiber} = require('./final-check');

const FEATURES = [
  'one context',
  'several contexts',
  'first read later',
  'deferred value',
  'deferred with initial',
  'store',
  'state',
  'optimistic or action',
  'useTransition',
  'layout effect',
  'passive effect',
  'insertion effect',
  'ref',
  'useId',
  'waits for data',
  'throws',
  'iterable',
  'added later',
  'memo',
  'memo with compare',
  'class',
  'forwardRef',
  'lazy',
  'provider',
  'portal',
  'Suspense',
  'Activity',
  'SuspenseList',
  'ViewTransition',
  'error boundary',
  'several roots',
  'hydrated',
  'StrictMode',
];

const SITUATIONS = [
  'at all',
  'paused',
  'urgent update while paused',
  'other update while paused',
  'data while paused',
  'retry',
  'data and update at once',
  'only data arrives',
  'hidden',
];

// Fields of a tag that say what it is without looking further.
const STRUCTURES = new Map([
  [4, 'portal'],
  [10, 'provider'],
  [13, 'Suspense'],
  [19, 'SuspenseList'],
  [30, 'ViewTransition'],
  [31, 'Activity'],
]);

// Like several roots and hydration, that's for a whole app.
const STRICT_MODE = 8;

const isThenable = value =>
  value !== null &&
  typeof value === 'object' &&
  typeof value.then === 'function';
const isIterable = value =>
  value !== null &&
  typeof value === 'object' &&
  !Array.isArray(value) &&
  typeof value[Symbol.iterator] === 'function';

function createFeatureCounter() {
  const records = new Map();
  const wrappers = new Map();
  let current = null;
  let called = new Set();
  let calledWhilePaused = null;
  let isRetrying = false;
  let isOver = false;
  const contextsBefore = new WeakMap();
  let fibersBefore = null;
  const found = new Set();
  let getContainers = null;
  let getAppFeatures = null;
  let isStrict = false;

  const createRecord = () => ({features: new Set(), contexts: new Set()});
  const mark = feature => {
    if (current !== null) {
      current.features.add(feature);
    }
  };

  function callComponent(record, call) {
    const previous = current;
    current = record;
    called.add(record);
    try {
      const result = call();
      if (isIterable(result)) {
        record.features.add('iterable');
      }
      if (isThenable(result)) {
        record.features.add('waits for data');
      }
      return result;
    } catch (error) {
      // React throws an error of its own if `use` has to wait.
      const waits =
        isThenable(error) || /Suspense Exception|460|474/.test(error?.message);
      record.features.add(waits ? 'waits for data' : 'throws');
      throw error;
    } finally {
      current = previous;
    }
  }

  // The component in memo and forwardRef.
  function getRecord(type) {
    let inner = type;
    while (inner && !records.has(inner)) {
      inner = inner.type ?? inner.render;
    }
    return records.get(inner) ?? null;
  }

  function wrapType(type) {
    if (typeof type !== 'function' || records.has(type)) {
      return type;
    }
    if (type.prototype && type.prototype.isReactComponent) {
      const record = createRecord();
      record.features.add('class');
      if (type.contextType) {
        record.contexts.add(type.contextType);
      }
      if (type.getDerivedStateFromError || type.prototype.componentDidCatch) {
        record.features.add('error boundary');
      }
      if (
        type.prototype.componentDidMount ||
        type.prototype.componentWillUnmount
      ) {
        record.features.add('layout effect');
      }
      const {render} = type.prototype;
      if (render && !render.isCounted) {
        type.prototype.render = function () {
          if (this.state) {
            record.features.add('state');
          }
          return callComponent(record, () => render.call(this));
        };
        type.prototype.render.isCounted = true;
      }
      records.set(type, record);
      return type;
    }
    let wrapper = wrappers.get(type);
    if (wrapper === undefined) {
      const record = createRecord();
      wrapper = (props, ref) => callComponent(record, () => type(props, ref));
      Object.defineProperty(wrapper, 'name', {value: type.name});
      if (type.defaultProps) {
        wrapper.defaultProps = type.defaultProps;
      }
      wrappers.set(type, wrapper);
      records.set(wrapper, record);
    }
    return wrapper;
  }

  function wrapReact(React) {
    const wrapped = {...React};
    const wrapHook = (name, feature) => {
      const hook = React[name];
      if (hook === undefined) {
        return;
      }
      wrapped[name] = (...args) => {
        mark(typeof feature === 'function' ? feature(args) : feature);
        return hook(...args);
      };
    };
    wrapHook('useState', 'state');
    wrapHook('useReducer', 'state');
    wrapHook('useSyncExternalStore', 'store');
    wrapHook('useOptimistic', 'optimistic or action');
    wrapHook('useActionState', 'optimistic or action');
    wrapHook('useTransition', 'useTransition');
    wrapHook('useLayoutEffect', 'layout effect');
    wrapHook('useImperativeHandle', 'layout effect');
    wrapHook('useEffect', 'passive effect');
    wrapHook('useInsertionEffect', 'insertion effect');
    wrapHook('useId', 'useId');
    wrapHook('useDeferredValue', args =>
      args.length > 1 ? 'deferred with initial' : 'deferred value'
    );
    wrapped.useContext = context => {
      current?.contexts.add(context);
      return React.useContext(context);
    };
    wrapped.use = usable => {
      if (isThenable(usable)) {
        mark('waits for data');
      } else {
        current?.contexts.add(usable);
      }
      return React.use(usable);
    };
    wrapped.createElement = (type, props, ...children) => {
      if (
        children.some(isIterable) ||
        (children.length === 0 && isIterable(props?.children))
      ) {
        mark('iterable');
      }
      return React.createElement(wrapType(type), props, ...children);
    };
    wrapped.memo = (type, compare) => {
      const inner = wrapType(type);
      getRecord(inner)?.features.add(compare ? 'memo with compare' : 'memo');
      return React.memo(inner, compare);
    };
    wrapped.forwardRef = render => {
      const inner = wrapType(render);
      records.get(inner)?.features.add('forwardRef');
      return React.forwardRef(inner);
    };
    wrapped.lazy = load =>
      React.lazy(async () => {
        const module = await load();
        return {...module, default: wrapType(module.default)};
      });
    return wrapped;
  }

  function getFeatures(fiber) {
    const features = new Set();
    const structure = STRUCTURES.get(fiber.tag);
    if (structure !== undefined) {
      features.add(structure);
      return {features, record: null};
    }
    const type = fiber.type;
    const record = getRecord(type);
    if (record !== null) {
      record.features.forEach(feature => features.add(feature));
    }
    const {elementType} = fiber;
    if (/lazy/.test(String(elementType?.$$typeof?.description))) {
      features.add('lazy');
    }
    // In production, memo has a fiber of its own only if there's a comparison.
    const dependencies = readField(fiber, 'dependencies');
    let item = dependencies ? readField(dependencies, 'firstContext') : null;
    const contexts = new Set();
    for (; item; item = item.next) {
      contexts.add(item.context);
    }
    if (contexts.size > 0) {
      features.add(contexts.size > 1 ? 'several contexts' : 'one context');
      if (contextsBefore.get(fiber) === 0) {
        features.add('first read later');
      }
    }
    if (contextsBefore.get(fiber) !== 0 || contexts.size === 0) {
      contextsBefore.set(fiber, contexts.size);
    }
    return {features, record};
  }

  // A node for each component and each thing like Suspense. Elements belong to the component
  // around them.
  function readTree() {
    const nodes = [];
    const fibers = new Set();
    for (const container of getContainers()) {
      const permanent = getPermanentRootFiber(container);
      if (permanent === null) {
        continue;
      }
      const visit = (first, parent, isHidden) => {
        for (let fiber = first; fiber !== null; fiber = fiber.sibling) {
          isStrict ||= fiber.tag === STRICT_MODE;
          const {features, record} = getFeatures(fiber);
          let node = parent;
          fibers.add(fiber);
          if (record !== null && fibersBefore?.has(fiber) === false) {
            features.add('added later');
          }
          if (record !== null || features.size > 0) {
            node = {features, record, parent, isHidden, near: []};
            nodes.push(node);
          } else if (parent !== null && readField(fiber, 'ref') !== null) {
            parent.features.add('ref');
          }
          const isHiding =
            fiber.tag === 22 && readField(fiber, 'memoizedState') !== null;
          visit(fiber.child, node, isHidden || isHiding);
        }
      };
      visit(permanent.stateNode.current.child, null, false);
    }
    if (fibers.size > 0) {
      fibersBefore = fibers;
    }
    return nodes;
  }

  function count(situation, isRelevant) {
    if (isOver) {
      return;
    }
    const nodes = readTree();
    const appFeatures = [
      ...getAppFeatures(),
      ...(isStrict ? ['StrictMode'] : []),
    ];
    const add = (a, b, where) => {
      const key = FEATURES.indexOf(a) <= FEATURES.indexOf(b) ? [a, b] : [b, a];
      found.add(`${situation}|${key.join('|')}|${where}`);
    };
    // Something like Suspense takes part if what's in it does.
    const relevant = new Set(nodes.filter(isRelevant));
    for (const node of [...relevant]) {
      let {parent} = node;
      while (parent !== null && parent.record === null) {
        relevant.add(parent);
        parent = parent.parent;
      }
    }
    const siblings = new Map();
    for (const node of nodes) {
      const list = siblings.get(node.parent) ?? [];
      siblings.set(node.parent, list);
      list.push(node);
    }
    for (const node of nodes) {
      const features = [...node.features];
      const isThis = relevant.has(node);
      if (isThis) {
        features.forEach((a, i) =>
          features.slice(i).forEach(b => add(a, b, 'same'))
        );
        appFeatures.forEach(a =>
          [...features, ...appFeatures].forEach(b => add(a, b, 'same'))
        );
      }
      const near = siblings.get(node.parent).slice();
      let {parent} = node;
      for (let i = 0; i < 3 && parent !== null; i++) {
        near.push(parent);
        parent = parent.parent;
      }
      for (const other of near) {
        if (other !== node && (isThis || relevant.has(other))) {
          features.forEach(a => other.features.forEach(b => add(a, b, 'near')));
        }
      }
    }
  }

  const isCalled = node => node.record !== null && called.has(node.record);
  return {
    wrapReact,
    found,
    connect(options) {
      ({getContainers, getAppFeatures} = options);
    },
    // Something stopped a render before it was done.
    onPause() {
      if (called.size > 0) {
        calledWhilePaused = new Set(called);
        count('paused', isCalled);
      }
    },
    onUpdate(priority, isWithData, run) {
      const paused = calledWhilePaused;
      called = new Set();
      run();
      if (paused !== null && !isOver) {
        count(
          priority === 'transition'
            ? 'other update while paused'
            : 'urgent update while paused',
          node =>
            isCalled(node) || (node.record !== null && paused.has(node.record))
        );
      }
      if (isWithData) {
        count('data and update at once', () => true);
      }
    },
    onData(isOnlyData) {
      const paused = calledWhilePaused;
      if (paused !== null) {
        count(
          'data while paused',
          node => node.record !== null && paused.has(node.record)
        );
      }
      if (isOnlyData) {
        count('only data arrives', () => true);
      }
      isRetrying = true;
      called = new Set();
    },
    onWorkDone() {
      calledWhilePaused = null;
    },
    onStep() {
      count('at all', () => true);
      count('hidden', node => node.isHidden);
      if (isRetrying) {
        count('retry', isCalled);
        isRetrying = false;
      }
      called = new Set();
    },
    end() {
      isOver = true;
    },
  };
}

module.exports = {FEATURES, SITUATIONS, createFeatureCounter};

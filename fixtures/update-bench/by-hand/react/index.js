'use strict';

// Not React. This only has what the components in four benchmarks need to be called once,
// and ../react-dom/client.js changes the page for each of them by hand. So it's how long
// any implementation needs at least: the floor. See "How far it is from the floor" in the
// README.

// What the hooks of a component returned, to call it again with another state.
let results = null;
let next = 0;
let isReplaying = false;

// Without comparing dependencies, because the ones that are called again are known.
function hook(create) {
  if (isReplaying) {
    return results[next++];
  }
  const result = create();
  results?.push(result);
  return result;
}

const ignore = () => {};
// Effects and subscriptions, which are code of the app too.
const effects = [];

function useState(initial) {
  return hook(() => [
    typeof initial === 'function' ? initial() : initial,
    setState,
  ]);
}

// The benchmarks with one state set it like this.
let update = ignore;
const setState = value => update(value);

function record(type, props) {
  const recorded = [];
  results = recorded;
  try {
    return {output: type(props), results: recorded};
  } finally {
    results = null;
  }
}

function replay(type, props, recorded) {
  results = recorded;
  isReplaying = true;
  next = 0;
  const output = type(props);
  isReplaying = false;
  results = null;
  return output;
}

function Component(props) {
  this.props = props;
}
Component.prototype.isClass = true;

module.exports = {
  Component,
  PureComponent: Component,
  Activity: 'Activity',
  Fragment: 'Fragment',
  Suspense: 'Suspense',
  createContext: value => ({value}),
  // The object says that it doesn't have to be called again if its parent is.
  memo: type => ({memoized: type}),
  lazy: ignore,
  startTransition: callback => callback(),
  use: request => request.value,
  useCallback: callback => hook(() => callback),
  useContext: context => context.value,
  useEffect: effect => {
    if (!isReplaying) {
      effects.push(effect);
    }
  },
  useLayoutEffect: ignore,
  useId: () => 'id',
  useMemo: create => hook(create),
  useReducer: (_, argument, create) => hook(() => [create(argument), ignore]),
  useRef: current => hook(() => ({current})),
  useState,
  useSyncExternalStore(subscribe, getSnapshot) {
    if (!isReplaying) {
      effects.push(() => subscribe(ignore));
    }
    return getSnapshot();
  },
  byHand: {
    effects,
    record,
    replay,
    onUpdate(callback) {
      update = callback;
    },
  },
};

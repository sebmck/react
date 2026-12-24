'use strict';

// A bug in React's tree can stay hidden for a long time. The page looks right, but a context
// doesn't reach a component anymore, or nothing is cleaned up when it's hidden. So when a
// random app is done, this asks each part of it to do something once more: every state
// changes, also in what's hidden, then all contexts, and then everything is hidden and shown
// again. What the app does then can be compared like every other step.

const {checkFiberTree} = require('../../../scripts/shared/checkFiberTree');
const shortNames = require('../../../scripts/rollup/shortFieldNames.json');

// Production builds of this branch have short names for some fields. They're the same for all
// objects.
function readField(object, name) {
  return name in object ? object[name] : object[shortNames[name] ?? name];
}

function getPermanentRootFiber(container) {
  // A document also has those of the versions that used it before, but they are null.
  const key = Object.keys(container).find(
    name => name.startsWith('__reactContainer$') && container[name]
  );
  return key === undefined ? null : container[key];
}

// What parents have forgotten about their children, see checkFiberTree. That only knows the
// tree of this branch.
function findMissing(container) {
  const rootFiber = getPermanentRootFiber(container);
  if (
    rootFiber === null ||
    !('renderId' in rootFiber) ||
    // What committed isn't in there before its passive effects have run.
    rootFiber.stateNode.current !== rootFiber
  ) {
    return [];
  }
  return checkFiberTree(rootFiber, readField).missing;
}

// Another value of the same kind. An app may not expect one of another kind.
function changeValue(value) {
  switch (typeof value) {
    case 'number':
      return value + 1;
    case 'boolean':
      return !value;
    case 'string':
      return `${value}'`;
  }
  if (Array.isArray(value)) {
    return value.slice();
  }
  const isPlainObject =
    value !== null &&
    typeof value === 'object' &&
    Object.getPrototypeOf(value) === Object.prototype;
  // Not an element or a promise.
  return isPlainObject && !('$$typeof' in value) ? {...value} : value;
}

const HAS_HOOKS = new Set([0, 11, 15]);
const CLASS = 1;

// The setters of all states, in the order of the page. It's the same in each version.
function getSetters(container, ownSetters) {
  const setters = [];
  const rootFiber = getPermanentRootFiber(container);
  // React today takes turns between two of them.
  const waiting = rootFiber === null ? [] : [rootFiber.stateNode.current];
  while (waiting.length > 0) {
    const fiber = waiting.pop();
    if (fiber.tag === CLASS) {
      const instance = fiber.stateNode;
      setters.push(() => {
        const {state} = instance;
        if (state === null || typeof state !== 'object') {
          instance.forceUpdate();
          return;
        }
        // Not if it has caught an error.
        const next = {};
        for (const name in state) {
          next[name] = changeValue(state[name]);
        }
        instance.setState(next);
      });
    } else if (HAS_HOOKS.has(fiber.tag)) {
      for (let hook = fiber.memoizedState; hook !== null; hook = hook.next) {
        const queue = readField(hook, 'queue');
        const dispatch = queue ? readField(queue, 'dispatch') : null;
        if (typeof dispatch === 'function' && ownSetters.has(dispatch)) {
          setters.push(() => dispatch(changeValue));
        }
      }
    }
    const children = [];
    for (let child = fiber.child; child !== null; child = child.sibling) {
      children.push(child);
    }
    waiting.push(...children.reverse());
  }
  return setters;
}

module.exports = {
  getPermanentRootFiber,
  readField,
  changeValue,
  findMissing,
  getSetters,
};

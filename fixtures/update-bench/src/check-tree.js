'use strict';

// Checks that React's own tree is right, and that the page has what's in it. Something in
// there can be wrong for a long time before anyone sees it: rows once had the index from
// before they moved, and only another update later put them in the wrong order, or made a
// circle that froze the page.
//
// scripts/shared/checkFiberTree.js checks what fibers know about each other: lanes, flags and
// contexts. This is about where they are.
//
// It only knows the tree of this branch, where each node has one fiber that stays. In React
// today, which of the two is right depends on where you come from.

const shortNames = require('../../../scripts/rollup/shortFieldNames.json');

const HostPortal = 4;
const HostComponent = 5;
const HostText = 6;
const SuspenseComponent = 13;
const SuspenseListComponent = 19;
const DehydratedFragment = 18;
const HostHoistable = 26;
const HostSingleton = 27;
const Placement = 0b10;

const names = new Map();
// Production builds have short names for some fields. They're the same for all fibers.
function read(object, name) {
  if (name in object) {
    return object[name];
  }
  let short = names.get(name);
  if (short === undefined) {
    short = shortNames[name] ?? name;
    names.set(name, short);
  }
  return object[short];
}

function describe(fiber) {
  const {key, tag} = fiber;
  const type = fiber.type !== undefined ? fiber.type : fiber.elementType;
  const name =
    typeof type === 'string'
      ? type
      : type?.displayName || type?.name || type?.render?.name || `tag ${tag}`;
  const props = read(fiber, 'memoizedProps');
  const id = props !== null && typeof props === 'object' ? props.id : undefined;
  return `<${name}${key !== null ? ` key=${key}` : ''}${
    id !== undefined && id !== key ? ` id=${id}` : ''
  }>`;
}

function getRootFiber(container) {
  const key = Object.keys(container).find(name =>
    name.startsWith('__reactContainer$')
  );
  return (key !== undefined && container[key]) || null;
}

const isBranch = fiber => 'renderId' in fiber || !('pendingProps' in fiber);

// Returns what's wrong with the root in a container. If something else than React changes the
// page, it only looks at the tree. Returns null if there's nothing that can be checked now.
function checkTree(container, isChangedOutside = false) {
  const rootFiber = getRootFiber(container);
  if (
    rootFiber === null ||
    // After a commit, the tree is only complete once its passive effects have run.
    rootFiber.stateNode.current !== rootFiber
  ) {
    return null;
  }
  if (!isBranch(rootFiber)) {
    return [];
  }
  if (typeof read(rootFiber, 'index') !== 'number') {
    throw new Error(
      'This build has other short names than scripts/rollup/shortFieldNames.json. Make it with ' +
        'FAST=1 or LONG_NAMES=1.'
    );
  }
  const root = rootFiber.stateNode;
  const wrong = [];
  const fail = message => {
    // One mistake often makes many others.
    if (wrong.length < 5) {
      wrong.push(message);
    }
  };
  const seen = new Set();
  const nodes = new Map();
  // By the DOM node of a parent, those that have to be in it, in this order.
  const expected = new Map();

  const addNode = (node, fiber, parentNode) => {
    if (nodes.has(node)) {
      fail(
        `${describe(fiber)} has the DOM node of ${describe(nodes.get(node))}`
      );
    }
    nodes.set(node, fiber);
    if (parentNode !== null) {
      if (!expected.has(parentNode)) {
        expected.set(parentNode, []);
      }
      expected.get(parentNode).push([node, fiber]);
    }
  };

  const checkChildren = parent => {
    const children = [];
    let lastIndex = -1;
    for (let child = parent.child; child !== null; child = child.sibling) {
      if (seen.has(child)) {
        fail(`${describe(child)} is in the tree twice, or in a circle`);
        break;
      }
      seen.add(child);
      children.push(child);
      if (child.return !== parent) {
        fail(
          `the parent of ${describe(child)} is ${describe(parent)}, but it ` +
            `says ${child.return === null ? 'null' : describe(child.return)}`
        );
      }
      const index = read(child, 'index');
      // Both the content and the fallback of a boundary have index 0, and a list that
      // reveals its children backwards has them in that order.
      if (
        index <= lastIndex &&
        parent.tag !== SuspenseComponent &&
        parent.tag !== SuspenseListComponent
      ) {
        fail(
          `${describe(child)} in ${describe(parent)} has index ${index} ` +
            `after ${lastIndex}`
        );
      }
      lastIndex = index;
      if ((read(child, 'flags') & Placement) !== 0) {
        fail(`${describe(child)} still has to be inserted`);
      }
      if (child.alternate !== null && child.alternate.alternate !== child) {
        fail(`the other fiber of ${describe(child)} belongs to another one`);
      }
    }
    return children;
  };

  // In the order of the page, and without recursion, because some trees are deep.
  const waiting = [[root.current, container]];
  while (waiting.length > 0) {
    const [fiber, parentNode] = waiting.pop();
    const {tag, stateNode} = fiber;
    let node = parentNode;
    if (tag === HostComponent || tag === HostText) {
      addNode(stateNode, fiber, parentNode);
      node = stateNode;
    } else if (tag === HostHoistable) {
      node = null;
    } else if (tag === HostSingleton) {
      node = stateNode;
    } else if (tag === HostPortal) {
      node = stateNode.containerInfo;
    } else if (tag === DehydratedFragment) {
      // What's in there is HTML that isn't hydrated yet.
      continue;
    }
    const children = checkChildren(fiber);
    for (let i = children.length - 1; i >= 0; i--) {
      waiting.push([children[i], node]);
    }
  }

  expected.forEach((children, parentNode) => {
    if (isChangedOutside) {
      return;
    }
    let position = -1;
    const all = Array.from(parentNode.childNodes);
    const positions = new Map(all.map((node, i) => [node, i]));
    // Several portals can be in one container, and their order there isn't in the tree.
    const isShared = children.some(([, fiber]) => {
      let up = fiber.return;
      while (up !== null && up.tag !== HostPortal && up.tag !== HostComponent) {
        up = up.return;
      }
      return up !== null && up.tag === HostPortal;
    });
    for (const [node, fiber] of children) {
      const found = positions.get(node);
      if (found === undefined) {
        fail(`${describe(fiber)} isn't in its parent on the page`);
      } else if (found < position && !isShared) {
        fail(`${describe(fiber)} is in the wrong place on the page`);
      } else {
        position = found;
      }
    }
  });

  return wrong;
}

module.exports = {checkTree};

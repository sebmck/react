/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

import type {Fiber, FiberRoot} from './ReactInternalTypes';
import type {ReactComponentInfo, ReactDebugInfo} from 'shared/ReactTypes';

import {
  getFiberRef,
  getFiberRenderId,
  getFirstChildInFinishedTree,
  getPermanentFiber,
  getSiblingInFinishedTree,
  hasPartialChildren,
} from './ReactFiberPermanentFiber';
import {
  HasDependenciesMode,
  HasInlineRefMode,
  HasUpdateQueueMode,
  NoMode,
  StrictEffectsMode,
  StrictLegacyMode,
  SuspenseyImagesMode,
} from './ReactTypeOfMode';
import {
  ActivityComponent,
  ForwardRef,
  FunctionComponent,
  HostRoot,
  LazyComponent,
  Profiler,
  SimpleMemoComponent,
  SuspenseComponent,
  SuspenseListComponent,
  Throw,
  ViewTransitionComponent,
} from './ReactWorkTags';

// This is what DevTools get to know about the tree. They never get a fiber, so how those
// work can change without DevTools, and nothing that DevTools do can break them.
//
// In development, it's a part of React. A production build doesn't have it, because
// everyone would download it. So DevTools have a copy, which only knows the fibers of the
// same version. That's why this file keeps no state, and only imports what doesn't either.

// Stands for a node for as long as it's mounted. DevTools only compare it, and give it back.
// They can keep something of their own in `data`.
export type DevToolsNode = {data: any, ...};

// What a node is like after a commit. It's the same object for every node, so it's only
// right until the callback that gets it returns.
export type DevToolsNodeInfo = {
  node: DevToolsNode,
  // Complete and in order, or null if they're the same as before.
  children: Array<DevToolsNode> | null,
  // Whether this commit called the component, and how long that took, without what's in it.
  didRender: boolean,
  selfDuration: number | void,
  // How long everything in it took when it rendered last.
  treeDuration: number | void,
  // The numbers of ReactWorkTags. If one changes there, it has to stay the same here.
  kind: number,
  type: any,
  elementType: any,
  key: any,
  index: number,
  ref: any,
  props: any,
  // For components with hooks, it's the first one. Each has its `memoizedState` and `next`.
  state: any,
  // The DOM node or class instance.
  instance: any,
  // What the component read with use() and useContext(), and its cache from the compiler.
  dependencies: any,
  memoCache: any,
  // Whether it's a boundary that shows an error.
  didCatch: boolean,
  isStrict: boolean,
  canSuspendForImages: boolean,
  root: DevToolsRootInfo | null,
  // Only in development. The owner is a node, or a component that ran on the server.
  owner?: DevToolsNode | null,
  serverOwner?: ReactComponentInfo | null,
  debugInfo?: ReactDebugInfo | null,
  debugStack?: any,
  debugTask?: any,
};

export type DevToolsRootInfo = {
  suspenseThrottle: any,
  // Whether boundaries can have their own.
  hasBoundaryThrottles: boolean,
  // Whose updates led to this commit.
  updaters: Array<DevToolsNode> | null,
  type: string | null,
};

// Whether DevTools were told before what a node is like. They weren't if it's mounted by this
// commit.
type IsKnown = (node: DevToolsNode) => boolean;

export type DevToolsReader = {
  getNode: (fiber: Fiber) => DevToolsNode,
  getFiber: (node: DevToolsNode) => Fiber,
  readTree: (
    root: DevToolsNode,
    isKnown: IsKnown | null,
    callback: (info: DevToolsNodeInfo) => void,
  ) => void,
  readParents: (
    node: DevToolsNode,
    callback: (info: DevToolsNodeInfo) => void,
  ) => void,
};

// Where the node of each permanent fiber is. A WeakMap for that makes it take much longer
// to collect garbage.
export type DevToolsNodes = {
  +get: (fiber: Fiber) => ?DevToolsNode,
  +set: (fiber: Fiber, node: DevToolsNode) => mixed,
  ...
};

// These are the same as in ReactFiberFlags, which needs more of the reconciler.
const PerformedWork = 0b1;
const DidCapture = 0b10000000;

const NoChildren: Array<DevToolsNode> = [];

// How this version of React calls the fields that it reads here. Production builds have short
// names for some, see scripts/rollup/shortFieldNames.json. Those that aren't in here have the
// same name everywhere.
export type DevToolsFieldNames = {
  flags: string,
  memoizedProps: string,
  updateQueue: string,
  memoCache: string,
  index: string,
  dependencies: string,
  actualDuration: string,
  suspenseThrottle: string,
  pendingRevealThrottleCutoff: string,
  ...
};

export const longFieldNames: DevToolsFieldNames = {
  flags: 'flags',
  memoizedProps: 'memoizedProps',
  updateQueue: 'updateQueue',
  memoCache: 'memoCache',
  index: 'index',
  dependencies: 'dependencies',
  actualDuration: 'actualDuration',
  suspenseThrottle: 'suspenseThrottle',
  pendingRevealThrottleCutoff: 'pendingRevealThrottleCutoff',
};

export function createDevToolsReader(
  nodes: DevToolsNodes,
  fieldNames: DevToolsFieldNames,
): DevToolsReader {
  const {
    flags: flagsName,
    memoizedProps: memoizedPropsName,
    updateQueue: updateQueueName,
    memoCache: memoCacheName,
    index: indexName,
    dependencies: dependenciesName,
    actualDuration: actualDurationName,
    suspenseThrottle: suspenseThrottleName,
    pendingRevealThrottleCutoff: pendingRevealThrottleCutoffName,
  } = fieldNames;

  // Only who has a reader can get the fiber of a node.
  const FIBER: any = Symbol('fiber');

  // Not a literal, because Babel makes a function call for each symbol in one.
  function NodeOfFiber(this: any, fiber: Fiber) {
    this.data = undefined;
    this[FIBER] = fiber;
  }

  function getNode(fiber: Fiber): DevToolsNode {
    const permanent = getPermanentFiber(fiber);
    let node = nodes.get(permanent);
    if (node == null) {
      const newNode: any = new (NodeOfFiber as any)(permanent);
      node = newNode;
      nodes.set(permanent, newNode);
    }
    return node as any;
  }

  function getFiber(node: DevToolsNode): Fiber {
    return (node as any)[FIBER];
  }

  const info: DevToolsNodeInfo = {
    node: null as any,
    children: null,
    didRender: false,
    selfDuration: undefined,
    treeDuration: undefined,
    kind: 0,
    type: null,
    elementType: null,
    key: null,
    index: 0,
    ref: null,
    props: null,
    state: null,
    instance: null,
    dependencies: null,
    memoCache: null,
    didCatch: false,
    isStrict: false,
    canSuspendForImages: false,
    root: null,
    owner: undefined,
    serverOwner: undefined,
    debugInfo: undefined,
    debugStack: undefined,
    debugTask: undefined,
  };

  function describe(
    node: DevToolsNode,
    fiber: Fiber,
    children: Array<DevToolsNode> | null,
    didRender: boolean,
    selfDuration: number | void,
  ): DevToolsNodeInfo {
    const tag = fiber.tag;
    const mode = fiber.mode;
    const isFunction =
      tag === FunctionComponent ||
      tag === ForwardRef ||
      tag === SimpleMemoComponent;
    const updateQueue: any =
      isFunction && (mode & HasUpdateQueueMode) !== NoMode
        ? fiber.stateNode
        : ((fiber as any)[updateQueueName] ?? null);
    info.node = node;
    info.children = children;
    info.didRender = didRender;
    info.selfDuration = selfDuration;
    info.treeDuration = fiber.treeBaseDuration;
    info.kind = tag;
    info.type =
      tag === SimpleMemoComponent
        ? fiber.elementType.type
        : tag === SuspenseComponent ||
            tag === SuspenseListComponent ||
            tag === ActivityComponent ||
            tag === ViewTransitionComponent ||
            tag === Profiler ||
            tag === LazyComponent ||
            tag === Throw
          ? null
          : fiber.elementType;
    info.elementType = fiber.elementType;
    info.key = fiber.key;
    info.index = (fiber as any)[indexName];
    info.ref = getFiberRef(fiber);
    info.props = (fiber as any)[memoizedPropsName];
    info.state =
      (mode & HasInlineRefMode) !== NoMode ? null : fiber.memoizedState;
    // Function components can store their updateQueue and/or dependencies on stateNode.
    info.instance = isFunction || tag === HostRoot ? null : fiber.stateNode;
    info.dependencies =
      isFunction && (mode & HasDependenciesMode) !== NoMode
        ? (mode & HasUpdateQueueMode) !== NoMode
          ? (fiber.stateNode as any)[dependenciesName]
          : fiber.stateNode
        : null;
    info.memoCache =
      isFunction && updateQueue !== null
        ? (updateQueue as any)[memoCacheName]
        : null;
    info.didCatch = ((fiber as any)[flagsName] & DidCapture) !== 0;
    info.isStrict = (mode & (StrictLegacyMode | StrictEffectsMode)) !== NoMode;
    info.canSuspendForImages = (mode & SuspenseyImagesMode) !== NoMode;
    info.root = tag === HostRoot ? describeRoot(fiber.stateNode) : null;
    // A production build doesn't have these.
    if (fiber._debugOwner !== undefined) {
      const owner: any = fiber._debugOwner;
      const isOnServer = owner !== null && typeof owner.tag !== 'number';
      info.owner = owner === null || isOnServer ? null : getNode(owner);
      info.serverOwner = isOnServer ? owner : null;
      info.debugInfo = fiber._debugInfo;
      info.debugStack = fiber._debugStack;
      info.debugTask = fiber._debugTask;
    }
    return info;
  }

  function describeRoot(root: FiberRoot): DevToolsRootInfo {
    const updaters = root.memoizedUpdaters;
    return {
      suspenseThrottle: (root as any)[suspenseThrottleName],
      hasBoundaryThrottles:
        (root as any)[pendingRevealThrottleCutoffName] !== undefined,
      updaters: updaters ? Array.from(updaters, getNode) : null,
      type: (root as any)._debugRootType || null,
    };
  }

  // Calls back with everything in a fiber, for example because it's new.
  function readAll(
    firstFiber: Fiber,
    didRender: boolean,
    callback: (info: DevToolsNodeInfo) => void,
  ): void {
    // Trees can be deeper than the stack.
    const pending: Array<Fiber> = [firstFiber];
    // The same for their nodes, because it takes long to look them up.
    const pendingNodes: Array<DevToolsNode> = [getNode(firstFiber)];
    while (pending.length > 0) {
      const fiber: Fiber = pending.pop() as any;
      const node: DevToolsNode = pendingNodes.pop() as any;
      let children: Array<DevToolsNode> = NoChildren;
      let selfDuration: any = (fiber as any)[actualDurationName];
      let child = getFirstChildInFinishedTree(fiber);
      while (child !== null) {
        // Most have none or one. An empty array makes space for many when it gets the first.
        const childNode = getNode(child);
        if (children === NoChildren) {
          children = [childNode];
        } else {
          children.push(childNode);
        }
        pending.push(child);
        pendingNodes.push(childNode);
        if (selfDuration !== undefined) {
          selfDuration -= (child as any)[actualDurationName] as any;
        }
        child = getSiblingInFinishedTree(child, fiber);
      }
      callback(
        describe(
          node,
          fiber,
          children,
          didRender && ((fiber as any)[flagsName] & PerformedWork) !== 0,
          selfDuration,
        ),
      );
    }
  }

  function readChildren(
    fiber: Fiber,
    isKnown: IsKnown,
    callback: (info: DevToolsNodeInfo) => void,
  ): Array<DevToolsNode> {
    const children = [];
    let child = getFirstChildInFinishedTree(fiber);
    while (child !== null) {
      if (!isKnown(getNode(child))) {
        readAll(child, true, callback);
      }
      children.push(getNode(child));
      child = getSiblingInFinishedTree(child, fiber);
    }
    return children;
  }

  // Calls back with a fiber that was worked on.
  // What's inside of it and was worked on too is added to `pending`.
  function readWork(
    fiber: Fiber,
    pending: Array<Fiber>,
    isKnown: IsKnown,
    callback: (info: DevToolsNodeInfo) => void,
  ): void {
    const permanent: Fiber | null = fiber.alternate;
    if (permanent === null) {
      readAll(fiber, true, callback);
      return;
    }

    let didOwnChildrenChange =
      !hasPartialChildren(fiber) && fiber.child !== permanent.child;
    let selfDuration: any = (fiber as any)[actualDurationName];
    let child = fiber.child;
    while (child !== null) {
      if (!isKnown(getNode(child))) {
        didOwnChildrenChange = true;
      }
      // The others are only next to something that was worked on.
      if (getFiberRenderId(child) === getFiberRenderId(fiber)) {
        selfDuration -= (child as any)[actualDurationName] as any;
        if (child.alternate !== null) {
          pending.push(child);
        }
      }
      child = child.sibling;
    }

    callback(
      describe(
        getNode(fiber),
        fiber,
        didOwnChildrenChange ? readChildren(fiber, isKnown, callback) : null,
        ((fiber as any)[flagsName] & PerformedWork) !== 0,
        selfDuration,
      ),
    );
  }

  // Calls back with each node that the last commit changed. That has to be while it
  // commits. If `isKnown` is null, it's every node, at any time. The order isn't defined,
  // but a node that's new comes before what's in it. What's around a node that changed
  // only comes too if it changed itself.
  function readTree(
    rootNode: DevToolsNode,
    isKnown: IsKnown | null,
    callback: (info: DevToolsNodeInfo) => void,
  ): void {
    const root: Fiber = (getFiber(rootNode).stateNode as FiberRoot).current;
    if (isKnown === null) {
      readAll(root, false, callback);
      return;
    }
    const pending: Array<Fiber> = [root];
    while (pending.length > 0) {
      readWork(pending.pop() as any, pending, isKnown, callback);
    }
  }

  // Calls back with a node, and then with each one around it. The node can be one that
  // renders right now, and isn't in the tree yet.
  function readParents(
    node: DevToolsNode,
    callback: (info: DevToolsNodeInfo) => void,
  ): void {
    let fiber: Fiber | null = getFiber(node);
    while (fiber !== null) {
      callback(describe(getNode(fiber), fiber, null, false, undefined));
      fiber = fiber.return;
    }
  }

  return {getNode, getFiber, readTree, readParents};
}

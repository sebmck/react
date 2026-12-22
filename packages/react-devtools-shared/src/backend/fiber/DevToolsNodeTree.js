/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

import type {Fiber, FiberRoot} from 'react-reconciler/src/ReactInternalTypes';
import type {
  DevToolsNode,
  DevToolsNodeInfo,
} from 'react-reconciler/src/ReactFiberDevToolsReader';

// React describes what each commit changed, and never gives us a fiber. The backend was
// made for fibers though, and for older versions of React it still gets them. So this
// builds a tree that looks like the one that those have: each node has two versions that
// take turns, and the `alternate` of the current one is what was there before the commit.
//
// This tree belongs to DevTools. React doesn't know about it, so nothing that happens to
// it can break an app.

// These are the same as in ReactTypeOfMode and ReactFiberFlags of React 18 and later,
// which is what the backend expects.
const StrictModeBits = 0b011000;
const SuspenseyImagesMode = 0b0100000;
const NoFlags = 0b0;
const PerformedWork = 0b1;
const DidCapture = 0b10000000;

type ReadTree = (
  root: DevToolsNode,
  isKnown: ((node: DevToolsNode) => boolean) | null,
  withContent: boolean,
  callback: (info: DevToolsNodeInfo) => void,
) => void;

type ReadParents = (
  node: DevToolsNode,
  callback: (info: DevToolsNodeInfo) => void,
) => void;

class NodeVersion {
  node: DevToolsNode;
  tag: number;
  type: any;
  elementType: any;
  key: any;
  index: number;
  ref: any;
  memoizedProps: any;
  memoizedState: any;
  stateNode: any;
  dependencies: any;
  updateQueue: any;
  mode: number;
  flags: number;
  child: NodeVersion | null;
  sibling: NodeVersion | null;
  return: NodeVersion | null;
  alternate: NodeVersion | null;
  // The number of the last commit that made this version, or 0 if it hasn't been in one.
  commitNumber: number;
  // Whether something in it is in that commit too.
  hasChangesInside: boolean;
  // Its children after that commit, until they're linked.
  newChildren: Array<DevToolsNode> | null;
  // The backend checks if these exist, to know what a build supports.
  actualDuration: number | void;
  selfDuration: number | void;
  treeBaseDuration: number | void;
  _debugOwner: any;
  _debugInfo: any;
  _debugStack: any;
  _debugTask: any;

  constructor(node: DevToolsNode) {
    this.node = node;
    this.tag = 0;
    this.type = null;
    this.elementType = null;
    this.key = null;
    this.index = 0;
    this.ref = null;
    this.memoizedProps = null;
    this.memoizedState = null;
    this.stateNode = null;
    this.dependencies = null;
    this.updateQueue = null;
    this.mode = 0;
    this.flags = NoFlags;
    this.child = null;
    this.sibling = null;
    this.return = null;
    this.alternate = null;
    this.commitNumber = 0;
    this.hasChangesInside = false;
    this.newChildren = null;
  }
}

function copyVersion(from: NodeVersion, to: NodeVersion): void {
  to.tag = from.tag;
  to.type = from.type;
  to.elementType = from.elementType;
  to.key = from.key;
  to.index = from.index;
  to.ref = from.ref;
  to.memoizedProps = from.memoizedProps;
  to.memoizedState = from.memoizedState;
  to.stateNode = from.stateNode;
  to.dependencies = from.dependencies;
  to.updateQueue = from.updateQueue;
  to.mode = from.mode;
  // Whether it caught an error is about what it shows, and not only about one commit.
  to.flags = from.flags & DidCapture;
  to.child = from.child;
  to.return = from.return;
  to.hasChangesInside = false;
  if (from.treeBaseDuration !== undefined) {
    to.actualDuration = 0;
    to.selfDuration = 0;
    to.treeBaseDuration = from.treeBaseDuration;
  }
  if (from._debugOwner !== undefined) {
    to._debugOwner = from._debugOwner;
    to._debugInfo = from._debugInfo;
    to._debugStack = from._debugStack;
    to._debugTask = from._debugTask;
  }
}

// What the backend reads of a FiberRoot.
type NodeTreeRoot = {
  // Null until the first commit.
  current: NodeVersion | null,
  node: DevToolsNode,
  memoizedUpdaters: Set<NodeVersion>,
  effectDuration: number,
  passiveEffectDuration: number,
  // Commits only get here after their layout effects. This is for what can't wait.
  readNow: () => NodeVersion | null,
  // The backend checks if these exist, to know what a build supports.
  suspenseThrottle?: mixed,
  _debugRootType?: mixed,
  pendingRevealThrottleCutoff?: number,
};

export type NodeTree = {
  // Updates the tree with what the last commit changed, and returns its root.
  commit: (rootNode: DevToolsNode) => FiberRoot,
  getRoot: (rootNode: DevToolsNode) => FiberRoot,
  // Whether elements have what's in them if those are only elements and text.
  setHasContent: (hasContent: boolean) => void,
  // Updates everything, for example after setHasContent. The backend has to forget the
  // tree before.
  readAgain: () => void,
  // Returns the version of any node, also if it renders for the first time right now.
  getVersion: (node: DevToolsNode) => Fiber,
  getNode: (version: Fiber) => DevToolsNode,
  getNodeOfRoot: (root: FiberRoot) => DevToolsNode,
};

export function createNodeTree(
  readTree: ReadTree,
  readParents: ReadParents,
  // Called with each node that isn't mounted anymore.
  forget: ((node: DevToolsNode) => void) | null,
  isCopy: boolean = false,
): NodeTree {
  // The current version of each node is in its `data`, unless this is only a copy.
  const copiedVersions: Map<DevToolsNode, NodeVersion> | null = isCopy
    ? new Map()
    : null;
  const roots: WeakMap<DevToolsNode, NodeTreeRoot> = new WeakMap();
  const mountedRoots: Set<DevToolsNode> = new Set();
  // What the last commit removed.
  let removed: Array<NodeVersion> = [];
  let hasContent = true;

  let commitNumber = 0;

  function getCurrentVersion(node: DevToolsNode): NodeVersion | void {
    return copiedVersions !== null ? copiedVersions.get(node) : node.data;
  }

  function setCurrentVersion(node: DevToolsNode, version: NodeVersion): void {
    if (copiedVersions !== null) {
      copiedVersions.set(node, version);
    } else {
      node.data = version;
    }
  }

  // One that rendered, but wasn't in a commit yet, isn't in the tree.
  function isKnown(node: DevToolsNode): boolean {
    const version = getCurrentVersion(node);
    return version !== undefined && version.commitNumber !== 0;
  }

  // The version that a commit changes. It's another one the first time that a commit calls
  // this for a node, and that one becomes the current one.
  function getChangedVersion(node: DevToolsNode): NodeVersion {
    const current = getCurrentVersion(node);
    let version;
    if (current === undefined) {
      version = new NodeVersion(node);
    } else if (current.commitNumber === commitNumber) {
      return current;
    } else if (current.commitNumber === 0) {
      // It rendered before, and something logged an error then.
      version = current;
    } else {
      version = current.alternate || new NodeVersion(node);
      copyVersion(current, version);
      version.alternate = current;
      current.alternate = version;
    }
    version.commitNumber = commitNumber;
    if (version !== current) {
      setCurrentVersion(node, version);
    }
    return version;
  }

  function setInfo(version: NodeVersion, info: DevToolsNodeInfo): void {
    version.tag = info.kind;
    version.type = info.type;
    version.elementType = info.elementType;
    version.key = info.key;
    version.index = info.index;
    version.ref = info.ref;
    version.memoizedProps = info.props;
    version.memoizedState = info.state;
    version.dependencies = info.dependencies;
    version.updateQueue =
      info.memoCache != null ? {memoCache: info.memoCache} : null;
    version.mode =
      (info.isStrict ? StrictModeBits : 0) |
      (info.canSuspendForImages ? SuspenseyImagesMode : 0);
    version.flags =
      (info.didRender ? PerformedWork : NoFlags) |
      (info.didCatch ? DidCapture : NoFlags);
    if (info.treeDuration !== undefined) {
      version.treeBaseDuration = info.treeDuration;
      version.actualDuration = version.selfDuration = info.selfDuration || 0;
    }
    const {owner, serverOwner, debugInfo} = info;
    if (debugInfo !== undefined) {
      version._debugInfo = debugInfo;
      version._debugStack = info.debugStack;
      version._debugTask = info.debugTask;
    }
    const rootInfo = info.root;
    if (rootInfo === null) {
      version.stateNode = info.instance;
    } else {
      const root = getRoot(info.node);
      root.current = version;
      root.suspenseThrottle = rootInfo.suspenseThrottle;
      root._debugRootType = rootInfo.type;
      if (rootInfo.hasBoundaryThrottles) {
        root.pendingRevealThrottleCutoff = -1;
      }
      version.stateNode = root;
    }
    if (debugInfo !== undefined) {
      // This may read other nodes, and `info` isn't about this one anymore after that.
      version._debugOwner = owner != null ? getVersion(owner) : serverOwner;
    }
  }

  function getRoot(rootNode: DevToolsNode): NodeTreeRoot {
    let root = roots.get(rootNode);
    if (root === undefined) {
      root = {
        current: null,
        node: rootNode,
        memoizedUpdaters: new Set(),
        effectDuration: 0,
        passiveEffectDuration: 0,
        readNow: () =>
          createNodeTree(readTree, readParents, null, true).commit(rootNode)
            .current as any,
      };
      roots.set(rootNode, root);
    }
    return root;
  }

  // The parents of something that changed have to be other versions too. Otherwise the
  // backend doesn't look for it.
  function markParents(version: NodeVersion): void {
    let node = version;
    while (node.return !== null) {
      const parent = getChangedVersion(node.return.node);
      node.return = parent;
      if (parent.hasChangesInside) {
        return;
      }
      parent.hasChangesInside = true;
      node = parent;
    }
  }

  function addChild(
    parent: NodeVersion,
    previousSibling: NodeVersion | null,
    node: DevToolsNode,
  ): NodeVersion {
    const child = getChangedVersion(node);
    child.return = parent;
    child.sibling = null;
    if (previousSibling === null) {
      parent.child = child;
    } else {
      previousSibling.sibling = child;
    }
    return child;
  }

  // Gives a node its children. They all get another version, because the versions from
  // before are still in the previous list.
  function setChildren(
    parent: NodeVersion,
    children: Array<DevToolsNode> | null,
  ): void {
    const previousFirstChild = parent.child;
    let last: NodeVersion | null = null;
    if (children !== null) {
      parent.child = null;
      for (let i = 0; i < children.length; i++) {
        last = addChild(parent, last, children[i]);
      }
      if (previousFirstChild !== null) {
        forgetRemoved(previousFirstChild);
      }
      return;
    }
    let previousChild = previousFirstChild;
    while (previousChild !== null) {
      const next: NodeVersion | null = previousChild.sibling;
      last = addChild(parent, last, previousChild.node);
      previousChild = next;
    }
  }

  // Goes through the children from before a commit, and forgets the ones that it removed
  // with everything in them.
  function forgetRemoved(firstChild: NodeVersion | null): void {
    let i = removed.length;
    for (let child = firstChild; child !== null; child = child.sibling) {
      const current = getCurrentVersion(child.node);
      // All that are still there have a version of this commit now.
      if (current !== undefined && current.commitNumber !== commitNumber) {
        removed.push(current);
      }
    }
    for (; i < removed.length; i++) {
      if (forget !== null) {
        forget(removed[i].node);
      }
      for (let child = removed[i].child; child !== null; ) {
        removed.push(child);
        child = child.sibling;
      }
    }
  }

  // The backend looks at what a commit removed. After that, one part of it that something
  // still has can't keep the rest of it in memory.
  function detachRemoved(): void {
    removed.forEach(version => {
      const alternate = version.alternate;
      if (alternate !== null) {
        alternate.child = alternate.sibling = null;
        alternate.return = alternate.alternate = null;
      }
      version.child = version.sibling = null;
      version.return = version.alternate = null;
    });
    removed = [];
  }

  function setHasContent(nextHasContent: boolean): void {
    hasContent = nextHasContent;
  }

  function readAgain(): void {
    mountedRoots.forEach(rootNode => {
      update(rootNode, false);
    });
  }

  function commit(rootNode: DevToolsNode): NodeTreeRoot {
    const root = update(rootNode, getRoot(rootNode).current !== null);
    if (root.current !== null && root.current.child !== null) {
      mountedRoots.add(rootNode);
    } else {
      mountedRoots.delete(rootNode);
    }
    return root;
  }

  function update(rootNode: DevToolsNode, onlyChanges: boolean): NodeTreeRoot {
    const root = getRoot(rootNode);
    detachRemoved();
    commitNumber++;
    const changes: Array<NodeVersion> = [];
    let updaters: Array<DevToolsNode> | null = null;
    const readInfo = (info: DevToolsNodeInfo) => {
      const version = getChangedVersion(info.node);
      version.newChildren = info.children;
      changes.push(version);
      if (info.root !== null) {
        updaters = info.root.updaters;
      }
      setInfo(version, info);
    };
    readTree(rootNode, onlyChanges ? isKnown : null, hasContent, readInfo);
    for (let i = 0; i < changes.length; i++) {
      markParents(changes[i]);
    }

    // From the top, so that every node gets the right parent.
    const visited: Array<NodeVersion> = [root.current as any];
    for (let i = 0; i < visited.length; i++) {
      const version = visited[i];
      const newChildren = version.newChildren;
      if (newChildren !== null || version.hasChangesInside) {
        version.newChildren = null;
        setChildren(version, newChildren);
        let child = version.child;
        while (child !== null) {
          if (child.hasChangesInside || child.newChildren !== null) {
            visited.push(child);
          } else if (version.treeBaseDuration !== undefined) {
            version.actualDuration =
              (version.actualDuration as any) + (child.actualDuration as any);
          }
          child = child.sibling;
        }
      }
    }
    // Like in React, the duration has what's in it too.
    for (let i = visited.length - 1; i > 0; i--) {
      const version = visited[i];
      const parent = version.return;
      if (parent !== null && version.treeBaseDuration !== undefined) {
        parent.actualDuration =
          (parent.actualDuration as any) + (version.actualDuration as any);
      }
    }

    root.memoizedUpdaters.clear();
    if (updaters !== null) {
      updaters.forEach(node => {
        const version = getCurrentVersion(node);
        if (version !== undefined) {
          root.memoizedUpdaters.add(version);
        }
      });
    }
    return root;
  }

  function getVersion(node: DevToolsNode): Fiber {
    let version = getCurrentVersion(node);
    if (version === undefined) {
      // It hasn't been in a commit yet.
      let child: NodeVersion | null = null;
      readParents(node, info => {
        let parent = getCurrentVersion(info.node);
        const isNew = parent === undefined;
        if (parent === undefined) {
          parent = new NodeVersion(info.node);
          setCurrentVersion(info.node, parent);
          setInfo(parent, info);
        }
        if (child !== null) {
          child.return = parent;
        }
        child = isNew ? parent : null;
      });
      version = getCurrentVersion(node);
    }
    return version as any;
  }

  return {
    commit: rootNode => commit(rootNode) as any,
    getRoot: rootNode => getRoot(rootNode) as any,
    setHasContent,
    readAgain,
    getVersion,
    getNode: (version: any) => version.node,
    getNodeOfRoot: (root: any) => root.node,
  };
}

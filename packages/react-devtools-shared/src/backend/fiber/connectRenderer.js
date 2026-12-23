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
import type {ReactRenderer} from '../types';
import type {NodeTree} from './DevToolsNodeTree';

import {
  createDevToolsReader,
  longFieldNames,
} from 'react-reconciler/src/ReactFiberDevToolsReader';
import {HostRoot} from 'react-reconciler/src/ReactWorkTags';
import shortFieldNames from '../../../../../scripts/rollup/shortFieldNames.json';
import {createNodeTree} from './DevToolsNodeTree';

// The version of what React gives to connect(). It changes if something there gets another
// meaning, but not if something is added.
const SUPPORTED_API_VERSION = 1;

type Path = Array<string | number>;

// What React gives to connect() in development. See createDevToolsRenderer in
// ReactFiberReconciler.
export type NodeRenderer = {
  apiVersion: number,
  readTree: (
    root: DevToolsNode,
    isKnown: ((node: DevToolsNode) => boolean) | null,
    withContent: boolean,
    callback: (info: DevToolsNodeInfo) => void,
  ) => void,
  readParents: (
    node: DevToolsNode,
    callback: (info: DevToolsNodeInfo) => void,
  ) => void,
  getRenderingNode: () => DevToolsNode | null,
  edit: (
    node: DevToolsNode,
    change: {
      type: 'set' | 'delete' | 'rename',
      hookID?: number,
      path: Path,
      newPath?: Path,
      value?: any,
    },
  ) => void,
  force: (
    node: DevToolsNode,
    state: 'error' | 'suspended' | null,
    canAnimate: boolean,
  ) => void,
  scheduleRefresh: (root: DevToolsNode, update: any) => void,
  scheduleRoot: (root: DevToolsNode, element: any) => void,
  ...
};

// Returns the same as what older versions of React inject, but with our own tree.
function connectRenderer(nodeRenderer: NodeRenderer): {
  renderer: ReactRenderer,
  tree: NodeTree,
} {
  const {
    dispatcherRef,
    readTree,
    readParents,
    getRenderingNode,
    edit,
    force,
    scheduleRefresh,
    scheduleRoot,
    ...rest
  } = nodeRenderer as any;
  const tree = createNodeTree(readTree, readParents, null);
  const {getNode, getNodeOfRoot, getVersion, setHasContent, readAgain} = tree;

  let shouldError: (fiber: Fiber) => ?boolean = () => null;
  let shouldSuspend: (fiber: Fiber) => boolean = () => false;
  const updateForcedState = (fiber: Fiber, canAnimate: boolean) => {
    const state =
      shouldError(fiber) === true
        ? 'error'
        : shouldSuspend(fiber)
          ? 'suspended'
          : null;
    force(getNode(fiber), state, canAnimate);
  };

  return {
    tree,
    renderer: {
      ...rest,
      currentDispatcherRef: dispatcherRef,
      setHasContent,
      readAgain,
      getCurrentFiber: () => {
        const node = getRenderingNode();
        return node === null ? null : getVersion(node);
      },
      overridesClassProps: true,
      overrideProps(fiber: Fiber, path: Path, value: any) {
        edit(getNode(fiber), {type: 'set', path, value});
      },
      overridePropsDeletePath(fiber: Fiber, path: Path) {
        edit(getNode(fiber), {type: 'delete', path});
      },
      overridePropsRenamePath(fiber: Fiber, path: Path, newPath: Path) {
        edit(getNode(fiber), {type: 'rename', path, newPath});
      },
      // Some messages have no number, and mean the first hook.
      overrideHookState(fiber: Fiber, hookID: number, path: Path, value: any) {
        edit(getNode(fiber), {type: 'set', hookID: hookID || 0, path, value});
      },
      overrideHookStateDeletePath(fiber: Fiber, hookID: number, path: Path) {
        edit(getNode(fiber), {type: 'delete', hookID: hookID || 0, path});
      },
      overrideHookStateRenamePath(
        fiber: Fiber,
        hookID: number,
        path: Path,
        newPath: Path,
      ) {
        edit(getNode(fiber), {
          type: 'rename',
          hookID: hookID || 0,
          path,
          newPath,
        });
      },
      // The backend always schedules an update after it changed what these return.
      setErrorHandler(handler: (fiber: Fiber) => ?boolean) {
        shouldError = handler;
      },
      setSuspenseHandler(handler: (fiber: Fiber) => boolean) {
        shouldSuspend = handler;
      },
      scheduleUpdate(fiber: Fiber) {
        updateForcedState(fiber, false);
      },
      scheduleRetry(fiber: Fiber) {
        updateForcedState(fiber, true);
      },
      scheduleRefresh(root: FiberRoot, update: any) {
        scheduleRefresh(getNodeOfRoot(root), update);
      },
      scheduleRoot(root: FiberRoot, element: any) {
        scheduleRoot(getNodeOfRoot(root), element);
      },
    },
  };
}

// What React calls when something happens. A hook that supports nodes returns this from
// connect(), or null if it only knows another version of what React gave to it.
export function connectToHook(hook: Object, nodeRenderer: NodeRenderer): any {
  if (nodeRenderer.apiVersion !== SUPPORTED_API_VERSION) {
    return null;
  }
  const {renderer, tree} = connectRenderer(nodeRenderer);
  // Fast Refresh and others replace these functions, so they're looked up each time.
  const id = hook.inject(renderer);
  return {
    onSchedule(rootNode: DevToolsNode, children: mixed) {
      if (typeof hook.onScheduleFiberRoot === 'function') {
        hook.onScheduleFiberRoot(id, tree.getRoot(rootNode), children);
      }
    },
    onCommit(
      rootNode: DevToolsNode,
      priorityLevel: void | number,
      didError: boolean,
    ) {
      const root = tree.commit(rootNode);
      hook.onCommitFiberRoot(id, root, priorityLevel, didError);
    },
    onEffects(
      rootNode: DevToolsNode,
      effectDuration: void | number,
      passiveEffectDuration: void | number,
    ) {
      const root: any = tree.getRoot(rootNode);
      root.effectDuration = effectDuration;
      root.passiveEffectDuration = passiveEffectDuration;
      hook.onPostCommitFiberRoot(id, root);
    },
    setStrictMode(isStrictMode: boolean) {
      if (typeof hook.setStrictMode === 'function') {
        hook.setStrictMode(id, isStrictMode);
      }
    },
  };
}

export type TreeOfFibers = {
  renderer: ReactRenderer,
  // Has to be called for each commit.
  commit: (root: FiberRoot) => FiberRoot,
  // Has to be called after the passive effects of a commit.
  finishCommit: (root: FiberRoot) => FiberRoot,
};

// Our releases have DevTools and React from the same commit, and React's version ends with
// it, like 19.3.0+2076715a04. Both don't have it if someone builds them in another way.
function isFromOtherRelease(version: string): boolean {
  const commit = version.split('+')[1];
  const ownVersion = process.env.DEVTOOLS_VERSION;
  return (
    commit !== undefined &&
    ownVersion !== undefined &&
    !ownVersion.endsWith('-' + commit)
  );
}

// A production build of React can't describe its tree, because that would make it larger
// for everyone. So this reads its fibers with a copy of what the development build does.
// It never changes them, and only works with the same version. Returns null for versions
// of React that have fibers like the backend expects them, and for another release of ours,
// because its fields can have other names. DevTools say that they don't support that one.
export function readTreeOfFibers(internals: any): TreeOfFibers | null {
  const {dispatcherRef, forEachDirectUpdate, getFirstStandIn, ...rest} =
    internals;
  if (
    dispatcherRef === undefined ||
    forEachDirectUpdate === undefined ||
    getFirstStandIn === undefined ||
    isFromOtherRelease(internals.version)
  ) {
    return null;
  }
  // Collecting garbage takes much longer with thousands of nodes in a WeakMap. So only roots
  // are in one, and the tree tells when to forget the others.
  const nodes: Map<Fiber, DevToolsNode> = new Map();
  const rootNodes: WeakMap<Fiber, DevToolsNode> = new WeakMap();
  const {getNode, getFiber, readTree, readParents} = createDevToolsReader(
    forEachDirectUpdate,
    getFirstStandIn,
    {
      get: fiber => (fiber.tag === HostRoot ? rootNodes : nodes).get(fiber),
      set: (fiber, node) =>
        (fiber.tag === HostRoot ? rootNodes : nodes).set(fiber, node),
    },
    // Other renderers keep the long names.
    internals.bundleType === 0 && internals.rendererPackageName === 'react-dom'
      ? {...longFieldNames, ...shortFieldNames}
      : longFieldNames,
  );
  const {commit, getRoot, setHasContent, readAgain} = createNodeTree(
    readTree,
    readParents,
    node => {
      nodes.delete(getFiber(node));
    },
  );
  return {
    renderer: {
      ...rest,
      currentDispatcherRef: dispatcherRef,
      setHasContent,
      readAgain,
    },
    commit: root => commit(getNode(root.current)),
    finishCommit(committedRoot) {
      const root: any = getRoot(getNode(committedRoot.current));
      root.effectDuration = committedRoot.effectDuration;
      root.passiveEffectDuration = committedRoot.passiveEffectDuration;
      return root;
    },
  };
}

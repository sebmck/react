/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

import type {ReactContext} from 'shared/ReactTypes';
import type {
  Fiber,
  ContextDependency,
  Dependencies,
} from './ReactInternalTypes';
import type {Lanes} from './ReactFiberLane';
import type {Hook} from './ReactFiberHooks';

import {isPrimaryRenderer, HostTransitionContext} from './ReactFiberConfig';
import {
  ContextProvider,
  DehydratedFragment,
  HostComponent,
  SuspenseComponent,
} from './ReactWorkTags';
import {
  addChildLanesToNode,
  addLanesToNode,
  includesSomeLane,
  mergeLanes,
} from './ReactFiberLane';
import {
  PermanentFiberId,
  forgetChildrenWithWork,
  markChildWithWork,
  getParentOfChildren,
  getPermanentFiber,
  getFiberDependencies,
  getFiberRenderId,
  getFiberType,
  setFiberDependencies,
} from './ReactFiberPermanentFiber';
import {
  ContextStatic,
  NoFlags,
  DidPropagateContext,
  NeedsPropagation,
} from './ReactFiberFlags';

import {
  HasDependenciesMode,
  HasInlineRefMode,
  NoMode,
  TrackedChildrenMode,
} from './ReactTypeOfMode';
import is from 'shared/objectIs';
import {getHostTransitionProvider} from './ReactFiberHostContext';

// What a provider on the stack replaced in its context.
type ProvidedValue = {
  provider: Fiber,
  valueAbove: any,
  // Only in development.
  rendererAbove: Object | null | void,
  changedAbove: boolean,
  outer: ProvidedValue | null,
};

// Of the closest provider. This isn't on the stack for cursors since pushing something there is
// a call. If there's no room for one, a provider must be either on the stack or not.
let closestProvidedValue: ProvidedValue | null = null;

let rendererSigil;
if (__DEV__) {
  // Use this to detect multiple renderers using the same context
  rendererSigil = {};
}

let currentlyRenderingFiber: Fiber | null = null;
let lastReconciledDependencies: Dependencies | null = null;
let lastContextDependency: ContextDependency<mixed> | null = null;

// A direct update, a bailout and the hooks check can all visit the same
// list. Remember where we found a change so we can check that item first.
let changedList: Dependencies | null = null;
let changedItem: ContextDependency<mixed> | null = null;

let isDisallowedContextReadInDEV: boolean = false;

export function resetContextDependencies(): void {
  // This is called right before React yields execution, to ensure `readContext`
  // cannot be called outside the render phase.
  currentlyRenderingFiber = null;
  lastContextDependency = null;
  lastReconciledDependencies = null;
  changedList = null;
  changedItem = null;
  if (__DEV__) {
    isDisallowedContextReadInDEV = false;
  }
}

export function enterDisallowedContextReadInDEV(): void {
  if (__DEV__) {
    isDisallowedContextReadInDEV = true;
  }
}

export function exitDisallowedContextReadInDEV(): void {
  if (__DEV__) {
    isDisallowedContextReadInDEV = false;
  }
}

// Only the closest provider of each context matters. Save its previous
// membership on the provider stack instead of copying all the outer contexts.
const changedContexts: Set<ReactContext<any>> = new Set();

function setContextChanged(context: ReactContext<any>, changed: boolean): void {
  if (changed) {
    changedContexts.add(context);
  } else if (changedContexts.size !== 0) {
    changedContexts.delete(context);
  }
}

// Reading the value can throw. This is also asked in a commit, which must not fail, and where
// a provider is rendered with that value, it throws again.
export function hasSameValue(prevProps: any, nextProps: any): boolean {
  try {
    return prevProps === nextProps || is(prevProps.value, nextProps.value);
  } catch {
    return false;
  }
}

function didProviderChange(providerFiber: Fiber): boolean {
  const current = providerFiber.alternate;
  return (
    current !== null &&
    providerFiber.tag === ContextProvider &&
    !hasSameValue(current.memoizedProps, providerFiber.memoizedProps)
  );
}

// Whether something above has a different value than before that a component
// could read. Then all children have to be visited, to find out if they do.
export function hasChangedProvider(): boolean {
  return changedContexts.size > 0 || didHostTransitionChange();
}

// Whether a permanent fiber, or something in it, may have read a context.
export function mayReadContext(fiber: Fiber): boolean {
  return ((fiber.flags | fiber.subtreeFlags) & ContextStatic) !== NoFlags;
}

function didHostTransitionChange(): boolean {
  const provider = getHostTransitionProvider();
  return provider !== null && didFormChange(provider);
}

function didFormChange(form: Fiber): boolean {
  const current = form.alternate;
  if (current === null) {
    return false;
  }
  const oldStateHook: Hook = current.memoizedState;
  const newStateHook: Hook = form.memoizedState;
  return oldStateHook.memoizedState !== newStateHook.memoizedState;
}

// The same for a single node, before it's on the stack. A form provides its status.
export function providesChangedContext(fiber: Fiber): boolean {
  return fiber.tag === HostComponent &&
    (fiber.mode & HasInlineRefMode) === NoMode &&
    fiber.memoizedState !== null
    ? didFormChange(fiber)
    : didProviderChange(fiber);
}

// The value is read once it's on the stack. So if that throws, it can be popped like any other.
export function pushProvider<T>(
  providerFiber: Fiber,
  context: ReactContext<T>,
  props: any,
): void {
  const changedAbove = changedContexts.has(context);
  const changedInside = didProviderChange(providerFiber);
  let rendererAbove;
  // $FlowFixMe[constant-condition]
  if (isPrimaryRenderer) {
    if (__DEV__) {
      rendererAbove = context._currentRenderer;
      if (
        rendererAbove !== undefined &&
        rendererAbove !== null &&
        rendererAbove !== rendererSigil
      ) {
        console.error(
          'Detected multiple renderers concurrently rendering the ' +
            'same context provider. This is currently unsupported.',
        );
      }
      context._currentRenderer = rendererSigil;
    }
    closestProvidedValue = {
      provider: providerFiber,
      valueAbove: context._currentValue,
      rendererAbove,
      changedAbove,
      outer: closestProvidedValue,
    };
    setContextChanged(context, changedInside);
    context._currentValue = props.value;
  } else {
    if (__DEV__) {
      rendererAbove = context._currentRenderer2;
      if (
        rendererAbove !== undefined &&
        rendererAbove !== null &&
        rendererAbove !== rendererSigil
      ) {
        console.error(
          'Detected multiple renderers concurrently rendering the ' +
            'same context provider. This is currently unsupported.',
        );
      }
      context._currentRenderer2 = rendererSigil;
    }
    closestProvidedValue = {
      provider: providerFiber,
      valueAbove: context._currentValue2,
      rendererAbove,
      changedAbove,
      outer: closestProvidedValue,
    };
    setContextChanged(context, changedInside);
    context._currentValue2 = props.value;
  }
}

export function popProvider(
  context: ReactContext<any>,
  providerFiber: Fiber,
): void {
  const provided = closestProvidedValue;
  if (provided === null || provided.provider !== providerFiber) {
    // There was no room to push it.
    return;
  }
  // $FlowFixMe[constant-condition]
  if (isPrimaryRenderer) {
    context._currentValue = provided.valueAbove;
    if (__DEV__) {
      context._currentRenderer = provided.rendererAbove as any;
    }
  } else {
    context._currentValue2 = provided.valueAbove;
    if (__DEV__) {
      context._currentRenderer2 = provided.rendererAbove as any;
    }
  }
  setContextChanged(context, provided.changedAbove);
  closestProvidedValue = provided.outer;
}

// Takes off all providers that were pushed since this one was the closest. After an error, only
// this list knows which those are. If there's no room for that, this throws, and a caller goes
// on with it.
export function popProvidersInside(outer: ProvidedValue | null): void {
  while (closestProvidedValue !== outer && closestProvidedValue !== null) {
    const provider: Fiber = closestProvidedValue.provider;
    popProvider(getFiberType(provider), provider);
  }
}

export function scheduleContextWorkOnParentPath(
  parent: Fiber | null,
  renderLanes: Lanes,
  propagationRoot: Fiber,
  child: Fiber | null = null,
) {
  // Update the child lanes of all the ancestors, including the alternates.
  let node = parent;
  while (node !== null) {
    // Track the path only when we know which permanent child got work.
    if (
      child !== null &&
      getFiberRenderId(child) === PermanentFiberId &&
      getFiberRenderId(node) === PermanentFiberId
    ) {
      markChildWithWork(node, child);
    } else {
      forgetChildrenWithWork(getPermanentFiber(node));
    }
    // Even if this node already has them, its parents may not. childLanes can be
    // inconsistent with the surroundings inside of offscreen or fallback trees.
    addChildLanesToNode(node, renderLanes);
    if (node === propagationRoot) {
      break;
    }
    child = node;
    node = node.return;
  }
  if (__DEV__) {
    if (node !== propagationRoot) {
      console.error(
        'Expected to find the propagation root when scheduling context work. ' +
          'This error is likely caused by a bug in React. Please file an issue.',
      );
    }
  }
}

// Marks a node that has to be worked on because of a context, and its parents.
export function scheduleContextWorkOnFiber(
  fiber: Fiber,
  renderLanes: Lanes,
  propagationRoot: Fiber,
): void {
  addLanesToNode(fiber, renderLanes);
  scheduleContextWorkOnParentPath(
    fiber.return,
    renderLanes,
    propagationRoot,
    fiber,
  );
}

// Whether work on a node read these contexts after they changed. That's so if a transition
// waits for data, and what's around the work begins again. It must not get lanes for them
// then: it isn't rendered again, so it would keep them, and render and commit once more for
// nothing. They can't be taken away later, because the same lanes can also be there for an
// update or a deferred value. The work can be from another render, also from one that was given
// up: a new one takes its lanes from the permanent fiber, which always gets them.
function hasReadNewValues(work: Fiber, contexts: Set<any>): boolean {
  const workDeps = getFiberDependencies(work);
  let dependency = workDeps !== null ? workDeps.firstContext : null;
  if (dependency === null) {
    return false;
  }
  while (dependency !== null) {
    const context: any = dependency.context;
    if (
      contexts.has(context) &&
      !is(readCurrentValue(context), dependency.memoizedValue)
    ) {
      return false;
    }
    dependency = dependency.next;
  }
  return true;
}

function propagateContextChanges(
  workInProgress: Fiber,
  contexts: Set<any>,
  renderLanes: Lanes,
  forcePropagateEntireTree: boolean,
): void {
  let fiber = workInProgress.child;
  // If the children are still the permanent ones, so is their parent.
  const parent = getParentOfChildren(workInProgress);
  // What a render works on doesn't know yet what's in it.
  const isPermanent = getFiberRenderId(parent) === PermanentFiberId;
  if (fiber !== null) {
    // Set the return pointer of the child to the work-in-progress fiber.
    fiber.return = parent;
  }
  // The path from this ancestor to the root was already marked during
  // this traversal. Stop there after recording the new child with work.
  let lastParent: Fiber | null = null;
  // Nearby consumers often read the same context. Keep the last match local
  // to this traversal because nested providers can change the list.
  let lastMatch: ReactContext<mixed> | null = null;
  while (fiber !== null) {
    let nextFiber;

    // Visit this fiber.
    const list = getFiberDependencies(fiber);
    if (list !== null) {
      nextFiber = fiber.child;

      let dep = list.firstContext;
      while (dep !== null) {
        const dependency = dep;
        const consumer = fiber;
        const context = dependency.context;
        if (context === lastMatch || contexts.has(context)) {
          lastMatch = context;
          // Match! Schedule an update on this fiber.

          // In the lazy implementation, don't mark a dirty flag on the
          // dependency itself. Not all changes are propagated, so we can't
          // rely on the propagation function alone to determine whether
          // something has changed; the consumer will check. In the future, we
          // could add back a dirty flag as an optimization to avoid double
          // checking, but until we have selectors it's not really worth
          // the trouble.
          const permanent = getPermanentFiber(consumer);
          const work = permanent.alternate;
          if (work !== null && hasReadNewValues(work, contexts)) {
            // Only the permanent one, in case that this work is given up.
            permanent.lanes = mergeLanes(permanent.lanes, renderLanes);
          } else {
            addLanesToNode(consumer, renderLanes);
          }
          // Siblings share the path we just marked. Only a tracked list
          // needs to record each additional child with work.
          const owner = consumer.return;
          if (
            owner !== lastParent ||
            owner === null ||
            !isPermanent ||
            (owner.mode & TrackedChildrenMode) !== NoMode
          ) {
            scheduleContextWorkOnParentPath(
              owner,
              renderLanes,
              lastParent ?? parent,
              consumer,
            );
            lastParent = owner;
          }

          if (!forcePropagateEntireTree) {
            // During lazy propagation, when we find a match, we can defer
            // propagating changes to the children, because we're going to
            // visit them during render. We should continue propagating the
            // siblings, though
            nextFiber = null;
          }

          // Since we already found a match, we can stop traversing the
          // dependency list.
          break;
        }
        dep = dependency.next;
      }
    } else if (fiber.tag === DehydratedFragment) {
      // If a dehydrated suspense boundary is in this subtree, we don't know
      // if it will have any context consumers in it. The best we can do is
      // mark it as having updates.
      const parentSuspense = fiber.return;

      if (parentSuspense === null) {
        throw new Error(
          'We just came from a parent so we must have had a parent. This is a bug in React.',
        );
      }

      addLanesToNode(parentSuspense, renderLanes);
      // This is intentionally passing this fiber as the parent
      // because we want to schedule this fiber as having work
      // on its children. We'll use the childLanes on
      // this fiber to indicate that a context has changed.
      scheduleContextWorkOnParentPath(
        parentSuspense,
        renderLanes,
        lastParent ?? parent,
      );
      lastParent = parentSuspense;
      nextFiber = null;
    } else if (
      fiber.tag === SuspenseComponent &&
      fiber.memoizedState !== null &&
      fiber.memoizedState.dehydrated === null
    ) {
      // This is a client-rendered Suspense boundary that is currently
      // showing its fallback. The primary children may include context
      // consumers. If they suspended during the initial mount, their fibers
      // were discarded, since there was no current tree to preserve them.
      // Mark the Suspense boundary itself for retry. When it re-renders, it
      // will re-mount the primary children, which will read the updated
      // context value.
      scheduleContextWorkOnFiber(fiber, renderLanes, lastParent ?? parent);
      lastParent = fiber.return;
      // If the primary children were already mounted when they suspended,
      // their fibers are still in the tree, hidden, and they are not
      // re-mounted when the boundary re-renders. Traverse down into them,
      // and then into the fallback children, which are visible to the user.
      nextFiber = fiber.child;
    } else {
      // Traverse down.
      nextFiber = isPermanent && !mayReadContext(fiber) ? null : fiber.child;
    }

    if (nextFiber !== null) {
      const childrenParent = getParentOfChildren(fiber);
      // A nested provider masks this context until we visit its siblings.
      const providerContext =
        fiber.tag === ContextProvider ? getFiberType(fiber) : null;
      const hidesContext =
        providerContext !== null && contexts.has(providerContext);
      if (hidesContext && contexts.size === 1) {
        nextFiber = null;
      } else if (childrenParent !== fiber || hidesContext) {
        if (hidesContext && providerContext !== null) {
          contexts.delete(providerContext);
        }
        try {
          propagateContextChanges(
            childrenParent,
            contexts,
            renderLanes,
            forcePropagateEntireTree,
          );
        } finally {
          if (hidesContext && providerContext !== null) {
            contexts.add(providerContext);
          }
        }
        if (includesSomeLane(childrenParent.childLanes, renderLanes)) {
          scheduleContextWorkOnParentPath(
            fiber,
            renderLanes,
            lastParent ?? parent,
          );
          lastParent = fiber;
        }
        nextFiber = null;
      }
    }

    if (nextFiber !== null) {
      // Set the return pointer of the child to the work-in-progress fiber.
      nextFiber.return = fiber;
    } else {
      // No child. Traverse to next sibling.
      nextFiber = fiber;
      while (nextFiber !== null) {
        if (nextFiber === parent) {
          // We're back to the root of this subtree. Exit.
          nextFiber = null;
          break;
        }
        if (nextFiber === lastParent) {
          // Its siblings only share the path above it.
          lastParent = nextFiber.return;
        }
        let sibling = nextFiber.sibling;
        if (isPermanent) {
          // The permanent tree already has its return pointers. Skip whole
          // subtrees with no readers, just as when descending above.
          while (
            sibling !== null &&
            !mayReadContext(sibling) &&
            sibling.tag !== DehydratedFragment
          ) {
            sibling = sibling.sibling;
          }
        }
        if (sibling !== null) {
          // Set the return pointer of the sibling to the work-in-progress fiber.
          sibling.return = nextFiber.return;
          nextFiber = sibling;
          break;
        }
        // No more siblings. Traverse up.
        nextFiber = nextFiber.return;
      }
    }
    fiber = nextFiber;
  }
}

export function lazilyPropagateParentContextChanges(
  current: Fiber,
  workInProgress: Fiber,
  renderLanes: Lanes,
): boolean {
  const forcePropagateEntireTree = false;
  return propagateParentContextChanges(
    workInProgress,
    renderLanes,
    forcePropagateEntireTree,
  );
}

// Used for propagating a deferred tree (Suspense, Offscreen). We must propagate
// to the entire subtree, because we won't revisit it until after the current
// render has completed, at which point we'll have lost track of which providers
// have changed.
export function propagateParentContextChangesToDeferredTree(
  current: Fiber,
  workInProgress: Fiber,
  renderLanes: Lanes,
) {
  const forcePropagateEntireTree = true;
  propagateParentContextChanges(
    workInProgress,
    renderLanes,
    forcePropagateEntireTree,
  );
}

function propagateParentContextChanges(
  workInProgress: Fiber,
  renderLanes: Lanes,
  forcePropagateEntireTree: boolean,
): boolean {
  if (!hasChangedProvider()) {
    return false;
  }

  // A parent that already propagated may have done it lazily: it stopped at
  // the first consumer on each path, because this render will visit the rest.
  // That's not enough for a deferred tree, so in that case, always do it.
  if (!forcePropagateEntireTree) {
    let parent: null | Fiber = workInProgress;
    while (parent !== null && (parent.flags & NeedsPropagation) === NoFlags) {
      if ((parent.flags & DidPropagateContext) !== NoFlags) {
        return false;
      }
      // Lazy propagation stopped at the previous consumer. If it stopped
      // reading context this render, it didn't set NeedsPropagation again.
      const current = parent.alternate;
      if (current !== null && getFiberDependencies(current) !== null) {
        break;
      }
      if (
        didProviderChange(parent) ||
        (parent === getHostTransitionProvider() && didHostTransitionChange())
      ) {
        // This changed after what's above it was propagated.
        break;
      }
      parent = parent.return;
    }
  }

  // Search through the children and propagate the changes.
  const addHostContext =
    didHostTransitionChange() && !changedContexts.has(HostTransitionContext);
  if (addHostContext) {
    changedContexts.add(HostTransitionContext);
  }
  try {
    propagateContextChanges(
      workInProgress,
      changedContexts,
      renderLanes,
      forcePropagateEntireTree,
    );
  } finally {
    if (addHostContext) {
      changedContexts.delete(HostTransitionContext);
    }
  }

  // This is an optimization so that we only propagate once per subtree. If a
  // deeply nested child bails out, and it calls this propagation function, it
  // uses this flag to know that the remaining ancestor providers have already
  // been propagated.
  //
  // NOTE: This optimization is only necessary because we sometimes enter the
  // begin phase of nodes that don't have any work scheduled on them —
  // specifically, the siblings of a node that _does_ have scheduled work. The
  // siblings will bail out and call this function again, even though we already
  // propagated content changes to it and its subtree. So we use this flag to
  // mark that the parent providers already propagated.
  //
  // Unfortunately, though, we need to ignore this flag when we're inside a
  // tree whose context propagation was deferred — that's what the
  // `NeedsPropagation` flag is for.
  //
  // If we could instead bail out before entering the siblings' begin phase,
  // then we could remove both `DidPropagateContext` and `NeedsPropagation`.
  // Consider this as part of the next refactor to the fiber tree structure.
  workInProgress.flags |= DidPropagateContext;
  return true;
}

export function readCurrentValue<T>(context: ReactContext<T>): T {
  // $FlowFixMe[constant-condition]
  return isPrimaryRenderer ? context._currentValue : context._currentValue2;
}

export function checkIfContextChanged(
  currentDependencies: Dependencies,
): boolean {
  // Iterate over the current dependencies to see if something changed. This
  // only gets called if props and state has already bailed out, so it's a
  // relatively uncommon path, except at the root of a changed subtree.
  // Alternatively, we could move these comparisons into `readContext`, but
  // that's a much hotter path, so I think this is an appropriate trade off.
  if (currentDependencies === changedList) {
    // A provider may have changed again, so always read its current value.
    const item = changedItem;
    if (
      item !== null &&
      !is(readCurrentValue(item.context), item.memoizedValue)
    ) {
      return true;
    }
  }
  let dependency = currentDependencies.firstContext;
  while (dependency !== null) {
    const oldValue = dependency.memoizedValue;
    if (!is(readCurrentValue(dependency.context), oldValue)) {
      if (dependency !== currentDependencies.firstContext) {
        changedList = currentDependencies;
        changedItem = dependency;
      }
      return true;
    }
    dependency = dependency.next;
  }
  return false;
}

export function prepareToReadContext(
  workInProgress: Fiber,
  renderLanes: Lanes,
): void {
  currentlyRenderingFiber = workInProgress;
  lastContextDependency = null;
  lastReconciledDependencies = null;
  if ((workInProgress.mode & HasDependenciesMode) !== NoMode) {
    setFiberDependencies(workInProgress, null);
  }
}

// The same for a component with hooks. Those know which one renders, so this doesn't have to
// remember it as well.
export function prepareHooksToReadContext(workInProgress: Fiber): void {
  currentlyRenderingFiber = null;
  lastReconciledDependencies = null;
  lastContextDependency = null;
  if ((workInProgress.mode & HasDependenciesMode) !== NoMode) {
    setFiberDependencies(workInProgress, null);
  }
}

// Called if a component has rendered before, and only its children are missing.
function continueToReadContext(component: Fiber): void {
  const dependencies = getFiberDependencies(component);
  let dependency = dependencies !== null ? dependencies.firstContext : null;
  lastContextDependency = null;
  while (dependency !== null) {
    lastContextDependency = dependency;
    dependency = dependency.next;
  }
  currentlyRenderingFiber = component;
}

export function readContextOfHooks<T>(
  // Null if it's a class that renders.
  component: Fiber | null,
  context: ReactContext<T>,
): T {
  if (__DEV__) {
    warnIfReadIsDisallowed();
  }
  return readContextForConsumer(
    component !== null ? component : currentlyRenderingFiber,
    context,
  );
}

function warnIfReadIsDisallowed(): void {
  if (__DEV__) {
    // This warning would fire if you read context inside a Hook like useMemo.
    // Unlike the class check below, it's not enforced in production for perf.
    if (isDisallowedContextReadInDEV) {
      console.error(
        'Context can only be read while React is rendering. ' +
          'In classes, you can read it in the render method or getDerivedStateFromProps. ' +
          'In function components, you can read it directly in the function body, but not ' +
          'inside Hooks like useReducer() or useMemo().',
      );
    }
  }
}

export function readContext<T>(context: ReactContext<T>): T {
  if (__DEV__) {
    warnIfReadIsDisallowed();
  }
  return readContextForConsumer(currentlyRenderingFiber, context);
}

// Called before something that's read again whenever this fiber begins can read a context.
export function readContextsFor(consumer: Fiber): void {
  const current = consumer.alternate;
  if (
    current !== null &&
    getFiberDependencies(consumer) === getFiberDependencies(current)
  ) {
    // Nothing has read a context for it in this render. These are the previous ones.
    setFiberDependencies(consumer, null);
  }
  // Contexts used as siblings are normally read back to back. If another
  // component rendered in between, find the end of this list again.
  const dependencies = getFiberDependencies(consumer);
  if (
    consumer !== currentlyRenderingFiber ||
    dependencies === null ||
    dependencies !== lastReconciledDependencies
  ) {
    continueToReadContext(consumer);
  }
}

// Reads a context that is used as a child.
export function readContextDuringReconciliation<T>(
  consumer: Fiber,
  context: ReactContext<T>,
): T {
  readContextsFor(consumer);
  const value = readContextForConsumer(consumer, context);
  lastReconciledDependencies = getFiberDependencies(consumer);
  return value;
}

function readContextForConsumer<T>(
  consumer: Fiber | null,
  context: ReactContext<T>,
): T {
  // $FlowFixMe[constant-condition]
  const value = isPrimaryRenderer
    ? context._currentValue
    : context._currentValue2;

  const contextItem = {
    context: context as any as ReactContext<mixed>,
    memoizedValue: value,
    next: null,
  };

  if (lastContextDependency === null) {
    if (consumer === null) {
      throw new Error(
        'Context can only be read while React is rendering. ' +
          'In classes, you can read it in the render method or getDerivedStateFromProps. ' +
          'In function components, you can read it directly in the function body, but not ' +
          'inside Hooks like useReducer() or useMemo().',
      );
    }

    // This is the first dependency for this component. Create a new list.
    // $FlowFixMe[incompatible-type]
    lastContextDependency = contextItem;
    setFiberDependencies(
      consumer,
      __DEV__
        ? // $FlowFixMe[incompatible-type]
          {
            firstContext: contextItem,
            _debugThenableState: null,
          }
        : // $FlowFixMe[incompatible-type]
          {
            firstContext: contextItem,
          },
    );
    consumer.flags |= NeedsPropagation | ContextStatic;
  } else {
    // Append a new context item.
    // $FlowFixMe[incompatible-type]
    lastContextDependency = lastContextDependency.next = contextItem;
  }
  return value;
}

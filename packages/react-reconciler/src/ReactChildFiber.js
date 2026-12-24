/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

import type {ReactElement} from 'shared/ReactElementType';
import type {
  Thenable,
  ReactDebugInfo,
  ReactComponentInfo,
  SuspenseListRevealOrder,
  ReactKey,
  ReactOptimisticKey,
} from 'shared/ReactTypes';
import type {Fiber} from './ReactInternalTypes';
import type {Lanes} from './ReactFiberLane';
import type {ThenableState} from './ReactFiberThenable';

import getComponentNameFromFiber from 'react-reconciler/src/getComponentNameFromFiber';
import {
  Placement,
  ChildDeletion,
  Forked,
  MaySuspendCommit,
  NoFlags,
  PerformedWork,
  PlacementDEV,
} from './ReactFiberFlags';
import {
  getIteratorFn,
  ASYNC_ITERATOR,
  REACT_ELEMENT_TYPE,
  REACT_PORTAL_TYPE,
  REACT_LAZY_TYPE,
  REACT_CONTEXT_TYPE,
  REACT_LEGACY_ELEMENT_TYPE,
  isOptimisticKey,
  isFragmentType,
} from 'shared/ReactSymbols';
import {
  HostRoot,
  HostComponent,
  HostText,
  HostPortal,
  Fragment,
  FunctionComponent,
  MemoComponent,
  SimpleMemoComponent,
} from './ReactWorkTags';
import isArray from 'shared/isArray';
import {
  enableAsyncIterableChildren,
  enableOptimisticKey,
  enableProfilerTimer,
} from 'shared/ReactFeatureFlags';
import {canSkipUpdate} from './ReactFiberConfig';

import {
  createWorkInProgress,
  createWorkInProgressWithLinks,
  createFiberFromElement,
  createFiberFromFragment,
  createFiberFromText,
  createFiberFromPortal,
  createFiberFromThrow,
} from './ReactFiber';
import {isCompatibleFamilyForHotReloading} from './ReactFiberHotReloading';
import {canRenderPartialChildren} from './ReactFiberPermanentTree';
import {
  addFiberDeletion,
  getFiberRenderId,
  getFiberType,
  getPendingPropsInDEV,
  getPermanentFiber,
  hasPartialChildren,
  hasSameFiberRef,
  getChildrenWithWork,
  isComponentFiber,
  setFiberRef,
} from './ReactFiberPermanentFiber';
import {
  HasInlineRefMode,
  NoMode,
  PartialChildrenMode,
  ProfileMode,
  SuspenseyImagesMode,
} from './ReactTypeOfMode';
import type {OutdatedChildren} from './ReactFiberPausedRender';
import {hasSameAttributes} from './ReactFiberHostUpdate';
import {hasChangedProvider, mayReadContext} from './ReactFiberNewContext';
import is from 'shared/objectIs';
import hasOwn from 'shared/hasOwn';
import {includesSomeLane} from './ReactFiberLane';
import {getIsHydrating} from './ReactFiberHydrationContext';
import {
  isPausedRenderId,
  resumedRender,
  reuseChild,
  mayReuseMountedChildren,
  reuseMountedChildren,
  compareMemo,
  currentRenderSlotBits,
} from './ReactFiberPausedRender';
import {pushTreeFork} from './ReactFiberTreeContext';
import {
  SuspenseException,
  SuspenseActionException,
  createThenableState,
  trackUsedThenable,
  resolveLazy,
  isLazyType,
} from './ReactFiberThenable';
import {forgetRenderedComponent} from './ReactFiberHooks';
import {
  readContextDuringReconciliation,
  readContextsFor,
} from './ReactFiberNewContext';

import {runWithFiberInDEV} from './ReactCurrentFiber';

// This tracks the thenables that are unwrapped during reconcilation.
let thenableState: ThenableState | null = null;
let thenableIndexCounter: number = 0;

// Server Components Meta Data
let currentDebugInfo: null | ReactDebugInfo = null;

function pushDebugInfo(
  debugInfo: null | ReactDebugInfo,
): null | ReactDebugInfo {
  if (!__DEV__) {
    return null;
  }
  const previousDebugInfo = currentDebugInfo;
  if (debugInfo == null) {
    // Leave inplace
  } else if (previousDebugInfo === null) {
    currentDebugInfo = debugInfo;
  } else {
    // If we have two debugInfo, we need to create a new one. This makes the array no longer
    // live so we'll miss any future updates if we received more so ideally we should always
    // do this after both have fully resolved/unsuspended.
    currentDebugInfo = previousDebugInfo.concat(debugInfo);
  }
  return previousDebugInfo;
}

function getCurrentDebugTask(): null | ConsoleTask {
  // Get the debug task of the parent Server Component if there is one.
  if (__DEV__) {
    const debugInfo = currentDebugInfo;
    if (debugInfo != null) {
      for (let i = debugInfo.length - 1; i >= 0; i--) {
        if (debugInfo[i].name != null) {
          const componentInfo: ReactComponentInfo = debugInfo[i];
          const debugTask: ?ConsoleTask = componentInfo.debugTask;
          if (debugTask != null) {
            return debugTask;
          }
        }
      }
    }
  }
  return null;
}

let didWarnAboutMaps;
let didWarnAboutGenerators;
let ownerHasKeyUseWarning;
let ownerHasFunctionTypeWarning;
let ownerHasSymbolTypeWarning;
let warnForMissingKey = (
  returnFiber: Fiber,
  workInProgress: Fiber,
  child: mixed,
) => {};

if (__DEV__) {
  didWarnAboutMaps = false;
  didWarnAboutGenerators = false;

  /**
   * Warn if there's no key explicitly set on dynamic arrays of children or
   * object keys are not valid. This allows us to keep track of children between
   * updates.
   */
  ownerHasKeyUseWarning = {} as {[string]: boolean};
  ownerHasFunctionTypeWarning = {} as {[string]: boolean};
  ownerHasSymbolTypeWarning = {} as {[string]: boolean};

  warnForMissingKey = (
    returnFiber: Fiber,
    workInProgress: Fiber,
    child: mixed,
  ) => {
    if (child === null || typeof child !== 'object') {
      return;
    }
    if (
      !child._store ||
      ((child._store.validated || child.key != null) &&
        child._store.validated !== 2)
    ) {
      return;
    }

    if (typeof child._store !== 'object') {
      throw new Error(
        'React Component in warnForMissingKey should have a _store. ' +
          'This error is likely caused by a bug in React. Please file an issue.',
      );
    }

    // $FlowFixMe[cannot-write] unable to narrow type from mixed to writable object
    child._store.validated = 1;

    const componentName = getComponentNameFromFiber(returnFiber);

    const componentKey = componentName || 'null';
    if (ownerHasKeyUseWarning[componentKey]) {
      return;
    }
    ownerHasKeyUseWarning[componentKey] = true;

    const childOwner = child._owner;
    const parentOwner = returnFiber._debugOwner;

    let currentComponentErrorInfo = '';
    if (parentOwner && typeof parentOwner.tag === 'number') {
      const name = getComponentNameFromFiber(parentOwner as any);
      if (name) {
        currentComponentErrorInfo =
          '\n\nCheck the render method of `' + name + '`.';
      }
    }
    if (!currentComponentErrorInfo) {
      if (componentName) {
        currentComponentErrorInfo = `\n\nCheck the top-level render call using <${componentName}>.`;
      }
    }

    // Usually the current owner is the offender, but if it accepts children as a
    // property, it may be the creator of the child that's responsible for
    // assigning it a key.
    let childOwnerAppendix = '';
    if (childOwner != null && parentOwner !== childOwner) {
      let ownerName = null;
      if (typeof childOwner.tag === 'number') {
        ownerName = getComponentNameFromFiber(childOwner as any);
      } else if (typeof childOwner.name === 'string') {
        ownerName = childOwner.name;
      }
      if (ownerName) {
        // Give the component that originally created this child.
        childOwnerAppendix = ` It was passed a child from ${ownerName}.`;
      }
    }

    runWithFiberInDEV(workInProgress, () => {
      console.error(
        'Each child in a list should have a unique "key" prop.' +
          '%s%s See https://react.dev/link/warning-keys for more information.',
        currentComponentErrorInfo,
        childOwnerAppendix,
      );
    });
  };
}

// Given a fragment, validate that it can only be provided with fragment props
// We do this here instead of BeginWork because the Fragment fiber doesn't have
// the whole props object, only the children and is shared with arrays.
function validateFragmentProps(
  element: ReactElement,
  fiber: null | Fiber,
  returnFiber: Fiber,
) {
  if (__DEV__) {
    const keys = Object.keys(element.props);
    for (let i = 0; i < keys.length; i++) {
      const key = keys[i];
      if (key !== 'children' && key !== 'key' && key !== 'ref') {
        if (fiber === null) {
          // For unkeyed root fragments without refs, there's no Fiber.
          // We create a fake one just for error stack handling.
          fiber = createFiberFromElement(element, returnFiber.mode, 0);
          if (__DEV__) {
            fiber._debugInfo = currentDebugInfo;
          }
          fiber.return = returnFiber;
        }
        runWithFiberInDEV(
          fiber,
          erroredKey => {
            console.error(
              'Invalid prop `%s` supplied to `React.Fragment`. ' +
                'React.Fragment can only have `key`, `ref`, and `children` props.',
              erroredKey,
            );
          },
          key,
        );
        break;
      }
    }
  }
}

function unwrapThenable<T>(thenable: Thenable<T>): T {
  const index = thenableIndexCounter;
  thenableIndexCounter += 1;
  if (thenableState === null) {
    thenableState = createThenableState();
  }
  return trackUsedThenable(thenableState, thenable, index, null);
}

function coerceRef(workInProgress: Fiber, element: ReactElement): void {
  // TODO: This is a temporary, intermediate step. Now that enableRefAsProp is on,
  // we should resolve the `ref` prop during the begin phase of the component
  // it's attached to (HostComponent, ClassComponent, etc).
  const refProp = element.props.ref;
  // TODO: With enableRefAsProp now rolled out, we shouldn't use the `ref` field. We
  // should always read the ref from the prop.
  setFiberRef(workInProgress, refProp !== undefined ? refProp : null);
}

function throwOnInvalidObjectTypeImpl(returnFiber: Fiber, newChild: Object) {
  if (newChild.$$typeof === REACT_LEGACY_ELEMENT_TYPE) {
    throw new Error(
      'A React Element from an older version of React was rendered. ' +
        'This is not supported. It can happen if:\n' +
        '- Multiple copies of the "react" package is used.\n' +
        '- A library pre-bundled an old copy of "react" or "react/jsx-runtime".\n' +
        '- A compiler tries to "inline" JSX instead of using the runtime.',
    );
  }

  // $FlowFixMe[method-unbinding]
  const childString = Object.prototype.toString.call(newChild);

  throw new Error(
    `Objects are not valid as a React child (found: ${
      childString === '[object Object]'
        ? 'object with keys {' + Object.keys(newChild).join(', ') + '}'
        : childString
    }). ` +
      'If you meant to render a collection of children, use an array ' +
      'instead.',
  );
}

function throwOnInvalidObjectType(returnFiber: Fiber, newChild: Object) {
  const debugTask = getCurrentDebugTask();
  if (__DEV__ && debugTask !== null) {
    debugTask.run(
      throwOnInvalidObjectTypeImpl.bind(null, returnFiber, newChild),
    );
  } else {
    throwOnInvalidObjectTypeImpl(returnFiber, newChild);
  }
}

function warnOnFunctionTypeImpl(returnFiber: Fiber, invalidChild: Function) {
  if (__DEV__) {
    const parentName = getComponentNameFromFiber(returnFiber) || 'Component';

    if (ownerHasFunctionTypeWarning[parentName]) {
      return;
    }
    ownerHasFunctionTypeWarning[parentName] = true;

    const name = invalidChild.displayName || invalidChild.name || 'Component';

    if (returnFiber.tag === HostRoot) {
      console.error(
        'Functions are not valid as a React child. This may happen if ' +
          'you return %s instead of <%s /> from render. ' +
          'Or maybe you meant to call this function rather than return it.\n' +
          '  root.render(%s)',
        name,
        name,
        name,
      );
    } else {
      console.error(
        'Functions are not valid as a React child. This may happen if ' +
          'you return %s instead of <%s /> from render. ' +
          'Or maybe you meant to call this function rather than return it.\n' +
          '  <%s>{%s}</%s>',
        name,
        name,
        parentName,
        name,
        parentName,
      );
    }
  }
}

function warnOnFunctionType(returnFiber: Fiber, invalidChild: Function) {
  const debugTask = getCurrentDebugTask();
  if (__DEV__ && debugTask !== null) {
    debugTask.run(warnOnFunctionTypeImpl.bind(null, returnFiber, invalidChild));
  } else {
    warnOnFunctionTypeImpl(returnFiber, invalidChild);
  }
}

function warnOnSymbolTypeImpl(returnFiber: Fiber, invalidChild: symbol) {
  if (__DEV__) {
    const parentName = getComponentNameFromFiber(returnFiber) || 'Component';

    if (ownerHasSymbolTypeWarning[parentName]) {
      return;
    }
    ownerHasSymbolTypeWarning[parentName] = true;

    // eslint-disable-next-line react-internal/safe-string-coercion
    const name = String(invalidChild);

    if (returnFiber.tag === HostRoot) {
      console.error(
        'Symbols are not valid as a React child.\n' + '  root.render(%s)',
        name,
      );
    } else {
      console.error(
        'Symbols are not valid as a React child.\n' + '  <%s>%s</%s>',
        parentName,
        name,
        parentName,
      );
    }
  }
}

function warnOnSymbolType(returnFiber: Fiber, invalidChild: symbol) {
  const debugTask = getCurrentDebugTask();
  if (__DEV__ && debugTask !== null) {
    debugTask.run(warnOnSymbolTypeImpl.bind(null, returnFiber, invalidChild));
  } else {
    warnOnSymbolTypeImpl(returnFiber, invalidChild);
  }
}

export function reuseOrCreateWork(current: Fiber, pendingProps: any): Fiber {
  return (
    (resumedRender !== null && reuseChild(current, pendingProps)) ||
    createWorkInProgress(current, pendingProps)
  );
}

// This wrapper function exists because I expect to clone the code in each path
// to be able to optimize each path individually by branching early. This needs
// a compiler or we can do it manually. Helpers that don't need this branching
// live outside of this function.
// A lazy type is the same as what it resolves to.
function resolveType(type: any): any {
  return isLazyType(type) ? resolveLazy(type) : type;
}

function isSameType(fiber: Fiber, element: ReactElement): boolean {
  const {elementType} = fiber;
  const {type} = element;
  return (
    elementType === type ||
    (__DEV__ ? isCompatibleFamilyForHotReloading(fiber, element) : false) ||
    // This has to come after the Hot Reloading check above, because hot reloading
    // has different semantics than prod because it doesn't resuspend. So we can't
    // let the call below suspend.
    //
    // It compares the types of both elements, and not the type of the fiber,
    // because that can be the function in a memo.
    ((isLazyType(type) || isLazyType(elementType)) &&
      // It has no type until it's loaded, and then it can't be the same.
      getFiberType(fiber) !== null &&
      resolveType(type) === resolveType(elementType))
  );
}

// Whether an only child can be what had an optimistic key before. If another one
// has the key already, it's that one.
function canHaveKey(child: Fiber, key: ReactKey): boolean {
  if (!isOptimisticKey(child.key)) {
    return false;
  }
  let sibling = child.sibling;
  while (sibling !== null) {
    if (key !== null && sibling.key === key) {
      return false;
    }
    sibling = sibling.sibling;
  }
  return true;
}

// An iterator, like a generator or map.values(), can only be read once. But a render
// that continues can need the children again, because it doesn't call the component
// that returned them a second time.
const childrenOfIterators: WeakMap<
  Iterable<mixed>,
  Array<mixed>,
> = new WeakMap();

function readChildrenOfIterator(
  returnFiber: Fiber,
  iterator: ?Iterator<mixed>,
  // Then it takes another render of the component to read it again.
  isReadOnce: boolean,
): Array<mixed> {
  if (iterator == null) {
    throw new Error('An iterable object provided no iterator.');
  }
  // It can read contexts. The component that rendered last can be another one than the one
  // around it, because a render that goes on doesn't call that again.
  let consumer: Fiber | null = returnFiber;
  if (isReadOnce) {
    while (consumer !== null && !isComponentFiber(consumer)) {
      consumer = consumer.return;
    }
  }
  // Without a fiber in this render, it's in a list, and has usually rendered last.
  if (
    consumer !== null &&
    getFiberRenderId(consumer) === getFiberRenderId(returnFiber)
  ) {
    forgetRenderedComponent();
    readContextsFor(consumer);
  }
  const children: Array<mixed> = [];
  let step = iterator.next();
  while (!step.done) {
    children.push(step.value);
    step = iterator.next();
  }
  return children;
}

// False while something mounts whose parent hasn't mounted either. Then only that parent is
// inserted, and nothing can be deleted.
let shouldTrackSideEffects = false;

// Only updates have existing children to delete. Mounts always pass null.
export function deleteChild(returnFiber: Fiber, childToDelete: Fiber): void {
  addFiberDeletion(returnFiber, childToDelete);
  returnFiber.flags |= ChildDeletion;
}

function deleteRemainingChildren(
  returnFiber: Fiber,
  currentFirstChild: Fiber | null,
): null {
  // TODO: For the shouldClone case, this could be micro-optimized a bit by
  // assuming that after the first child we've already added everything.
  let childToDelete = currentFirstChild;
  while (childToDelete !== null) {
    deleteChild(returnFiber, childToDelete);
    childToDelete = childToDelete.sibling;
  }
  return null;
}

function mapRemainingChildren(
  currentFirstChild: Fiber,
): Map<string | number | ReactOptimisticKey, Fiber> {
  // Add the remaining children to a temporary map so that we can find them by
  // keys quickly. Implicit (null) keys get added to this set with their index
  // instead.
  const existingChildren: Map<
    | string
    | number
    // This type is only here for the case when enableOptimisticKey is disabled.
    // Remove it after it ships.
    | ReactOptimisticKey,
    Fiber,
  > = new Map();

  let existingChild: null | Fiber = currentFirstChild;
  while (existingChild !== null) {
    if (existingChild.key === null) {
      existingChildren.set(existingChild.index, existingChild);
    } else if (enableOptimisticKey && isOptimisticKey(existingChild.key)) {
      // For optimistic keys, we store the negative index (minus one) to differentiate
      // them from the regular indices. We'll look this up regardless of what the new
      // key is, if there's no other match.
      existingChildren.set(-existingChild.index - 1, existingChild);
    } else {
      existingChildren.set(existingChild.key as any, existingChild);
    }
    existingChild = existingChild.sibling;
  }
  return existingChildren;
}

function useFiber(fiber: Fiber, pendingProps: mixed): Fiber {
  // We currently set sibling to null and index to 0 here because it is easy
  // to forget to do before returning it. E.g. for the single child case.
  const clone = reuseOrCreateWork(fiber, pendingProps);
  clone.index = 0;
  clone.sibling = null;
  return clone;
}

function placeChild(newFiber: Fiber, lastPlacedIndex: number): number {
  const current = newFiber.alternate;
  if (current !== null) {
    const oldIndex = current.index;
    if (oldIndex < lastPlacedIndex) {
      // This is a move. The fiber already existed, so this is not a new
      // mount; don't set PlacementDEV, which would cause StrictMode to
      // re-run the effects in its subtree as if it had remounted.
      newFiber.flags |= Placement;
      return lastPlacedIndex;
    } else {
      // This item can stay in place.
      return oldIndex;
    }
  } else {
    // This is an insertion.
    newFiber.flags |= Placement | PlacementDEV;
    return lastPlacedIndex;
  }
}

function isIterableChild(child: any): boolean {
  return (
    isArray(child) ||
    !!getIteratorFn(child) ||
    (enableAsyncIterableChildren && typeof child[ASYNC_ITERATOR] === 'function')
  );
}

// What a child really is: a text, an element, a portal, something with more children, or null
// if it renders nothing. A lazy element, a promise and a context stand for what's in them,
// and that can be another one. Adds the debug info of those to the current one.
function resolveChild(
  returnFiber: Fiber,
  newChild: any,
  isTopLevel: boolean,
): any {
  let child = newChild;
  while (typeof child === 'object' && child !== null) {
    const {$$typeof} = child;
    if ($$typeof === REACT_ELEMENT_TYPE) {
      // Handle top level unkeyed fragments without refs
      // as if they were arrays. This leads to an ambiguity between <>{[...]}</> and <>...</>.
      // We treat the ambiguous cases above the same. A fragment inside of that one isn't at
      // the top level anymore, but one that something lazy resolves to is.
      if (
        !isTopLevel ||
        !isFragmentType(child.type) ||
        child.key !== null ||
        child.props.ref !== undefined
      ) {
        return child;
      }
      validateFragmentProps(child, null, returnFiber);
      child = child.props.children;
      if (
        typeof child === 'object' &&
        child !== null &&
        child.$$typeof === REACT_ELEMENT_TYPE
      ) {
        return child;
      }
      continue;
    }
    if (
      $$typeof === REACT_PORTAL_TYPE ||
      ($$typeof !== REACT_LAZY_TYPE && isIterableChild(child))
    ) {
      return child;
    }
    if ($$typeof === REACT_LAZY_TYPE) {
      pushDebugInfo(child._debugInfo);
      child = resolveLazy(child as any);
    } else if (typeof child.then === 'function') {
      // Usables are a valid React node type. When React encounters a Usable in
      // a child position, it unwraps it using the same algorithm as `use`. For
      // example, for promises, React will throw an exception to unwind the
      // stack, then replay the component once the promise resolves.
      //
      // The structure is a bit unfortunate. Ideally, we shouldn't need to
      // replay the entire begin phase of the parent fiber in order to reconcile
      // the children again. This would require a somewhat significant refactor,
      // because reconcilation happens deep within the begin phase, and
      // depending on the type of work, not always at the end. We should
      // consider as an future improvement.
      pushDebugInfo(child._debugInfo);
      child = unwrapThenable(child as Thenable<any>);
    } else if ($$typeof === REACT_CONTEXT_TYPE) {
      child = readContextDuringReconciliation(returnFiber, child);
    } else {
      throwOnInvalidObjectType(returnFiber, child);
    }
  }
  if (__DEV__) {
    if (typeof child === 'function') {
      warnOnFunctionType(returnFiber, child);
    }
    if (typeof child === 'symbol') {
      warnOnSymbolType(returnFiber, child);
    }
  }
  if (
    (typeof child === 'string' && child !== '') ||
    typeof child === 'number' ||
    typeof child === 'bigint'
  ) {
    // $FlowFixMe[unsafe-addition] Flow doesn't want us to use `+` operator with string and bigint
    return '' + child;
  }
  return null;
}

// Makes a fiber for a child, which resolveChild returned. If there's one in the same place, or
// with the same key, it continues with that if it's of the same kind.
function updateChild(
  returnFiber: Fiber,
  current: Fiber | null,
  child: any,
  lanes: Lanes,
): Fiber {
  let work;
  if (typeof child === 'string') {
    if (current !== null && current.tag === HostText) {
      work = useFiber(current, child);
    } else {
      work = createFiberFromText(child, returnFiber.mode, lanes);
      if (__DEV__) {
        // We treat the parent as the owner for stack purposes.
        work._debugOwner = getPermanentFiber(returnFiber);
        work._debugTask = returnFiber._debugTask;
      }
    }
  } else if (child.$$typeof === REACT_ELEMENT_TYPE) {
    pushDebugInfo(child._debugInfo);
    if (
      current !== null &&
      (isFragmentType(child.type)
        ? current.tag === Fragment
        : isSameType(current, child))
    ) {
      const {props} = child;
      work = useFiber(
        current,
        current.tag === Fragment ? props.children : props,
      );
      if (enableOptimisticKey) {
        // If the old key was optimistic we need to now save the real one.
        work.key = child.key;
      }
      if (__DEV__) {
        work._debugOwner = child._owner;
      }
    } else {
      work = createFiberFromElement(child, returnFiber.mode, lanes);
    }
    coerceRef(work, child);
  } else if (child.$$typeof === REACT_PORTAL_TYPE) {
    if (
      current !== null &&
      current.tag === HostPortal &&
      current.stateNode.containerInfo === child.containerInfo &&
      current.stateNode.implementation === child.implementation
    ) {
      work = useFiber(current, child.children);
      if (enableOptimisticKey) {
        // If the old key was optimistic we need to now save the real one.
        work.key = child.key;
      }
    } else {
      work = createFiberFromPortal(child, returnFiber.mode, lanes);
    }
  } else {
    pushDebugInfo(child._debugInfo);
    if (current !== null && current.tag === Fragment) {
      work = useFiber(current, child);
    } else {
      work = createFiberFromFragment(child, returnFiber.mode, lanes, null);
      if (__DEV__) {
        // We treat the parent as the owner for stack purposes.
        work._debugOwner = getPermanentFiber(returnFiber);
        work._debugTask = returnFiber._debugTask;
      }
    }
  }
  work.return = returnFiber;
  if (__DEV__) {
    work._debugInfo = currentDebugInfo;
  }
  return work;
}

/**
 * Warns if there is a duplicate or missing key
 */
function warnOnInvalidKey(
  returnFiber: Fiber,
  workInProgress: Fiber,
  child: mixed,
  knownKeys: Set<string> | null,
): Set<string> | null {
  if (__DEV__) {
    if (typeof child !== 'object' || child === null) {
      return knownKeys;
    }
    switch (child.$$typeof) {
      case REACT_ELEMENT_TYPE:
      case REACT_PORTAL_TYPE:
        warnForMissingKey(returnFiber, workInProgress, child);
        const key = child.key;
        if (typeof key !== 'string') {
          break;
        }
        if (knownKeys === null) {
          knownKeys = new Set();
          knownKeys.add(key);
          break;
        }
        if (!knownKeys.has(key)) {
          knownKeys.add(key);
          break;
        }
        runWithFiberInDEV(workInProgress, () => {
          console.error(
            'Encountered two children with the same key, `%s`. ' +
              'Keys should be unique so that components maintain their identity ' +
              'across updates. Non-unique keys may cause children to be ' +
              'duplicated and/or omitted — the behavior is unsupported and ' +
              'could change in a future version.',
            key,
          );
        });
        break;
      case REACT_LAZY_TYPE: {
        const resolvedChild = resolveLazy(child as any);
        warnOnInvalidKey(returnFiber, workInProgress, resolvedChild, knownKeys);
        break;
      }
      default:
        break;
    }
  }
  return knownKeys;
}

function reconcileChildrenArray(
  returnFiber: Fiber,
  currentFirstChild: Fiber | null,
  newChildren: Array<any>,
  lanes: Lanes,
): Fiber | null {
  let knownKeys: Set<string> | null = null;

  let resultingFirstChild: Fiber | null = null;
  let previousNewFiber: Fiber | null = null;

  // The first one that no new child was compared with.
  let oldFiber = currentFirstChild;
  // From the first one on that isn't in its place, all that are left.
  let existingChildren = null;
  let lastPlacedIndex = 0;
  for (let newIdx = 0; newIdx < newChildren.length; newIdx++) {
    const prevDebugInfo = currentDebugInfo;
    const child = resolveChild(returnFiber, newChildren[newIdx], false);
    if (child === null) {
      currentDebugInfo = prevDebugInfo;
      continue;
    }
    let current: Fiber | null = null;
    const isMounting = oldFiber === null;
    if (oldFiber !== null) {
      // Texts and arrays have no key.
      const isElement =
        typeof child === 'object' &&
        (child.$$typeof === REACT_ELEMENT_TYPE ||
          child.$$typeof === REACT_PORTAL_TYPE);
      const key = isElement ? child.key : null;
      if (existingChildren === null) {
        // An optimistic key could be the same as any key. But if another one has that,
        // it's that one.
        if (oldFiber.index === newIdx && oldFiber.key === key) {
          current = oldFiber;
          oldFiber = oldFiber.sibling;
        } else if (key !== null || oldFiber.index <= newIdx) {
          existingChildren = mapRemainingChildren(oldFiber);
        }
        // Otherwise, there was nothing in this place before, so it's a new one.
      }
      if (existingChildren !== null) {
        current =
          existingChildren.get(key === null ? newIdx : key) ||
          (enableOptimisticKey &&
            isElement &&
            // If the existing child was an optimistic key, we may still match on the index.
            existingChildren.get(-newIdx - 1)) ||
          null;
      }
    }
    const newFiber = updateChild(returnFiber, current, child, lanes);
    currentDebugInfo = prevDebugInfo;
    if (__DEV__) {
      // A new list could have many of them, and each one would warn.
      if (!isMounting && isFragmentType(child.type)) {
        validateFragmentProps(child, newFiber, returnFiber);
      }
      knownKeys = warnOnInvalidKey(
        returnFiber,
        newFiber,
        newChildren[newIdx],
        knownKeys,
      );
    }
    if (current !== null) {
      if (newFiber.alternate === null) {
        if (existingChildren === null) {
          deleteChild(returnFiber, current);
        }
      } else if (existingChildren !== null) {
        // What's left in the end is deleted.
        existingChildren.delete(
          enableOptimisticKey && isOptimisticKey(current.key)
            ? -newIdx - 1
            : current.key === null
              ? newIdx
              : current.key,
        );
      }
    }
    newFiber.index = newIdx;
    if (shouldTrackSideEffects) {
      lastPlacedIndex = placeChild(newFiber, lastPlacedIndex);
    } else {
      // A list on mount has no placements to compare. Hydration still needs
      // to know which children belong to a list to compute their IDs.
      newFiber.flags |= Forked;
    }
    if (previousNewFiber === null) {
      resultingFirstChild = newFiber;
    } else {
      previousNewFiber.sibling = newFiber;
    }
    previousNewFiber = newFiber;
  }

  if (existingChildren !== null) {
    existingChildren.forEach(child => deleteChild(returnFiber, child));
  } else {
    deleteRemainingChildren(returnFiber, oldFiber);
  }
  if (getIsHydrating()) {
    pushTreeFork(returnFiber, newChildren.length);
  }
  return resultingFirstChild;
}

/** @noinline */
function reconcileChildrenIteratable(
  returnFiber: Fiber,
  currentFirstChild: Fiber | null,
  newChildrenIterable: Iterable<mixed>,
  lanes: Lanes,
): Fiber | null {
  const iteratorFn = getIteratorFn(newChildrenIterable);

  if (typeof iteratorFn !== 'function') {
    throw new Error(
      'An object is not an iterable. This error is likely caused by a bug in ' +
        'React. Please file an issue.',
    );
  }

  const itemsOfIterator = childrenOfIterators.get(newChildrenIterable);
  if (itemsOfIterator !== undefined) {
    return reconcileChildrenArray(
      returnFiber,
      currentFirstChild,
      itemsOfIterator,
      lanes,
    );
  }

  const newChildren = iteratorFn.call(newChildrenIterable);

  if (__DEV__) {
    if (newChildren === newChildrenIterable) {
      // We don't support rendering Generators as props because it's a mutation.
      // See https://github.com/react/react/issues/12995
      // We do support generators if they were created by a GeneratorFunction component
      // as its direct child since we can recreate those by rerendering the component
      // as needed.
      const isGeneratorComponent =
        returnFiber.tag === FunctionComponent &&
        // $FlowFixMe[method-unbinding]
        Object.prototype.toString.call(getFiberType(returnFiber)) ===
          '[object GeneratorFunction]' &&
        // $FlowFixMe[method-unbinding]
        Object.prototype.toString.call(newChildren) === '[object Generator]';
      if (!isGeneratorComponent) {
        if (!didWarnAboutGenerators) {
          console.error(
            'Using Iterators as children is unsupported and will likely yield ' +
              'unexpected results because enumerating a generator mutates it. ' +
              'You may convert it to an array with `Array.from()` or the ' +
              '`[...spread]` operator before rendering. You can also use an ' +
              'Iterable that can iterate multiple times over the same items.',
          );
        }
        didWarnAboutGenerators = true;
      }
    } else if ((newChildrenIterable as any).entries === iteratorFn) {
      // Warn about using Maps as children
      if (!didWarnAboutMaps) {
        console.error(
          'Using Maps as children is not supported. ' +
            'Use an array of keyed ReactElements instead.',
        );
        didWarnAboutMaps = true;
      }
    }
  }

  const isReadOnce = newChildren === newChildrenIterable;
  const items = readChildrenOfIterator(returnFiber, newChildren, isReadOnce);
  if (isReadOnce) {
    childrenOfIterators.set(newChildrenIterable, items);
  }
  return reconcileChildrenArray(returnFiber, currentFirstChild, items, lanes);
}

function reconcileChildrenAsyncIteratable(
  returnFiber: Fiber,
  currentFirstChild: Fiber | null,
  newChildrenIterable: AsyncIterable<mixed>,
  lanes: Lanes,
): Fiber | null {
  const newChildren = newChildrenIterable[ASYNC_ITERATOR]();

  if (__DEV__) {
    if (newChildren === newChildrenIterable) {
      // We don't support rendering AsyncGenerators as props because it's a mutation.
      // We do support generators if they were created by a AsyncGeneratorFunction component
      // as its direct child since we can recreate those by rerendering the component
      // as needed.
      const isGeneratorComponent =
        returnFiber.tag === FunctionComponent &&
        // $FlowFixMe[method-unbinding]
        Object.prototype.toString.call(getFiberType(returnFiber)) ===
          '[object AsyncGeneratorFunction]' &&
        // $FlowFixMe[method-unbinding]
        Object.prototype.toString.call(newChildren) ===
          '[object AsyncGenerator]';
      if (!isGeneratorComponent) {
        if (!didWarnAboutGenerators) {
          console.error(
            'Using AsyncIterators as children is unsupported and will likely yield ' +
              'unexpected results because enumerating a generator mutates it. ' +
              'You can use an AsyncIterable that can iterate multiple times over ' +
              'the same items.',
          );
        }
        didWarnAboutGenerators = true;
      }
    }
  }

  if (newChildren == null) {
    throw new Error('An iterable object provided no iterator.');
  }

  // To save bytes, we reuse the logic by creating a synchronous Iterable and
  // reusing that code path.
  const iterator: Iterator<mixed> = {
    next(): IteratorResult<mixed, void> {
      return unwrapThenable(newChildren.next());
    },
  } as any;

  return reconcileChildrenArray(
    returnFiber,
    currentFirstChild,
    readChildrenOfIterator(
      returnFiber,
      iterator,
      (newChildren as any) === newChildrenIterable,
    ),
    lanes,
  );
}

// This API will tag the children with the side-effect of the reconciliation
// itself. They will be added to the side-effect list as we pass through the
// children and the parent.
function reconcileChildFibersImpl(
  returnFiber: Fiber,
  currentFirstChild: Fiber | null,
  newChild: any,
  lanes: Lanes,
): Fiber | null {
  const child = resolveChild(returnFiber, newChild, true);
  if (child === null) {
    return deleteRemainingChildren(returnFiber, currentFirstChild);
  }

  // Without a key, only the first child can be the same as an only one.
  let current = currentFirstChild;
  if (typeof child === 'object') {
    // A new single element needs neither a lookup nor a placement on mount.
    if (
      !__DEV__ &&
      current === null &&
      !shouldTrackSideEffects &&
      child.$$typeof === REACT_ELEMENT_TYPE
    ) {
      const fiber = createFiberFromElement(child, returnFiber.mode, lanes);
      coerceRef(fiber, child);
      fiber.return = returnFiber;
      return fiber;
    }
    // If the top level item is an array, we treat it as a set of children,
    // not as a fragment. Nested arrays on the other hand will be treated as
    // fragment nodes.
    if (
      child.$$typeof !== REACT_ELEMENT_TYPE &&
      child.$$typeof !== REACT_PORTAL_TYPE
    ) {
      return (
        isArray(child)
          ? reconcileChildrenArray
          : getIteratorFn(child)
            ? reconcileChildrenIteratable
            : reconcileChildrenAsyncIteratable
      )(returnFiber, current, child, lanes);
    }
    const {key} = child;
    while (
      current !== null &&
      current.key !== key &&
      !(enableOptimisticKey && canHaveKey(current, key))
    ) {
      deleteChild(returnFiber, current);
      current = current.sibling;
    }
  }
  const newFiber = updateChild(returnFiber, current, child, lanes);
  if (__DEV__ && isFragmentType(child.type)) {
    validateFragmentProps(child, newFiber, returnFiber);
  }
  if (shouldTrackSideEffects) {
    if (newFiber.alternate === null) {
      newFiber.flags |= Placement | PlacementDEV;
    } else if (current !== null) {
      current = current.sibling;
    }
    deleteRemainingChildren(returnFiber, current);
  }
  return newFiber;
}

function createChildFibers(
  returnFiber: Fiber,
  currentFirstChild: Fiber | null,
  newChild: any,
  lanes: Lanes,
  trackSideEffects: boolean,
): Fiber | null {
  shouldTrackSideEffects = trackSideEffects;
  const prevDebugInfo = currentDebugInfo;
  currentDebugInfo = null;
  try {
    // This indirection only exists so we can reset `thenableState` at the end.
    // It should get inlined by Closure.
    thenableIndexCounter = 0;
    const firstChildFiber = reconcileChildFibersImpl(
      returnFiber,
      currentFirstChild,
      newChild,
      lanes,
    );
    thenableState = null;
    // Don't bother to reset `thenableIndexCounter` to 0 because it always gets
    // set at the beginning.
    return mayReuseMountedChildren(returnFiber)
      ? reuseMountedChildren(returnFiber, firstChildFiber)
      : firstChildFiber;
  } catch (x) {
    if (x === SuspenseException || x === SuspenseActionException) {
      // Suspense exceptions need to read the current suspended state before
      // yielding and replay it using the same sequence so this trick doesn't
      // work here.
      throw x;
    }
    // Something errored during reconciliation but it's conceptually a child that
    // errored and not the current component itself so we create a virtual child
    // that throws in its begin phase. That way the current component can handle
    // the error or suspending if needed.
    const throwFiber = createFiberFromThrow(x, returnFiber.mode, lanes);
    throwFiber.return = returnFiber;
    if (__DEV__) {
      const debugInfo = (throwFiber._debugInfo = currentDebugInfo);
      // Conceptually the error's owner should ideally be captured when the
      // Error constructor is called but we don't override them to capture our
      // `owner`. So instead, we use the nearest parent as the owner/task of the
      // error. This is usually the same thing when it's thrown from the same
      // async component but not if you await a promise started from a different
      // component/task.
      // In newer Chrome, Error constructor does capture the Task which is what
      // is logged by reportError. In that case this debugTask isn't used.
      throwFiber._debugOwner = returnFiber._debugOwner;
      throwFiber._debugTask = returnFiber._debugTask;
      if (debugInfo != null) {
        for (let i = debugInfo.length - 1; i >= 0; i--) {
          if (typeof debugInfo[i].stack === 'string') {
            throwFiber._debugOwner = debugInfo[i] as any;
            throwFiber._debugTask = debugInfo[i].debugTask;
            break;
          }
        }
      }
    }
    return throwFiber;
  } finally {
    currentDebugInfo = prevDebugInfo;
  }
}

export function reconcileChildFibers(
  returnFiber: Fiber,
  currentFirstChild: Fiber | null,
  newChild: any,
  lanes: Lanes,
): Fiber | null {
  return createChildFibers(
    returnFiber,
    currentFirstChild,
    newChild,
    lanes,
    true,
  );
}

export function mountChildFibers(
  returnFiber: Fiber,
  newChild: any,
  lanes: Lanes,
): Fiber | null {
  return createChildFibers(returnFiber, null, newChild, lanes, false);
}

export function resetChildReconcilerOnUnwind(): void {
  // On unwind, clear any pending thenables that were used.
  thenableState = null;
  thenableIndexCounter = 0;
}

// Whether Fast Refresh is about to replace a child with a new one.
function needsToRemountChild(parent: Fiber): boolean {
  if (__DEV__) {
    let child = parent.child;
    while (child !== null) {
      if (child._debugNeedsRemount) {
        return true;
      }
      child = child.sibling;
    }
  }
  return false;
}

function isText(children: mixed): boolean {
  return (
    typeof children === 'string' ||
    typeof children === 'number' ||
    typeof children === 'bigint'
  );
}

function rendersNothing(children: mixed): boolean {
  return (
    children === null || children === undefined || typeof children === 'boolean'
  );
}

// Whether a child still is the fragment or nested array that has this fiber.
function isSameFragment(fiber: Fiber, nextChild: any): boolean {
  if (isArray(nextChild)) {
    return fiber.key === null;
  }
  const element: any = nextChild;
  return (
    element.$$typeof === REACT_ELEMENT_TYPE &&
    isFragmentType(element.type) &&
    element.key === fiber.key &&
    element.props.ref === undefined
  );
}

// If all that something returns is a fragment without a key, its children are the
// children of the parent. They don't have a fiber in between.
function unwrapTopLevelFragment(children: any): any {
  return typeof children === 'object' &&
    children !== null &&
    isFragmentType(children.type) &&
    children.key === null &&
    children.props.ref === undefined
    ? children.props.children
    : children;
}

function isSamePortal(fiber: Fiber, nextChild: any): boolean {
  return (
    fiber.tag === HostPortal &&
    typeof nextChild === 'object' &&
    nextChild !== null &&
    nextChild.$$typeof === REACT_PORTAL_TYPE &&
    nextChild.key === fiber.key &&
    nextChild.containerInfo === fiber.stateNode.containerInfo &&
    nextChild.implementation === fiber.stateNode.implementation
  );
}

// Only for a warning.
function hasDuplicateKeys(children: any): boolean {
  if (!isArray(children)) {
    return false;
  }
  const keys: Set<string> = new Set();
  for (let i = 0; i < children.length; i++) {
    const child = children[i];
    if (
      typeof child === 'object' &&
      child !== null &&
      typeof child.key === 'string'
    ) {
      if (keys.has(child.key)) {
        return true;
      }
      keys.add(child.key);
    }
  }
  return false;
}

const OtherNode: {} = {};

// Text, fragments and portals have no ordinary props object. Keep their
// matching rules out of the common element case.
/** @noinline */
function getSpecialChildProps(child: Fiber, nextChild: any): any {
  if (typeof nextChild !== 'object') {
    // eslint-disable-next-line react-internal/safe-string-coercion
    const nextText = isText(nextChild) ? '' + nextChild : '';
    return child.tag === HostText && nextText !== '' ? nextText : OtherNode;
  }
  switch (child.tag) {
    case HostPortal:
      return isSamePortal(child, nextChild) ? nextChild.children : OtherNode;
    case Fragment:
      return hasSameFiberRef(child, null) && isSameFragment(child, nextChild)
        ? isArray(nextChild)
          ? nextChild
          : nextChild.props.children
        : OtherNode;
    default:
      return OtherNode;
  }
}

// Forgets what an abandoned render had for a node, and for everything in it. Otherwise that
// would stay in memory if nothing visits it anymore.
function releaseWork(permanent: Fiber): void {
  const work = permanent.alternate;
  permanent.alternate = null;
  if (work === null || getFiberRenderId(work) === currentRenderSlotBits) {
    return;
  }
  const workRenderId = getFiberRenderId(work);
  let child = permanent.child;
  while (child !== null) {
    if (
      child.alternate !== null &&
      getFiberRenderId(child.alternate) === workRenderId
    ) {
      releaseWork(child);
    }
    child = child.sibling;
  }
}

// An earlier attempt of the same render may have worked on a child that has no
// work anymore.
function disconnectUnusedWork(child: Fiber, workInProgress: Fiber): void {
  const work = child.alternate;
  if (
    work !== null &&
    (getFiberRenderId(work) === getFiberRenderId(workInProgress) ||
      // Or a render that was abandoned. It would stay in memory.
      !isPausedRenderId(getFiberRenderId(work)))
  ) {
    releaseWork(child);
  }
}

// Works on the children that have work, and leaves out the others.
function cloneChildrenWithWork(
  current: Fiber,
  workInProgress: Fiber,
  renderLanes: Lanes,
  // Children that also have to be worked on.
  outdatedChildren: OutdatedChildren | null,
  canUseTrackedChildren: boolean,
): void {
  const isShared = workInProgress.child === current.child;
  const mayHaveContextChange = hasChangedProvider();
  const rows =
    isShared && outdatedChildren === null && canUseTrackedChildren
      ? getChildrenWithWork(current)
      : null;
  let index = 0;
  // If this was paused, it may already have some of them, in the same order.
  let nextKept = isShared ? null : workInProgress.child;
  let child = rows === null ? current.child : rows[0];
  let previous: Fiber | null = null;
  while (child !== null) {
    let work: Fiber | null = null;
    const outdated =
      outdatedChildren !== null ? outdatedChildren.get(child) : undefined;
    if (nextKept !== null && nextKept.alternate === child) {
      work = nextKept;
      nextKept = nextKept.sibling;
    } else if (outdated !== undefined) {
      work = reuseOrCreateWork(child, outdated.props);
      setFiberRef(work, outdated.ref);
      work.return = workInProgress;
    } else if (
      (mayHaveContextChange && mayReadContext(child)) ||
      includesSomeLane(child.lanes | child.childLanes, renderLanes)
    ) {
      work = reuseOrCreateWork(
        child,
        __DEV__ ? getPendingPropsInDEV(child) : child.memoizedProps,
      );
      work.return = workInProgress;
    } else {
      disconnectUnusedWork(child, workInProgress);
    }
    if (work !== null) {
      if (previous === null) {
        workInProgress.child = work;
      } else {
        previous.sibling = work;
      }
      previous = work;
    }
    child = rows === null ? child.sibling : rows[++index] || null;
  }
  if (previous !== null) {
    previous.sibling = null;
    workInProgress.mode |= PartialChildrenMode;
  }
}

// If a paused tree only has the children that had work, adds those that got some
// since.
export function addChildrenWithWork(
  workInProgress: Fiber,
  renderLanes: Lanes,
  outdatedChildren: OutdatedChildren | null,
): void {
  const current = workInProgress.alternate;
  if (
    current !== null &&
    (workInProgress.child === current.child ||
      hasPartialChildren(workInProgress))
  ) {
    cloneChildrenWithWork(
      current,
      workInProgress,
      renderLanes,
      outdatedChildren,
      // A resumed render may not have propagated a changed context yet.
      !hasChangedProvider(),
    );
  }
}

// Called if a node has nothing to do, but something inside of it may. Returns false if that
// needs all of its children.
export function continueWithUpdatedChildren(
  current: Fiber,
  workInProgress: Fiber,
  renderLanes: Lanes,
): boolean {
  // With one child to update, cloning the whole list is already minimal.
  const child = current.child;
  if (
    child !== null &&
    child.sibling === null &&
    child === workInProgress.child &&
    includesSomeLane(child.lanes | child.childLanes, renderLanes)
  ) {
    return false;
  }
  if (
    canRenderPartialChildren(current, renderLanes) &&
    !needsToRemountChild(workInProgress) &&
    // With a changed provider, start from the permanent list so we can
    // include every possible reader, even across a paused render.
    (!hasChangedProvider() || workInProgress.child === current.child)
  ) {
    // The bailout has already included any context updates in a tracked list.
    cloneChildrenWithWork(current, workInProgress, renderLanes, null, true);
    return workInProgress.child !== current.child;
  }
  return false;
}

export function cloneChildFibers(workInProgress: Fiber): void {
  if (workInProgress.child === null) {
    return;
  }

  let currentChild: Fiber = workInProgress.child as any;
  let newChild = reuseOrCreateWork(
    currentChild,
    __DEV__ ? getPendingPropsInDEV(currentChild) : currentChild.memoizedProps,
  );
  workInProgress.child = newChild;

  newChild.return = workInProgress;
  while (currentChild.sibling !== null) {
    currentChild = currentChild.sibling;
    newChild = newChild.sibling = reuseOrCreateWork(
      currentChild,
      __DEV__ ? getPendingPropsInDEV(currentChild) : currentChild.memoizedProps,
    );
    newChild.return = workInProgress;
  }
  newChild.sibling = null;
}

function validateSuspenseListNestedChild(childSlot: mixed, index: number) {
  if (__DEV__) {
    const isAnArray = isArray(childSlot);
    const isIterable =
      !isAnArray && typeof getIteratorFn(childSlot) === 'function';
    const isAsyncIterable =
      enableAsyncIterableChildren &&
      typeof childSlot === 'object' &&
      childSlot !== null &&
      typeof (childSlot as any)[ASYNC_ITERATOR] === 'function';
    if (isAnArray || isIterable || isAsyncIterable) {
      const type = isAnArray
        ? 'array'
        : isAsyncIterable
          ? 'async iterable'
          : 'iterable';
      console.error(
        'A nested %s was passed to row #%s in <SuspenseList />. Wrap it in ' +
          'an additional SuspenseList to configure its revealOrder: ' +
          '<SuspenseList revealOrder=...> ... ' +
          '<SuspenseList revealOrder=...>{%s}</SuspenseList> ... ' +
          '</SuspenseList>',
        type,
        index,
        type,
      );
      return false;
    }
  }
  return true;
}

export function validateSuspenseListChildren(
  children: mixed,
  revealOrder: SuspenseListRevealOrder,
) {
  if (__DEV__) {
    if (
      (revealOrder == null ||
        revealOrder === 'forwards' ||
        revealOrder === 'backwards' ||
        revealOrder === 'unstable_legacy-backwards') &&
      children !== undefined &&
      children !== null &&
      children !== false
    ) {
      if (isArray(children)) {
        for (let i = 0; i < children.length; i++) {
          if (!validateSuspenseListNestedChild(children[i], i)) {
            return;
          }
        }
      } else {
        const iteratorFn = getIteratorFn(children);
        if (typeof iteratorFn === 'function') {
          const childrenIterator = iteratorFn.call(children);
          if (childrenIterator) {
            let step = childrenIterator.next();
            let i = 0;
            for (; !step.done; step = childrenIterator.next()) {
              if (!validateSuspenseListNestedChild(step.value, i)) {
                return;
              }
              i++;
            }
          }
        } else if (
          enableAsyncIterableChildren &&
          typeof (children as any)[ASYNC_ITERATOR] === 'function'
        ) {
          // TODO: Technically we should warn for nested arrays inside the
          // async iterable but it would require unwrapping the array.
          // However, this mistake is not as easy to make so it's ok not to warn.
        } else if (
          enableAsyncIterableChildren &&
          children.$$typeof === REACT_ELEMENT_TYPE &&
          typeof children.type === 'function' &&
          // $FlowFixMe[method-unbinding]
          (Object.prototype.toString.call(children.type) ===
            '[object GeneratorFunction]' ||
            // $FlowFixMe[incompatible-use]
            // $FlowFixMe[method-unbinding]
            Object.prototype.toString.call(children.type) ===
              '[object AsyncGeneratorFunction]')
        ) {
          console.error(
            'A generator Component was passed to a <SuspenseList revealOrder="%s" />. ' +
              'This is not supported as a way to generate lists. Instead, pass an ' +
              'iterable as the children.',
            revealOrder,
          );
        } else {
          console.error(
            'A single row was passed to a <SuspenseList revealOrder="%s" />. ' +
              'This is not useful since it needs multiple rows. ' +
              'Did you mean to pass multiple children or an array?',
            revealOrder,
          );
        }
      }
    }
  }
}

// The same as shallowEqual, but faster if the children are different, which is
// usually the case.
function hasSameProps(prevProps: any, nextProps: any): boolean {
  return (
    is(prevProps.children, nextProps.children) &&
    // If they're undefined, they may also be missing in one of them.
    hasOwn(prevProps, 'children') === hasOwn(nextProps, 'children') &&
    // For a component, it's a prop like the others.
    is(prevProps.ref, nextProps.ref) &&
    hasOwn(prevProps, 'ref') === hasOwn(nextProps, 'ref') &&
    hasSameAttributes(prevProps, nextProps)
  );
}

const Unchanged = 0;
const NeedsWork = 1;
// It's a memo component, and its props were already compared.
const HasDifferentProps = 2;

// Only memo components can skip work with a different props object.
/** @noinline */
function compareMemoProps(child: Fiber, nextProps: any): 0 | 1 | 2 {
  if (child.tag === SimpleMemoComponent) {
    return hasSameProps(child.memoizedProps, nextProps)
      ? Unchanged
      : HasDifferentProps;
  }
  if (child.child === null) {
    return NeedsWork;
  }
  // Those have default props.
  const prevProps = child.child.memoizedProps;
  const compare = getFiberType(child).compare;
  try {
    return (
      compare !== null
        ? compareMemo(child, compare, nextProps)
        : hasSameProps(prevProps, nextProps)
    )
      ? Unchanged
      : HasDifferentProps;
  } catch {
    // It throws again when it renders, so that it's the one that failed.
    return NeedsWork;
  }
}

// If a child was added or removed, comparing the others first would be for nothing. Finding
// that out is a lot faster.
function hasChildrenInSamePlaces(
  firstChild: Fiber | null,
  nextChildren: Array<any>,
): boolean {
  let child = firstChild;
  for (let i = 0; i < nextChildren.length; i++) {
    if (rendersNothing(nextChildren[i])) {
      continue;
    }
    if (child === null || child.index !== i) {
      return false;
    }
    child = child.sibling;
  }
  return child === null;
}

// A host leaf whose primitive/empty children and attributes are unchanged does
// not need a temporary work fiber, render pass, commit or settle.
function isUnchangedHostLeaf(
  child: Fiber,
  nextChild: any,
  nextProps: any,
): boolean {
  if (
    ((child.mode & HasInlineRefMode) === NoMode &&
      child.memoizedState !== null) ||
    child.stateNode === null ||
    (child.mode & SuspenseyImagesMode) !== NoMode ||
    (enableProfilerTimer && (child.mode & ProfileMode) !== NoMode) ||
    (child.flags & MaySuspendCommit) !== NoFlags ||
    getIsHydrating() ||
    !canSkipUpdate(child.elementType)
  ) {
    return false;
  }
  if (
    __DEV__ &&
    (child._debugOwner !== nextChild._owner ||
      child._debugInfo !== nextChild._debugInfo)
  ) {
    return false;
  }
  const prevProps = child.memoizedProps;
  const nextChildren = nextProps.children;
  if (
    nextChildren !== prevProps.children ||
    (nextChildren != null &&
      typeof nextChildren !== 'string' &&
      typeof nextChildren !== 'number' &&
      typeof nextChildren !== 'bigint' &&
      typeof nextChildren !== 'boolean') ||
    hasOwn(prevProps, 'children') !== hasOwn(nextProps, 'children')
  ) {
    return false;
  }
  return hasSameAttributes(prevProps, nextProps);
}

// Compares one matched child against its incoming props and either skips it
// or creates/reuses its temporary work fiber.
function reconcileMatchedChildInPlace(
  child: Fiber,
  nextChild: any,
  nextProps: any,
  nextRef: any,
  workInProgress: Fiber,
  lanes: Lanes,
  mayHaveContextChange: boolean,
): Fiber | null {
  const tag = child.tag;
  const sameProps = child.memoizedProps === nextProps;
  let comparison: 0 | 1 | 2 = NeedsWork;
  if (tag === HostText) {
    comparison = sameProps ? Unchanged : NeedsWork;
  } else if (
    (sameProps ||
      tag === SimpleMemoComponent ||
      tag === MemoComponent ||
      (tag === HostComponent && child.child === null)) &&
    hasSameFiberRef(child, nextRef) &&
    !includesSomeLane(child.lanes | child.childLanes, lanes) &&
    !(mayHaveContextChange && mayReadContext(child))
  ) {
    comparison = sameProps
      ? Unchanged
      : tag === HostComponent
        ? isUnchangedHostLeaf(child, nextChild, nextProps)
          ? Unchanged
          : NeedsWork
        : compareMemoProps(child, nextProps);
  }
  if (comparison === Unchanged) {
    disconnectUnusedWork(child, workInProgress);
    return null;
  }
  let work = resumedRender !== null ? reuseChild(child, nextProps) : null;
  if (work === null) {
    work = createWorkInProgressWithLinks(
      child,
      nextProps,
      workInProgress,
      null,
      nextRef,
    );
  } else {
    work.return = workInProgress;
    work.sibling = null;
    setFiberRef(work, nextRef);
  }
  if (comparison === HasDifferentProps) {
    // So that it isn't compared again.
    work.flags |= PerformedWork;
  }
  if (__DEV__) {
    work._debugInfo = nextChild._debugInfo;
    if (nextChild.$$typeof === REACT_ELEMENT_TYPE) {
      work._debugOwner = nextChild._owner;
    }
  }
  return work;
}

// If the children are the same nodes in the same order, only the ones that
// changed have to be worked on, and the list can stay as it is. Returns false if
// they aren't. Keep this update-only path out of the code compiled on mount.
/** @noinline */
export function reconcileChildrenInPlace(
  current: Fiber,
  workInProgress: Fiber,
  children: any,
  lanes: Lanes,
): boolean {
  const firstChild = current.child;
  // Most components return a single non-fragment element.
  if (
    typeof children === 'object' &&
    children !== null &&
    children.$$typeof === REACT_ELEMENT_TYPE &&
    !isFragmentType(children.type)
  ) {
    if (
      firstChild === null ||
      firstChild.sibling !== null ||
      firstChild.index !== 0 ||
      (__DEV__ && firstChild._debugNeedsRemount) ||
      children.type === null ||
      firstChild.key !== children.key ||
      firstChild.elementType !== children.type
    ) {
      return false;
    }
    const nextProps = children.props;
    const work = reconcileMatchedChildInPlace(
      firstChild,
      children,
      nextProps,
      nextProps.ref !== undefined ? nextProps.ref : null,
      workInProgress,
      lanes,
      hasChangedProvider(),
    );
    if (work !== null) {
      workInProgress.child = work;
      workInProgress.mode |= PartialChildrenMode;
    }
    return true;
  }

  const nextChildren = unwrapTopLevelFragment(children);
  if (typeof nextChildren !== 'object' || nextChildren === null) {
    return false;
  }
  const isList = isArray(nextChildren);
  const count = isList ? nextChildren.length : 1;
  if (__DEV__ && hasDuplicateKeys(nextChildren)) {
    // The normal way warns about it, each time.
    return false;
  }
  if (isList && !hasChildrenInSamePlaces(firstChild, nextChildren as any)) {
    return false;
  }
  // Something in the children may read a context that changed.
  const mayHaveContextChange = hasChangedProvider();
  let previous: Fiber | null = null;
  let child = firstChild;
  let i = 0;
  for (; i < count; i++) {
    const nextChild = (isList ? nextChildren[i] : nextChildren) as any;
    if (rendersNothing(nextChild)) {
      continue;
    }
    if (child === null || child.index !== i) {
      break;
    }
    if (__DEV__ && child._debugNeedsRemount) {
      break;
    }
    const tag = child.tag;
    let nextProps;
    let nextRef = null;
    if (
      typeof nextChild === 'object' &&
      tag !== HostText &&
      tag !== HostPortal &&
      tag !== Fragment
    ) {
      if (
        nextChild.$$typeof !== REACT_ELEMENT_TYPE ||
        child.key !== nextChild.key ||
        child.elementType !== nextChild.type
      ) {
        break;
      }
      nextProps = nextChild.props;
      if (nextProps.ref !== undefined) {
        nextRef = nextProps.ref;
      }
    } else {
      nextProps = getSpecialChildProps(child, nextChild);
      if (nextProps === OtherNode) {
        break;
      }
    }
    const work = reconcileMatchedChildInPlace(
      child,
      nextChild,
      nextProps,
      nextRef,
      workInProgress,
      lanes,
      mayHaveContextChange,
    );
    if (work !== null) {
      if (previous === null) {
        workInProgress.child = work;
      } else {
        previous.sibling = work;
      }
      previous = work;
    }
    child = child.sibling;
  }
  if (i < count || child !== null) {
    // Something was added, removed or moved.
    workInProgress.child = firstChild;
    return false;
  }
  // If nothing changed, it shares its children with the current fiber.
  if (previous !== null) {
    workInProgress.mode |= PartialChildrenMode;
  }
  return true;
}

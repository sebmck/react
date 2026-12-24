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
  ReactFragment,
  ReactPortal,
  ViewTransitionProps,
  ActivityProps,
  ReactKey,
} from 'shared/ReactTypes';
import type {Fiber, FiberRef} from './ReactInternalTypes';
import type {WorkTag} from './ReactWorkTags';
import type {TypeOfMode} from './ReactTypeOfMode';
import type {Lanes} from './ReactFiberLane';
import type {
  ActivityInstance,
  HostContext,
  SuspenseInstance,
} from './ReactFiberConfig';
import type {OffscreenProps} from './ReactFiberOffscreenComponent';
import {
  supportsResources,
  supportsSingletons,
  isHostHoistableType,
  isHostSingletonType,
} from './ReactFiberConfig';
import {enableProfilerTimer} from 'shared/ReactFeatureFlags';
import {
  LayoutStatic,
  NoFlags,
  PassiveStatic,
  Placement,
  StaticMask,
} from './ReactFiberFlags';
import {
  ClassComponent,
  HostRoot,
  HostComponent,
  HostText,
  HostPortal,
  HostHoistable,
  HostSingleton,
  ForwardRef,
  Fragment,
  Mode,
  ContextProvider,
  ContextConsumer,
  Profiler,
  SuspenseComponent,
  SuspenseListComponent,
  DehydratedFragment,
  FunctionComponent,
  MemoComponent,
  SimpleMemoComponent,
  LazyComponent,
  OffscreenComponent,
  Throw,
  ViewTransitionComponent,
  ActivityComponent,
} from './ReactWorkTags';
import {getComponentNameFromOwner} from 'react-reconciler/src/getComponentNameFromFiber';
import {isDevToolsPresent} from './ReactFiberDevToolsHook';
import {
  currentRenderSlotBits,
  markFiberOwner,
  markRenderSlotDirty,
} from './ReactFiberPausedRender';
import {
  canStoreRefInline,
  copyExternalSideStorage,
  getFiberDependencies,
  getFiberRef,
  getFiberType,
  getFiberUpdateQueue,
  setFiberDeletions,
  setFiberDependencies,
  setFiberRef,
  setFiberType,
  setFiberUpdateQueue,
  usesStateNodeForDependencies,
} from './ReactFiberPermanentFiber';
import {clearClassRenderedProps} from './ReactFiberClassComponent';
import {resolveTypeForHotReloading} from './ReactFiberHotReloading';
import {getLanesForFiber, NoLanes} from './ReactFiberLane';
import {
  NoMode,
  ConcurrentMode,
  ProfileMode,
  StrictLegacyMode,
  StrictEffectsMode,
  SuspenseyImagesMode,
  InsideViewTransitionMode,
  InheritedModeMask,
  HasDeletionsMode,
  HasDependenciesMode,
  HasExternalRefMode,
  HasInlineRefMode,
  HasResolvedTypeMode,
  HasUpdateQueueMode,
  IncompleteMode,
  NotStartedMode,
  PartialChildrenMode,
  RenderIdMask,
} from './ReactTypeOfMode';
import {
  REACT_FORWARD_REF_TYPE,
  REACT_FRAGMENT_TYPE,
  REACT_STRICT_MODE_TYPE,
  REACT_PROFILER_TYPE,
  REACT_CONTEXT_TYPE,
  REACT_CONSUMER_TYPE,
  REACT_SUSPENSE_TYPE,
  REACT_SUSPENSE_LIST_TYPE,
  REACT_MEMO_TYPE,
  REACT_LAZY_TYPE,
  REACT_ELEMENT_TYPE,
  REACT_VIEW_TRANSITION_TYPE,
  REACT_ACTIVITY_TYPE,
} from 'shared/ReactSymbols';
import {contextStackCursor, getHostContext} from './ReactFiberHostContext';
import type {ReactComponentInfo} from '../../shared/ReactTypes';
import isArray from 'shared/isArray';
import getComponentNameFromType from 'shared/getComponentNameFromType';

export type {Fiber};

let hasBadMapPolyfill;

if (__DEV__) {
  hasBadMapPolyfill = false;
  try {
    const nonExtensibleObject = Object.preventExtensions({});
    // eslint-disable-next-line no-new
    new Map([[nonExtensibleObject, null]]);
    // eslint-disable-next-line no-new
    new Set([nonExtensibleObject]);
  } catch (e) {
    // TODO: Consider warning about bad polyfills
    hasBadMapPolyfill = true;
  }
}

// This creates a plain object with all fields at once, instead of a constructor that
// adds them one by one. A fiber has more fields than SpiderMonkey keeps inside of an
// object, so there each new fiber had to grow twice. Pass the initial lanes
// and types here so we only write those fields once for a new element.
function createFiber(
  tag: WorkTag,
  pendingProps: mixed,
  key: ReactKey,
  mode: TypeOfMode,
  lanes: Lanes,
  elementType: any,
  type: any,
): Fiber {
  markRenderSlotDirty();
  // Exactly 16 fields so every fiber fits in SpiderMonkey's inline fixed slots
  // without a second dynamic-slots allocation.
  const fiber: Fiber = {
    tag,
    elementType,
    stateNode: null,

    return: null,
    child: null,
    sibling: null,
    alternate: null,

    memoizedProps: pendingProps,
    mode: (mode & InheritedModeMask) | currentRenderSlotBits,
    flags: NoFlags,
    subtreeFlags: NoFlags,
    lanes: getLanesForFiber(lanes),
    childLanes: NoLanes,

    key,
    index: 0,
    memoizedState: null,
  };
  if (type !== elementType) {
    setFiberType(fiber, type);
  }
  return addDevelopmentFields(fiber);
}

function addDevelopmentFields(fiber: Fiber): Fiber {
  if (enableProfilerTimer) {
    // Note: The following is done to avoid a v8 performance cliff.
    //
    // Initializing the fields below to smis and later updating them with
    // double values will cause Fibers to end up having separate shapes.
    // This behavior/bug has something to do with Object.preventExtension().
    // Fortunately this only impacts DEV builds.
    // Unfortunately it makes React unusably slow for some applications.
    // To work around this, initialize the fields below with doubles.
    //
    // Learn more about this here:
    // https://github.com/react/react/issues/14365
    // https://bugs.chromium.org/p/v8/issues/detail?id=8538

    fiber.actualDuration = -0;
    fiber.actualStartTime = -1.1;
    fiber.selfBaseDuration = -0;
    fiber.treeBaseDuration = -0;
  }

  if (__DEV__) {
    // This isn't directly used but is handy for debugging internals:
    fiber._debugInfo = null;
    fiber._debugOwner = null;
    fiber._debugStack = null;
    fiber._debugTask = null;
    fiber._debugNeedsRemount = false;
    fiber._debugHookTypes = null;
    fiber._debugNode = null;
    if (!hasBadMapPolyfill && typeof Object.preventExtensions === 'function') {
      Object.preventExtensions(fiber);
    }
  }
  return fiber;
}

function shouldConstruct(Component: Function) {
  const prototype = Component.prototype;
  return !!(prototype && prototype.isReactComponent);
}

export function isSimpleFunctionComponent(type: any): boolean {
  return (
    typeof type === 'function' &&
    !shouldConstruct(type) &&
    type.defaultProps === undefined
  );
}

export function isFunctionClassComponent(
  type: (...args: Array<any>) => mixed,
): boolean {
  return shouldConstruct(type);
}

// What a fiber starts with each time that it begins.
function copyCurrent(workInProgress: Fiber, current: Fiber): void {
  // If this began before a pause, something may have committed since then in which the
  // component read a context for the first time.
  workInProgress.flags |= current.flags & StaticMask;
  if (((workInProgress.mode | current.mode) & HasResolvedTypeMode) !== NoMode) {
    setFiberType(workInProgress, getFiberType(current));
  }
  workInProgress.stateNode = current.stateNode;
  workInProgress.childLanes = current.childLanes;
  workInProgress.lanes = current.lanes;
  workInProgress.child = current.child;
  if ((workInProgress.mode & HasInlineRefMode) === NoMode) {
    workInProgress.memoizedState =
      (current.mode & HasInlineRefMode) !== NoMode
        ? null
        : current.memoizedState;
  }
  if (
    ((workInProgress.mode | current.mode) &
      (HasUpdateQueueMode | HasDependenciesMode)) !==
    NoMode
  ) {
    if (usesStateNodeForDependencies(workInProgress.tag)) {
      workInProgress.mode =
        (workInProgress.mode & ~(HasUpdateQueueMode | HasDependenciesMode)) |
        (current.mode & (HasUpdateQueueMode | HasDependenciesMode));
    } else {
      setFiberUpdateQueue(workInProgress, getFiberUpdateQueue(current));
      setFiberDependencies(workInProgress, getFiberDependencies(current));
    }
  }
  if (workInProgress.tag === ClassComponent) {
    clearClassRenderedProps(workInProgress);
  }
  if (enableProfilerTimer) {
    // The actual times aren't reset. They add up over several passes.
    workInProgress.selfBaseDuration = current.selfBaseDuration;
    workInProgress.treeBaseDuration = current.treeBaseDuration;
  }
}

// Creates a temporary fiber for a render to work on. Its result moves into the permanent
// one when it commits.
export function createWorkInProgress(current: Fiber, pendingProps: any): Fiber {
  return createWorkInProgressWithLinks(
    current,
    pendingProps,
    current.return,
    current.sibling,
    getFiberRef(current),
  );
}

// A parent reconciling its children in place already knows these links.
// Set them once instead of copying them over and immediately replacing them.
export function createWorkInProgressWithLinks(
  current: Fiber,
  pendingProps: any,
  returnFiber: Fiber | null,
  sibling: Fiber | null,
  ref: FiberRef,
): Fiber {
  const currentMode = current.mode;
  let nextMode =
    (currentMode &
      ~(
        IncompleteMode |
        NotStartedMode |
        HasDeletionsMode |
        HasInlineRefMode |
        HasExternalRefMode |
        RenderIdMask
      )) |
    currentRenderSlotBits;
  let nextMemoizedState =
    (currentMode & HasInlineRefMode) !== NoMode ? null : current.memoizedState;
  let hasExternalRef = false;
  if (ref !== null) {
    if (canStoreRefInline(current)) {
      nextMode |= HasInlineRefMode;
      nextMemoizedState = ref;
    } else {
      nextMode |= HasExternalRefMode;
      hasExternalRef = true;
    }
  }
  // The same 16 fields in the same order as in createFiber.
  const workInProgress: Fiber = {
    tag: current.tag,
    elementType: current.elementType,
    stateNode: current.stateNode,

    return: returnFiber,
    child: current.child,
    sibling,
    alternate: current,

    memoizedProps: pendingProps,
    mode: nextMode,
    flags: current.flags & StaticMask,
    subtreeFlags: NoFlags,
    lanes: current.lanes,
    childLanes: current.childLanes,

    key: current.key,
    index: current.index,
    memoizedState: nextMemoizedState,
  };
  if (hasExternalRef) {
    setFiberRef(workInProgress, ref);
  }
  if (
    (currentMode & HasResolvedTypeMode) !== NoMode ||
    ((currentMode & (HasUpdateQueueMode | HasDependenciesMode)) !== NoMode &&
      !usesStateNodeForDependencies(current.tag))
  ) {
    copyExternalSideStorage(current, workInProgress);
  }
  addDevelopmentFields(workInProgress);
  markFiberOwner(current);
  if (enableProfilerTimer) {
    // The actual times aren't reset. They add up over several passes.
    workInProgress.selfBaseDuration = current.selfBaseDuration;
    workInProgress.treeBaseDuration = current.treeBaseDuration;
  }

  if (__DEV__) {
    workInProgress._debugOwner = current._debugOwner;
    workInProgress._debugStack = current._debugStack;
    workInProgress._debugTask = current._debugTask;
    workInProgress._debugHookTypes = current._debugHookTypes;
    workInProgress._debugInfo = current._debugInfo;
    workInProgress._debugNeedsRemount = current._debugNeedsRemount;
    switch (workInProgress.tag) {
      case FunctionComponent:
      case SimpleMemoComponent:
      case MemoComponent:
      case ClassComponent:
      case ForwardRef: {
        const currentType = getFiberType(current);
        const resolvedType = resolveTypeForHotReloading(currentType);
        if (resolvedType !== currentType) {
          setFiberType(workInProgress, resolvedType);
        }
        break;
      }
      default:
        break;
    }
  }

  current.alternate = workInProgress;
  return workInProgress;
}

// Used to reuse a Fiber for a second pass.
export function resetWorkInProgress(
  workInProgress: Fiber,
  renderLanes: Lanes,
): Fiber {
  // This resets the Fiber to what createFiber or createWorkInProgress would
  // have set the values to before during the first pass. Ideally this wouldn't
  // be necessary but unfortunately many code paths reads from the workInProgress
  // when they should be reading from current and writing to workInProgress.

  // We assume pendingProps, index, key, ref, return are still untouched to
  // avoid doing another reconciliation.

  // Reset the effect flags but keep any Placement tags, since that's something
  // that child fiber is setting, not the reconciliation.
  workInProgress.flags &= StaticMask | Placement;
  workInProgress.mode &= ~PartialChildrenMode;

  // The effects are no longer valid.
  workInProgress.subtreeFlags = NoFlags;
  setFiberDeletions(workInProgress, null);

  const current = workInProgress.alternate;
  if (current === null) {
    // Reset to createFiber's initial values (keeping incoming memoizedProps).
    workInProgress.childLanes = NoLanes;
    workInProgress.lanes = getLanesForFiber(renderLanes);

    workInProgress.child = null;
    if ((workInProgress.mode & HasInlineRefMode) === NoMode) {
      workInProgress.memoizedState = null;
    }
    setFiberUpdateQueue(workInProgress, null);
    setFiberDependencies(workInProgress, null);
    if (workInProgress.tag === ClassComponent) {
      clearClassRenderedProps(workInProgress);
    }

    // These get their instance when the fiber is created. For all others, it's
    // created while they render.
    const {tag} = workInProgress;
    if (tag !== HostPortal && tag !== Profiler) {
      workInProgress.stateNode = null;
    }

    if (enableProfilerTimer) {
      // Note: We don't reset the actualTime counts. It's useful to accumulate
      // actual time across multiple render passes.
      workInProgress.selfBaseDuration = 0;
      workInProgress.treeBaseDuration = 0;
    }
  } else {
    // Reset to the cloned values that createWorkInProgress would've.
    copyCurrent(workInProgress, current);
  }

  return workInProgress;
}

export function createHostRootFiber(isStrictMode: boolean): Fiber {
  let mode: number = ConcurrentMode;
  if (isStrictMode === true) {
    mode |= StrictLegacyMode | StrictEffectsMode;
  }

  if (__DEV__ || (enableProfilerTimer && isDevToolsPresent)) {
    // dev: Enable profiling instrumentation by default.
    // profile: enabled if DevTools is present or subtree is wrapped in <Profiler>.
    // production: disabled.
    mode |= ProfileMode;
  }

  return createFiber(HostRoot, null, null, mode, NoLanes, null, null);
}

// TODO: Get rid of this helper. Only createFiberFromElement should exist.
export function createFiberFromTypeAndProps(
  type: any, // React$ElementType
  key: ReactKey,
  pendingProps: any,
  owner: null | ReactComponentInfo | Fiber,
  mode: TypeOfMode,
  lanes: Lanes,
): Fiber {
  let fiberTag: WorkTag = FunctionComponent;
  // The resolved type is set if we know what the final type will be. I.e. it's not lazy.
  let resolvedType = type;
  if (__DEV__) {
    resolvedType = resolveTypeForHotReloading(type);
  }
  if (typeof resolvedType === 'function') {
    if (shouldConstruct(resolvedType)) {
      fiberTag = ClassComponent;
    }
  } else if (typeof resolvedType === 'string') {
    if (supportsResources && supportsSingletons) {
      // This is for each element that's added, so it doesn't call getHostContext.
      const hostContext: HostContext = contextStackCursor.current as any;
      fiberTag = isHostHoistableType(type, pendingProps, hostContext)
        ? HostHoistable
        : isHostSingletonType(type)
          ? HostSingleton
          : HostComponent;
    } else if (supportsResources) {
      const hostContext = getHostContext();
      fiberTag = isHostHoistableType(type, pendingProps, hostContext)
        ? HostHoistable
        : HostComponent;
    } else if (supportsSingletons) {
      fiberTag = isHostSingletonType(type) ? HostSingleton : HostComponent;
    } else {
      fiberTag = HostComponent;
    }
    if (fiberTag === HostComponent) {
      mode &= ~InsideViewTransitionMode;
    }
  } else {
    getTag: switch (resolvedType) {
      // $FlowFixMe[invalid-compare]
      case REACT_ACTIVITY_TYPE:
        return createFiberFromActivity(pendingProps, mode, lanes, key);
      // $FlowFixMe[invalid-compare]
      case REACT_FRAGMENT_TYPE:
        return createFiberFromFragment(pendingProps.children, mode, lanes, key);
      // $FlowFixMe[invalid-compare]
      case REACT_STRICT_MODE_TYPE:
        fiberTag = Mode;
        mode |= StrictLegacyMode | StrictEffectsMode;
        break;
      // $FlowFixMe[invalid-compare]
      case REACT_PROFILER_TYPE:
        return createFiberFromProfiler(pendingProps, mode, lanes, key);
      // $FlowFixMe[invalid-compare]
      case REACT_SUSPENSE_TYPE:
        return createFiberFromSuspense(pendingProps, mode, lanes, key);
      // $FlowFixMe[invalid-compare]
      case REACT_SUSPENSE_LIST_TYPE:
        return createFiberFromSuspenseList(pendingProps, mode, lanes, key);
      // $FlowFixMe[invalid-compare] -- falls through
      case REACT_VIEW_TRANSITION_TYPE:
        return createFiberFromViewTransition(pendingProps, mode, lanes, key);
      // Fall through
      default: {
        // $FlowFixMe[invalid-compare]
        if (typeof resolvedType === 'object' && resolvedType !== null) {
          switch (resolvedType.$$typeof) {
            // $FlowFixMe[invalid-compare]
            case REACT_CONTEXT_TYPE:
              fiberTag = ContextProvider;
              break getTag;
            // $FlowFixMe[invalid-compare]
            case REACT_CONSUMER_TYPE:
              fiberTag = ContextConsumer;
              break getTag;
            // Fall through
            // $FlowFixMe[invalid-compare]
            case REACT_FORWARD_REF_TYPE:
              fiberTag = ForwardRef;
              break getTag;
            // $FlowFixMe[invalid-compare]
            case REACT_MEMO_TYPE:
              fiberTag = MemoComponent;
              break getTag;
            // $FlowFixMe[invalid-compare]
            case REACT_LAZY_TYPE:
              fiberTag = LazyComponent;
              resolvedType = null;
              break getTag;
          }
        }
        let info = '';
        let typeString;
        if (__DEV__) {
          if (
            type === undefined ||
            (typeof type === 'object' &&
              // $FlowFixMe[invalid-compare]
              type !== null &&
              Object.keys(type).length === 0)
          ) {
            info +=
              ' You likely forgot to export your component from the file ' +
              "it's defined in, or you might have mixed up default and named imports.";
          }

          // $FlowFixMe[invalid-compare]
          if (type === null) {
            typeString = 'null';
          } else if (isArray(type)) {
            typeString = 'array';
          } else if (
            type !== undefined &&
            // $FlowFixMe[invalid-compare]
            type.$$typeof === REACT_ELEMENT_TYPE
          ) {
            typeString = `<${
              getComponentNameFromType(type.type) || 'Unknown'
            } />`;
            info =
              ' Did you accidentally export a JSX literal instead of a component?';
          } else {
            typeString = typeof type;
          }

          const ownerName = owner ? getComponentNameFromOwner(owner) : null;
          if (ownerName) {
            info += '\n\nCheck the render method of `' + ownerName + '`.';
          }
        } else {
          // $FlowFixMe[invalid-compare]
          typeString = type === null ? 'null' : typeof type;
        }

        // The type is invalid but it's conceptually a child that errored and not the
        // current component itself so we create a virtual child that throws in its
        // begin phase. This is the same thing we do in ReactChildFiber if we throw
        // but we do it here so that we can assign the debug owner and stack from the
        // element itself. That way the error stack will point to the JSX callsite.
        fiberTag = Throw;
        pendingProps = new Error(
          'Element type is invalid: expected a string (for built-in ' +
            'components) or a class/function (for composite components) ' +
            `but got: ${typeString}.${info}`,
        );
        resolvedType = type;
      }
    }
  }

  const fiber = createFiber(
    fiberTag,
    pendingProps,
    key,
    mode,
    lanes,
    type,
    resolvedType,
  );

  if (__DEV__) {
    fiber._debugOwner = owner;
  }

  return fiber;
}

export function createFiberFromElement(
  element: ReactElement,
  mode: TypeOfMode,
  lanes: Lanes,
): Fiber {
  let owner = null;
  if (__DEV__) {
    owner = element._owner;
  }
  const type = element.type;
  const key = element.key;
  const pendingProps = element.props;
  const fiber = createFiberFromTypeAndProps(
    type,
    key,
    pendingProps,
    owner,
    mode,
    lanes,
  );
  if (__DEV__) {
    fiber._debugOwner = element._owner;
    fiber._debugStack = element._debugStack;
    fiber._debugTask = element._debugTask;
  }
  return fiber;
}

export function createFiberFromFragment(
  elements: ReactFragment,
  mode: TypeOfMode,
  lanes: Lanes,
  key: ReactKey,
): Fiber {
  return createFiber(Fragment, elements, key, mode, lanes, null, null);
}

/** @noinline */
function createFiberFromProfiler(
  pendingProps: any,
  mode: TypeOfMode,
  lanes: Lanes,
  key: ReactKey,
): Fiber {
  if (__DEV__) {
    if (typeof pendingProps.id !== 'string') {
      console.error(
        'Profiler must specify an "id" of type `string` as a prop. Received the type `%s` instead.',
        typeof pendingProps.id,
      );
    }
  }

  const fiber = createFiber(
    Profiler,
    pendingProps,
    key,
    mode | ProfileMode,
    lanes,
    REACT_PROFILER_TYPE,
    REACT_PROFILER_TYPE,
  );

  if (enableProfilerTimer) {
    fiber.stateNode = {
      effectDuration: 0,
      passiveEffectDuration: 0,
    };
  }

  return fiber;
}

export function createFiberFromSuspense(
  pendingProps: any,
  mode: TypeOfMode,
  lanes: Lanes,
  key: ReactKey,
): Fiber {
  return createFiber(
    SuspenseComponent,
    pendingProps,
    key,
    mode,
    lanes,
    REACT_SUSPENSE_TYPE,
    REACT_SUSPENSE_TYPE,
  );
}

/** @noinline */
export function createFiberFromSuspenseList(
  pendingProps: any,
  mode: TypeOfMode,
  lanes: Lanes,
  key: ReactKey,
): Fiber {
  return createFiber(
    SuspenseListComponent,
    pendingProps,
    key,
    mode,
    lanes,
    REACT_SUSPENSE_LIST_TYPE,
    REACT_SUSPENSE_LIST_TYPE,
  );
}

export function createFiberFromOffscreen(
  pendingProps: OffscreenProps,
  mode: TypeOfMode,
  lanes: Lanes,
  key: ReactKey,
): Fiber {
  const fiber = createFiber(
    OffscreenComponent,
    pendingProps,
    key,
    mode,
    lanes,
    null,
    null,
  );
  // It has to know if everything around it is hidden, also without effects in it.
  fiber.flags = LayoutStatic | PassiveStatic;
  return fiber;
}
/** @noinline */
export function createFiberFromActivity(
  pendingProps: ActivityProps,
  mode: TypeOfMode,
  lanes: Lanes,
  key: ReactKey,
): Fiber {
  return createFiber(
    ActivityComponent,
    pendingProps,
    key,
    mode,
    lanes,
    REACT_ACTIVITY_TYPE,
    REACT_ACTIVITY_TYPE,
  );
}

/** @noinline */
export function createFiberFromViewTransition(
  pendingProps: ViewTransitionProps,
  mode: TypeOfMode,
  lanes: Lanes,
  key: ReactKey,
): Fiber {
  // Commits wait for the images in a ViewTransition.
  mode |= SuspenseyImagesMode | InsideViewTransitionMode;
  return createFiber(
    ViewTransitionComponent,
    pendingProps,
    key,
    mode,
    lanes,
    REACT_VIEW_TRANSITION_TYPE,
    REACT_VIEW_TRANSITION_TYPE,
  );
}

export function createFiberFromText(
  content: string,
  mode: TypeOfMode,
  lanes: Lanes,
): Fiber {
  return createFiber(HostText, content, null, mode, lanes, null, null);
}

export function createFiberFromDehydratedFragment(
  dehydratedNode: SuspenseInstance | ActivityInstance,
): Fiber {
  const fiber = createFiber(
    DehydratedFragment,
    null,
    null,
    NoMode,
    NoLanes,
    null,
    null,
  );
  fiber.stateNode = dehydratedNode;
  return fiber;
}

export function createFiberFromPortal(
  portal: ReactPortal,
  mode: TypeOfMode,
  lanes: Lanes,
): Fiber {
  const fiber = createFiber(
    HostPortal,
    portal.children,
    portal.key,
    mode,
    lanes,
    null,
    null,
  );
  fiber.stateNode = {
    containerInfo: portal.containerInfo,
    pendingChildren: null, // Used by persistent updates
    implementation: portal.implementation,
  };
  return fiber;
}

export function createFiberFromThrow(
  error: mixed,
  mode: TypeOfMode,
  lanes: Lanes,
): Fiber {
  return createFiber(Throw, error, null, mode, lanes, null, null);
}

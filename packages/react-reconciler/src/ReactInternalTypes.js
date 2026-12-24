/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

import type {
  RefObject,
  ReactContext,
  StartTransitionOptions,
  Wakeable,
  Usable,
  ReactFormState,
  Awaited,
  ReactComponentInfo,
  ReactDebugInfo,
  ReactKey,
} from 'shared/ReactTypes';
import type {CacheRoot} from 'shared/ReactCacheNode';
import type {Ledger} from 'react-server/src/ReactFlightLedgers';
import type {WorkTag} from './ReactWorkTags';
import type {TypeOfMode} from './ReactTypeOfMode';
import type {Flags} from './ReactFiberFlags';
import type {Lane, Lanes, LaneMap} from './ReactFiberLane';
import type {RootTag} from './ReactRootTags';
import type {
  Container,
  Instance,
  TimeoutHandle,
  NoTimeout,
  TransitionStatus,
} from './ReactFiberConfig';
import type {StateUpdate} from './ReactFiberStateQueue';
import type {ComponentStackNode} from 'react-server/src/ReactFizzComponentStack';
import type {ThenableState} from './ReactFiberThenable';
import type {ScheduledGesture} from './ReactFiberGestureScheduler';
import type {DevToolsNode} from './ReactFiberDevToolsReader';
import type {NodeChanges, PausedRender} from './ReactFiberPausedRender';

// Unwind Circular: moved from ReactFiberHooks.old
export type HookType =
  | 'useState'
  | 'useReducer'
  | 'useContext'
  | 'useRef'
  | 'useEffect'
  | 'useEffectEvent'
  | 'useInsertionEffect'
  | 'useLayoutEffect'
  | 'useCallback'
  | 'useMemo'
  | 'useImperativeHandle'
  | 'useDebugValue'
  | 'useDeferredValue'
  | 'useTransition'
  | 'useSyncExternalStore'
  | 'useId'
  | 'useOptimistic'
  | 'useFormState'
  | 'useActionState';

export type ContextDependency<T> = {
  context: ReactContext<T>,
  next: ContextDependency<mixed> | null,
  memoizedValue: T,
  ...
};

export type Dependencies = {
  firstContext: ContextDependency<mixed> | null,
  _debugThenableState?: null | ThenableState, // DEV-only
  ...
};

export type MemoCache = {
  data: Array<Array<any>>,
  index: number,
};

export type FiberRef =
  | null
  | (((handle: mixed) => void) & {_stringRef: ?string, ...})
  | RefObject;

// A Fiber is work on a Component that needs to be done or was done. There can
// be more than one per component.
export type Fiber = {
  // Tag identifying the type of fiber.
  tag: WorkTag,

  // Unique identifier of this child.
  key: ReactKey,

  // The value of element.type which is used to preserve the identity during
  // reconciliation of this child. Also serves as the resolved type except for
  // lazy/hot-reloaded fibers (stored via HasResolvedTypeMode) and SimpleMemoComponent.
  elementType: any,

  // The local state associated with this fiber. For FunctionComponent,
  // SimpleMemoComponent, ForwardRef, and ContextConsumer, this also holds the
  // updateQueue and/or context dependencies (flagged in `mode`).
  stateNode: any,

  // The Fiber to return to after finishing processing this one.
  return: Fiber | null,

  // Singly Linked List Tree Structure.
  child: Fiber | null,
  sibling: Fiber | null,
  index: number,

  // The props used to create the output (and incoming props on a work fiber).
  memoizedProps: any,

  // The state used to create the output. For non-form HostComponent,
  // HostSingleton, and Fragment fibers with a ref, this holds the ref
  // (flagged by HasInlineRefMode in `mode`).
  memoizedState: any,

  // Bitfield that describes properties about the fiber and its subtree.
  // Also packs per-fiber storage flags and the render slot.
  mode: TypeOfMode,

  // Effect
  flags: Flags,
  subtreeFlags: Flags,

  lanes: Lanes,
  childLanes: Lanes,

  // Every node has one permanent fiber. A render can create a temporary one for it, and
  // until that commits or is abandoned, each points to the other.
  alternate: Fiber | null,

  // Time spent rendering this Fiber and its descendants for the current update.
  // This tells us how well the tree makes use of sCU for memoization.
  // It is reset to 0 each time we render and only updated when we don't bailout.
  // This field is only set when the enableProfilerTimer flag is enabled.
  actualDuration?: number,

  // If the Fiber is currently active in the "render" phase,
  // This marks the time at which the work began.
  // This field is only set when the enableProfilerTimer flag is enabled.
  actualStartTime?: number,

  // Duration of the most recent render time for this Fiber.
  // This value is not updated when we bailout for memoization purposes.
  // This field is only set when the enableProfilerTimer flag is enabled.
  selfBaseDuration?: number,

  // Sum of base times for all descendants of this Fiber.
  // This value bubbles up during the "complete" phase.
  // This field is only set when the enableProfilerTimer flag is enabled.
  treeBaseDuration?: number,

  // Conceptual aliases
  // workInProgress : Fiber ->  alternate The alternate used for reuse happens
  // to be the same as work in progress.
  // __DEV__ only

  _debugInfo?: ReactDebugInfo | null,
  _debugOwner?: ReactComponentInfo | Fiber | null,
  _debugStack?: Error | null,
  _debugTask?: ConsoleTask | null,
  _debugNeedsRemount?: boolean,

  // Used to verify that the order of hooks does not change between renders.
  _debugHookTypes?: Array<HookType> | null,

  // What DevTools get instead of it. Only a permanent fiber has one.
  _debugNode?: DevToolsNode | null,
};

type BaseFiberRootProperties = {
  // The type of root (legacy, batched, concurrent, etc.)
  tag: RootTag,

  // Any additional information from the host associated with this root.
  containerInfo: Container,
  // Used only by persistent updates.
  pendingChildren: any,
  // The currently active root fiber. This is the mutable root of the tree.
  current: Fiber,

  pingCache: WeakMap<Wakeable, Lanes | Set<Lanes>> | null,
  pingTarget: {current: FiberRoot | null} | null,

  // Timeout handle returned by setTimeout. Used to cancel a pending timeout, if
  // it's superseded by a new one.
  timeoutHandle: TimeoutHandle | NoTimeout,
  // When a root has a pending commit scheduled, calling this function will
  // cancel it.
  // TODO: Can this be consolidated with timeoutHandle?
  cancelPendingCommit: null | (() => void),
  // The lanes of the finished tree that timeoutHandle or cancelPendingCommit
  // is holding back. Only meaningful while one of them is set.
  suspendedCommitLanes: Lanes,
  // Used to create a linked list that represent all the roots that have
  // pending work scheduled on them.
  next: FiberRoot | null,

  // Node returned by Scheduler.scheduleCallback. Represents the next rendering
  // task that the root will work on.
  callbackNode: any,
  callbackPriority: Lane,
  expirationTimes: LaneMap<number>,
  transitionOrders: LaneMap<number>,
  hiddenUpdates: LaneMap<Array<StateUpdate<any, any>> | null>,

  pendingLanes: Lanes,
  suspendedLanes: Lanes,
  pingedLanes: Lanes,
  warmLanes: Lanes,
  expiredLanes: Lanes,
  // When something first interrupted the hydration of a boundary, so it had to start over.
  hydrationInterruptedAt: number,
  // Transitions that a newer one has replaced while they were rendering.
  replacedLanes: Lanes,
  // Those of commits that threw. Only another update of the app makes them pending again.
  failedLanes: Lanes,
  indicatorLanes: Lanes, // enableDefaultTransitionIndicator only
  errorRecoveryDisabledLanes: Lanes,
  shellSuspendCounter: number,

  entangledLanes: Lanes,
  entanglements: LaneMap<Lanes>,

  // TODO: In Fizz, id generation is specific to each server config. Maybe we
  // should do this in Fiber, too? Deferring this decision for now because
  // there's no other place to store the prefix except for an internal field on
  // the public createRoot object, which the fiber tree does not currently have
  // a reference to.
  identifierPrefix: string,

  onUncaughtError: (
    error: mixed,
    errorInfo: {+componentStack?: ?string},
  ) => void,
  onCaughtError: (
    error: mixed,
    errorInfo: {
      +componentStack?: ?string,
      +errorBoundary?: ?component(...props: any),
    },
  ) => void,
  onRecoverableError: (
    error: mixed,
    errorInfo: {+componentStack?: ?string},
  ) => void,

  // enableDefaultTransitionIndicator only
  onDefaultTransitionIndicator: () => void | (() => void),
  pendingIndicator: null | (() => void),

  // enableSuspenseThrottleConfig only. The default throttle (in ms) for
  // Suspense boundaries in this root that don't specify their own.
  suspenseThrottle: number,
  pendingRevealThrottleCutoff: number,

  formState: ReactFormState<any, any> | null,

  // enableGestureTransition only
  pendingGestures: null | ScheduledGesture,
  gestureClone: null | Instance,

  pausedRenders: null | Array<PausedRender>,
  // Got to the end, but didn't commit yet.
  finishedRender: null | PausedRender,
  // What changed since, by permanent fiber.
  changedNodes: null | WeakMap<Fiber, NodeChanges>,
  // Update queue of the permanent HostRoot fiber (kept off WeakMaps).
  rootUpdateQueue: any,
};

// The following attributes are only used by DevTools and are only present in DEV builds.
// They enable DevTools Profiler UI to show which Fiber(s) scheduled a given commit.
type UpdaterTrackingOnlyFiberRootProperties = {
  memoizedUpdaters: Set<Fiber>,
  pendingUpdatersLaneMap: LaneMap<Set<Fiber>>,
};

type ProfilerCommitHooksOnlyFiberRootProperties = {
  effectDuration: number,
  passiveEffectDuration: number,
};

// Exported FiberRoot type includes all properties,
// To avoid requiring potentially error-prone :any casts throughout the project.
// The types are defined separately within this file to ensure they stay in sync.
export type FiberRoot = {
  ...BaseFiberRootProperties,
  ...UpdaterTrackingOnlyFiberRootProperties,
  ...ProfilerCommitHooksOnlyFiberRootProperties,
};

type BasicStateAction<S> = (S => S) | S;
type Dispatch<A> = A => void;

export type Dispatcher = {
  use: <T>(Usable<T>) => T,
  readContext<T>(context: ReactContext<T>): T,
  useState<S>(initialState: (() => S) | S): [S, Dispatch<BasicStateAction<S>>],
  useReducer<S, I, A>(
    reducer: (S, A) => S,
    initialArg: I,
    init?: (I) => S,
  ): [S, Dispatch<A>],
  useContext<T>(context: ReactContext<T>): T,
  useRef<T>(initialValue: T): {current: T},
  useEffect(
    create: () => (() => void) | void,
    deps: Array<mixed> | void | null,
  ): void,
  useEffectEvent: <Args, F: (...Array<Args>) => mixed>(callback: F) => F,
  useInsertionEffect(
    create: () => (() => void) | void,
    deps: Array<mixed> | void | null,
  ): void,
  useLayoutEffect(
    create: () => (() => void) | void,
    deps: Array<mixed> | void | null,
  ): void,
  useCallback<T>(callback: T, deps: Array<mixed> | void | null): T,
  useMemo<T>(nextCreate: () => T, deps: Array<mixed> | void | null): T,
  useImperativeHandle<T>(
    ref: {current: T | null} | ((inst: T | null) => mixed) | null | void,
    create: () => T,
    deps: Array<mixed> | void | null,
  ): void,
  useDebugValue<T>(value: T, formatterFn: ?(value: T) => mixed): void,
  useDeferredValue<T>(value: T, initialValue?: T): T,
  useTransition(): [
    boolean,
    (callback: () => void, options?: StartTransitionOptions) => void,
  ],
  useSyncExternalStore<T>(
    subscribe: (() => void) => () => void,
    getSnapshot: () => T,
    getServerSnapshot?: () => T,
  ): T,
  useId(): string,
  useMemoCache: (size: number) => Array<any>,
  useHostTransitionStatus: () => TransitionStatus,
  useOptimistic: <S, A>(
    passthrough: S,
    reducer: ?(S, A) => S,
  ) => [S, (A) => void],
  useFormState: <S, P>(
    action: (Awaited<S>, P) => S,
    initialState: Awaited<S>,
    permalink?: string,
  ) => [Awaited<S>, (P) => void, boolean],
  useActionState: <S, P>(
    action: (Awaited<S>, P) => S,
    initialState: Awaited<S>,
    permalink?: string,
  ) => [Awaited<S>, (P) => void, boolean],
};

// Boundaries can share this slot before the first call to cache().
export type LaneStorage = {cache: CacheRoot | null};

export type CacheCall = (fn: Function, args: $ReadOnlyArray<mixed>) => mixed;

export type AsyncDispatcher = {
  cache?: CacheCall,
  // Flight cache storage. Absent on Fizz and Fiber.
  getCacheForType?: <T>(resourceType: () => T) => T,
  cacheSignal?: () => null | AbortSignal,
  addToLedger?: (ledger: Ledger<empty>, entry: mixed) => void,
  // DEV-only
  getOwner: () => null | Fiber | ReactComponentInfo | ComponentStackNode,
};

/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

import type {ReactNodeList, ReactFormState} from 'shared/ReactTypes';
import type {FiberRoot} from './ReactInternalTypes';
import type {LaneMap, Lanes} from './ReactFiberLane';
import type {Container} from './ReactFiberConfig';

import {noTimeout} from './ReactFiberConfig';
import {createHostRootFiber} from './ReactFiber';
import {
  NoLane,
  NoLanes,
  NoTimestamp,
  TotalLanes,
  createLaneMap,
} from './ReactFiberLane';
import {
  enableProfilerCommitHooks,
  enableProfilerTimer,
  enableUpdaterTracking,
  enableGestureTransition,
  enableDefaultTransitionIndicator,
  enableSuspenseThrottleConfig,
} from 'shared/ReactFeatureFlags';
import {
  DEFAULT_SUSPENSE_THROTTLE_MS,
  getValidSuspenseThrottle,
  validateSuspenseThrottle,
} from 'shared/ReactSuspenseThrottle';
import {initializeUpdateQueue} from './ReactFiberClassUpdateQueue';
import {registerRootForSlotSweep} from './ReactFiberPausedRender';
import {ConcurrentRoot} from './ReactRootTags';

export type RootState = {
  element: any,
  isDehydrated: boolean,
};

// Each root has a copy of these. That's a lot faster than adding 31 values one by one.
const NoTimestamps: LaneMap<number> = createLaneMap(NoTimestamp);
const NoOrders: LaneMap<number> = createLaneMap(0);
const NothingEntangled: LaneMap<Lanes> = createLaneMap(NoLanes);
const NoHiddenUpdates: LaneMap<null> = createLaneMap(null);

function FiberRootNode(
  this: $FlowFixMe,
  containerInfo: any,
  hydrate: any,
  identifierPrefix: any,
  onUncaughtError: any,
  onCaughtError: any,
  onRecoverableError: any,
  formState: ReactFormState<any, any> | null,
) {
  this.tag = ConcurrentRoot;
  this.containerInfo = containerInfo;
  this.pendingChildren = null;
  this.current = null;
  this.pingCache = null;
  this.pingTarget = null;
  this.timeoutHandle = noTimeout;
  this.cancelPendingCommit = null;
  this.suspendedCommitLanes = NoLanes;
  this.next = null;
  this.callbackNode = null;
  this.callbackPriority = NoLane;
  this.expirationTimes = NoTimestamps.slice();
  this.transitionOrders = NoOrders.slice();

  this.pendingLanes = NoLanes;
  this.suspendedLanes = NoLanes;
  this.pingedLanes = NoLanes;
  this.warmLanes = NoLanes;
  this.expiredLanes = NoLanes;
  this.hydrationInterruptedAt = NoTimestamp;
  this.replacedLanes = NoLanes;
  this.failedLanes = NoLanes;
  if (enableDefaultTransitionIndicator) {
    this.indicatorLanes = NoLanes;
  }
  this.errorRecoveryDisabledLanes = NoLanes;
  this.shellSuspendCounter = 0;

  this.entangledLanes = NoLanes;
  this.entanglements = NothingEntangled.slice();

  this.hiddenUpdates = NoHiddenUpdates.slice();

  this.identifierPrefix = identifierPrefix;
  this.onUncaughtError = onUncaughtError;
  this.onCaughtError = onCaughtError;
  this.onRecoverableError = onRecoverableError;

  if (enableDefaultTransitionIndicator) {
    this.onDefaultTransitionIndicator = null as any;
    this.pendingIndicator = null;
  }

  this.formState = formState;

  this.pausedRenders = null;
  this.finishedRender = null;
  this.changedNodes = null;
  this.rootUpdateQueue = null;

  if (enableSuspenseThrottleConfig) {
    this.pendingRevealThrottleCutoff = -1;
    this.suspenseThrottle = DEFAULT_SUSPENSE_THROTTLE_MS;
  }

  if (enableGestureTransition) {
    this.pendingGestures = null;
    this.gestureClone = null;
  }

  if (enableProfilerTimer && enableProfilerCommitHooks) {
    this.effectDuration = -0;
    this.passiveEffectDuration = -0;
  }

  if (enableUpdaterTracking) {
    this.memoizedUpdaters = new Set();
    const pendingUpdatersLaneMap = (this.pendingUpdatersLaneMap = []);
    for (let i = 0; i < TotalLanes; i++) {
      pendingUpdatersLaneMap.push(new Set());
    }
  }

  if (__DEV__) {
    // TODO: This varies by each renderer.
    this._debugRootType = hydrate ? 'hydrateRoot()' : 'createRoot()';
  }
}

export function createFiberRoot(
  containerInfo: Container,
  hydrate: boolean,
  initialChildren: ReactNodeList,
  isStrictMode: boolean,
  // TODO: We have several of these arguments that are conceptually part of the
  // host config, but because they are passed in at runtime, we have to thread
  // them through the root constructor. Perhaps we should put them all into a
  // single type, like a DynamicHostConfig that is defined by the renderer.
  identifierPrefix: string,
  formState: ReactFormState<any, any> | null,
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
  onDefaultTransitionIndicator: () => void | (() => void),
): FiberRoot {
  // $FlowFixMe[invalid-constructor] Flow no longer supports calling new on functions
  const root: FiberRoot = new FiberRootNode(
    containerInfo,
    hydrate,
    identifierPrefix,
    onUncaughtError,
    onCaughtError,
    onRecoverableError,
    formState,
  ) as any;
  if (enableDefaultTransitionIndicator) {
    root.onDefaultTransitionIndicator = onDefaultTransitionIndicator;
  }

  // Cyclic construction. This cheats the type system right now because
  // stateNode is any.
  const uninitializedFiber = createHostRootFiber(isStrictMode);
  root.current = uninitializedFiber;
  uninitializedFiber.stateNode = root;

  const initialState: RootState = {
    element: initialChildren,
    isDehydrated: hydrate,
  };
  uninitializedFiber.memoizedState = initialState;

  initializeUpdateQueue(uninitializedFiber);
  registerRootForSlotSweep(root);

  return root;
}

// enableSuspenseThrottleConfig only. Sets the root's default Suspense throttle,
// which boundaries without an `unstable_throttle` prop use. Call it right after
// creating the root, before rendering anything.
export function setRootSuspenseThrottle(
  root: FiberRoot,
  suspenseThrottle: mixed,
): void {
  if (enableSuspenseThrottleConfig) {
    if (__DEV__) {
      validateSuspenseThrottle(
        suspenseThrottle,
        'The `unstable_suspenseThrottle` root option',
      );
    }
    const throttle = getValidSuspenseThrottle(suspenseThrottle);
    root.suspenseThrottle =
      throttle !== null ? throttle : DEFAULT_SUSPENSE_THROTTLE_MS;
  }
}

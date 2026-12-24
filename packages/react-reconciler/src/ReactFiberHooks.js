/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

import type {
  ReactContext,
  StartTransitionOptions,
  Usable,
  Thenable,
  RejectedThenable,
  Awaited,
} from 'shared/ReactTypes';
import type {
  Fiber,
  FiberRoot,
  Dispatcher,
  HookType,
  MemoCache,
} from './ReactInternalTypes';
import type {Lanes, Lane} from './ReactFiberLane';
import type {
  BasicStateAction,
  StateUpdate,
  StateUpdates,
} from './ReactFiberStateQueue';
import type {HookFlags} from './ReactHookEffectTags';
import type {Flags} from './ReactFiberFlags';
import type {StoreSnapshot} from './ReactFiberStoreSnapshot';
import type {TransitionStatus} from './ReactFiberConfig';

import {
  HostTransitionContext,
  NotPendingTransition as NoPendingHostTransition,
  setCurrentUpdatePriority,
  getCurrentUpdatePriority,
} from './ReactFiberConfig';
import ReactSharedInternals from 'shared/ReactSharedInternals';
import {
  enableSchedulingProfiler,
  enableGestureTransition,
} from 'shared/ReactFeatureFlags';
import {
  REACT_CONTEXT_TYPE,
  REACT_RECOVERABLE_TYPE,
  REACT_MEMO_CACHE_SENTINEL,
} from 'shared/ReactSymbols';

import {NoMode, StrictEffectsMode, StrictLegacyMode} from './ReactTypeOfMode';
import {
  NoLane,
  SyncLane,
  DeferredLane,
  NoLanes,
  includesBlockingLane,
  includesOnlyNonUrgentLanes,
  mergeLanes,
  includesSomeLane,
  isTransitionLane,
  GestureLane,
  UpdateLanes,
  peekRunningActionThenable,
} from './ReactFiberLane';
import {
  ContinuousEventPriority,
  higherEventPriority,
} from './ReactEventPriorities';
import {
  readContextOfHooks,
  checkIfContextChanged,
} from './ReactFiberNewContext';
import {
  componentWithoutFiber,
  createFiberForHook,
} from './ReactFiberEarlyRender';
import {checkIfSnapshotChanged} from './ReactFiberStoreSnapshot';
import {
  addPendingUpdate,
  applyUpdates,
  basicStateReducer,
  createStateUpdate,
  hasUpdates,
  resetDidReadFromEntangledAsyncAction,
  suspendIfUpdateReadFromEntangledAsyncAction,
} from './ReactFiberStateQueue';
import {HostComponent} from './ReactWorkTags';
import {
  NoFlags,
  LayoutStatic as LayoutStaticEffect,
  Passive as PassiveEffect,
  PassiveStatic as PassiveStaticEffect,
  ContextStatic,
  StaticMask as StaticMaskEffect,
  Update as UpdateEffect,
  StoreConsistency,
  MountLayoutDev as MountLayoutDevEffect,
  MountPassiveDev as MountPassiveDevEffect,
  FormReset,
} from './ReactFiberFlags';
import {
  NoFlags as HookNoFlags,
  HasEffect as HookHasEffect,
  Layout as HookLayout,
  Passive as HookPassive,
  Store as HookStore,
  Insertion as HookInsertion,
} from './ReactHookEffectTags';
import {
  getWorkInProgressRoot,
  getWorkInProgressRootRenderLanes,
  scheduleUpdateOnFiber,
  requestUpdateLane,
  requestDeferredLane,
  markSkippedUpdateLanes,
  isInvalidExecutionContextForEventFunction,
} from './ReactFiberWorkLoop';

import getComponentNameFromFiber from 'react-reconciler/src/getComponentNameFromFiber';
import is from 'shared/objectIs';
import isArray from 'shared/isArray';
import describeHookDependencies from 'shared/describeHookDependencies';
import {
  markWorkInProgressReceivedUpdate,
  checkIfWorkInProgressReceivedUpdate,
} from './ReactFiberBeginWork';
import {getIsHydrating, hydration} from './ReactFiberHydrationContext';
import {
  markStateUpdateScheduled,
  setIsStrictModeForDevtools,
} from './ReactFiberDevToolsHook';
import {
  startUpdateTimerByLane,
  startHostActionTimer,
} from './ReactProfilerTimer';
import {
  enqueueConcurrentUpdate,
  enqueueConcurrentRenderForLane,
} from './ReactFiberConcurrentUpdates';
import {
  getCurrentFiber,
  getPermanentFiber,
  isSameNode,
} from './ReactFiberPermanentFiber';
import {
  markDidReadStore,
  getKeptMemoCache,
  currentRenderId,
  lastUncommittedRenderId,
  takeKeptHooks,
} from './ReactFiberPausedRender';
import {
  getThenablesFromState,
  trackUsedThenable,
  checkIfUseWrappedInTryCatch,
  checkIfUseWasUsedBefore,
  createThenableState,
  SuspenseException,
  SuspenseActionException,
} from './ReactFiberThenable';
import type {ThenableState} from './ReactFiberThenable';
import type {Transition} from 'react/src/ReactStartTransition';
import {
  entangleAsyncAction,
  entangleTransitionsOfQueue,
  chainThenableValue,
} from './ReactFiberAsyncAction';
import {
  enterActionOfQueue,
  exitActionOfQueue,
  peekUpdatedTransitionLane,
  requestTransitionLane,
  runQueuedAction,
} from './ReactFiberRootScheduler';
import {isCurrentTreeHidden} from './ReactFiberHiddenContext';
import {requestCurrentTransition} from './ReactFiberTransition';

import {callComponentInDEV} from './ReactFiberCallUserSpace';

import {scheduleGesture} from './ReactFiberGestureScheduler';
import hasOwn from 'shared/hasOwn';

export type HookQueue<S, A> = {
  pending: StateUpdates<S, A> | null,
  dispatch: (A => mixed) | null,
  fiber: Fiber,
  lastRenderedState: S | null,
  // The render that this state is from.
  lastRenderId: number,
};

let didWarnAboutMismatchedHooksForComponent;
let didWarnUncachedGetSnapshot: void | true;
let didWarnAboutUseWrappedInTryCatch;
let didWarnAboutAsyncClientComponent;
let didWarnAboutUseFormState;
if (__DEV__) {
  didWarnAboutMismatchedHooksForComponent = new Set<string | null>();
  didWarnAboutUseWrappedInTryCatch = new Set<string | null>();
  didWarnAboutAsyncClientComponent = new Set<string | null>();
  didWarnAboutUseFormState = new Set<string | null>();
}

export type Hook = {
  memoizedState: any,
  baseState: any,
  baseQueue: StateUpdates<any, any> | null,
  queue: any,
  next: Hook | null,
};

// The effect "instance" is a shared object that remains the same for the entire
// lifetime of an effect. In Rust terms, a RefCell. We use it to store the
// "destroy" function that is returned from an effect, because that is stateful.
// The field is `undefined` if the effect is unmounted, or if the effect ran
// but is not stateful. We don't explicitly track whether the effect is mounted
// or unmounted because that can be inferred by the hiddenness of the fiber in
// the tree, i.e. whether there is a hidden Offscreen fiber above it.
//
// It's unfortunate that this is stored on a separate object, because it adds
// more memory per effect instance, but it's conceptually sound. I think there's
// likely a better data structure we could use for effects; perhaps just one
// array of effect instances per fiber. But I think this is OK for now despite
// the additional memory and we can follow up with performance
// optimizations later.
type EffectInstance = {
  destroy: void | (() => void),
};

export type Effect = {
  tag: HookFlags,
  inst: EffectInstance,
  create: () => (() => void) | void,
  deps: Array<mixed> | void | null,
  next: Effect,
};

type EventFunctionPayload<Args, Return, F: (...Array<Args>) => Return> = {
  ref: {
    eventFn: F,
    impl: F,
  },
  nextImpl: F,
};

export type FunctionComponentUpdateQueue = {
  lastEffect: Effect | null,
  events: Array<EventFunctionPayload<any, any, any>> | null,
  stores: Array<StoreSnapshot<any>> | null,
  memoCache: MemoCache | null,
  // What a component that uses forwardRef got, if its ref had to be left out.
  propsWithoutRef: {[string]: any} | null,
};

type Dispatch<A> = A => void;

// These are set right before calling the component.
let renderLanes: Lanes = NoLanes;
// The work-in-progress fiber. I've named it differently to distinguish it from
// the work-in-progress hook.
// Stays the one that rendered last, until another one renders or the render ends. It still
// reads contexts for a generator in its children, or for the compare function of `memo` and
// the init function of `lazy`.
export let currentlyRenderingFiber: Fiber = null as any;
let isRendering: boolean = false;

// Hooks are stored as a linked list on the fiber's memoizedState field. The
// current hook list is the list that belongs to the current fiber. The
// work-in-progress hook list is a new list that will be added to the
// work-in-progress fiber.
let currentHook: Hook | null = null;
let workInProgressHook: Hook | null = null;

// Whether an update was scheduled at any point during the render phase. This
// does not get reset if we do another render pass; only when we're completely
// finished evaluating this component. This is an optimization so we know
// whether we need to clear render phase updates after a throw.
let didScheduleRenderPhaseUpdate: boolean = false;
// Where an update was scheduled only during the current render pass. This
// gets reset after each attempt.
// TODO: Maybe there's some way to consolidate this with
// `didScheduleRenderPhaseUpdate`. Or with `numberOfReRenders`.
let didScheduleRenderPhaseUpdateDuringThisPass: boolean = false;
let shouldDoubleInvokeUserFnsInHooksDEV: boolean = false;
// Whether this pass started with the hooks of an earlier one. There can't be more
// hooks than in that one, unless it was cut off by `use`.
let isRerender: boolean = false;
// What the last call of getNextHook returned: a hook that was just created, and
// one that an earlier pass had already processed. If it's neither, it's a clone of
// `currentHook`.
let isNewHook: boolean = false;
let isReusedHook: boolean = false;
// Counts the number of useId hooks in this component.
let localIdCounter: number = 0;
// Counts number of `use`-d thenables
let thenableIndexCounter: number = 0;
let thenableState: ThenableState | null = null;

// Used for ids that are generated completely client-side (i.e. not during
// hydration). This counter is global, so client ids are not stable across
// render attempts.
let globalClientIdCounter: number = 0;

const RE_RENDER_LIMIT = 25;

// In DEV, this is the name of the currently executing primitive hook
let currentHookNameInDev: ?HookType = null;

// In DEV, this list ensures that hooks are called in the same order between renders.
// The list stores the order of hooks used during the initial render (mount).
// Subsequent renders (updates) reference this list.
let hookTypesDev: Array<HookType> | null = null;
let hookTypesUpdateIndexDev: number = -1;
// Whether this is the first time that the component renders, so that the list is
// still being made.
let isRecordingHookTypesDev: boolean = false;

// In DEV, this is true while a hook calls a function that was passed to it. Hooks
// can't be called in there.
let isCallingFunctionOfHookInDEV: boolean = false;

// In DEV, this tracks whether currently rendering component needs to ignore
// the dependencies for Hooks that need them (e.g. useEffect or useMemo).
// When true, such Hooks will always be "remounted". Only used during hot reload.
let ignorePreviousDependencies: boolean = false;

// Every hook calls this first.
function checkHookInDEV(hookName: HookType, deps: mixed): void {
  if (__DEV__) {
    warnIfInsideOfHookInDEV();
    checkIsRendering();
    currentHookNameInDev = hookName;

    hookTypesUpdateIndexDev++;
    const hookTypes = hookTypesDev;
    if (hookTypes === null) {
      if (isRecordingHookTypesDev && isMounting()) {
        hookTypesDev = [hookName];
      }
    } else if (
      isRecordingHookTypesDev &&
      isMounting() &&
      hookTypesUpdateIndexDev === hookTypes.length
    ) {
      hookTypes.push(hookName);
    } else if (hookTypes[hookTypesUpdateIndexDev] !== hookName) {
      warnOnHookMismatchInDev(hookName);
    }

    if (isMounting() && !isCallingFunctionOfHookInDEV) {
      checkDepsAreArrayDev(deps);
    }
  }
}

function warnIfInsideOfHookInDEV(): void {
  if (__DEV__) {
    if (isCallingFunctionOfHookInDEV) {
      console.error(
        'Do not call Hooks inside useEffect(...), useMemo(...), or other built-in Hooks. ' +
          'You can only call Hooks at the top level of your React function. ' +
          'For more information, see ' +
          'https://react.dev/link/rules-of-hooks',
      );
    }
  }
}

// Calls something that may call a function that was passed to a hook.
function runFunctionsOfHookInDEV<T>(run: () => T): T {
  const wasCallingFunctionOfHook = isCallingFunctionOfHookInDEV;
  isCallingFunctionOfHookInDEV = true;
  try {
    return run();
  } finally {
    isCallingFunctionOfHookInDEV = wasCallingFunctionOfHook;
  }
}

function checkDepsAreArrayDev(deps: mixed): void {
  if (__DEV__) {
    if (deps !== undefined && deps !== null && !isArray(deps)) {
      // Verify deps, but only on mount to avoid extra checks.
      // It's unlikely their type would change as usually you define them inline.
      console.error(
        '%s received a final argument that is not an array (instead, received `%s`). When ' +
          'specified, the final argument must be an array.',
        currentHookNameInDev,
        typeof deps,
      );
    }
  }
}

function warnOnHookMismatchInDev(currentHookName: HookType): void {
  if (__DEV__) {
    const componentName = getComponentNameFromFiber(currentlyRenderingFiber);
    if (!didWarnAboutMismatchedHooksForComponent.has(componentName)) {
      didWarnAboutMismatchedHooksForComponent.add(componentName);

      if (hookTypesDev !== null) {
        let table = '';

        const secondColumnStart = 30;

        for (let i = 0; i <= (hookTypesUpdateIndexDev as any as number); i++) {
          const oldHookName = hookTypesDev[i];
          const newHookName =
            i === (hookTypesUpdateIndexDev as any as number)
              ? currentHookName
              : oldHookName;

          let row = `${i + 1}. ${oldHookName}`;

          // Extra space so second column lines up
          // lol @ IE not supporting String#repeat
          while (row.length < secondColumnStart) {
            row += ' ';
          }

          row += newHookName + '\n';

          table += row;
        }

        console.error(
          'React has detected a change in the order of Hooks called by %s. ' +
            'This will lead to bugs and errors if not fixed. ' +
            'For more information, read the Rules of Hooks: https://react.dev/link/rules-of-hooks\n\n' +
            '   Previous render            Next render\n' +
            '   ------------------------------------------------------\n' +
            '%s' +
            '   ^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^\n',
          componentName,
          table,
        );
      }
    }
  }
}

function warnOnUseFormStateInDev(): void {
  if (__DEV__) {
    const componentName = getComponentNameFromFiber(currentlyRenderingFiber);
    if (!didWarnAboutUseFormState.has(componentName)) {
      didWarnAboutUseFormState.add(componentName);

      console.error(
        'ReactDOM.useFormState has been renamed to React.useActionState. ' +
          'Please update %s to use React.useActionState.',
        componentName,
      );
    }
  }
}

function warnIfAsyncClientComponent(Component: Function) {
  if (__DEV__) {
    // This dev-only check only works for detecting native async functions,
    // not transpiled ones. There's also a prod check that we use to prevent
    // async client components from crashing the app; the prod one works even
    // for transpiled async functions. Neither mechanism is completely
    // bulletproof but together they cover the most common cases.
    // $FlowFixMe[method-unbinding]
    const kind = Object.prototype.toString.call(Component);
    if (
      kind === '[object AsyncFunction]' ||
      kind === '[object AsyncGeneratorFunction]'
    ) {
      // Encountered an async Client Component. This is not yet supported.
      const componentName = getComponentNameFromFiber(currentlyRenderingFiber);
      if (!didWarnAboutAsyncClientComponent.has(componentName)) {
        didWarnAboutAsyncClientComponent.add(componentName);
        console.error(
          '%s is an async Client Component. ' +
            'Only Server Components can be async at the moment. This error is often caused by accidentally ' +
            "adding `'use client'` to a module that was originally written " +
            'for the server.',
          componentName === null
            ? 'An unknown Component'
            : `<${componentName}>`,
        );
      }
    }
  }
}

function checkIsRendering(): void {
  if (!isRendering) {
    throw new Error(
      'Invalid hook call. Hooks can only be called inside of the body of a function component. This could happen for' +
        ' one of the following reasons:\n' +
        '1. You might have mismatching versions of React and the renderer (such as React DOM)\n' +
        '2. You might be breaking the Rules of Hooks\n' +
        '3. You might have more than one copy of React in the same app\n' +
        'See https://react.dev/link/invalid-hook-call for tips about how to debug and fix this problem.',
    );
  }
}

function areHookInputsEqual(
  nextDeps: Array<mixed>,
  prevDeps: Array<mixed> | null,
): boolean {
  if (__DEV__) {
    if (ignorePreviousDependencies) {
      // Only true when this component is being hot reloaded.
      return false;
    }
  }

  if (prevDeps === null) {
    if (__DEV__) {
      console.error(
        '%s received a final argument during this render, but not during ' +
          'the previous render. Even though the final argument is optional, ' +
          'its type cannot change between renders.',
        currentHookNameInDev,
      );
    }
    return false;
  }

  if (__DEV__) {
    // Don't bother comparing lengths in prod because these arrays should be
    // passed inline.
    if (nextDeps.length !== prevDeps.length) {
      console.error(
        'The final argument passed to %s changed size between renders. The ' +
          'order and size of this array must remain constant.\n\n' +
          'Previous: %s\n' +
          'Incoming: %s',
        currentHookNameInDev,
        describeHookDependencies(prevDeps),
        describeHookDependencies(nextDeps),
      );
    }
  }
  // $FlowFixMe[incompatible-use] found when upgrading Flow
  for (let i = 0; i < prevDeps.length && i < nextDeps.length; i++) {
    // $FlowFixMe[incompatible-use] found when upgrading Flow
    if (is(nextDeps[i], prevDeps[i])) {
      continue;
    }
    return false;
  }
  return true;
}

export function renderWithHooks<Props, SecondArg>(
  current: Fiber | null,
  workInProgress: Fiber | null,
  Component: (p: Props, arg: SecondArg) => any,
  props: Props,
  secondArg: SecondArg,
  nextRenderLanes: Lanes,
): any {
  renderLanes = nextRenderLanes;
  // Without a fiber, that's the permanent one, and nothing changes it.
  currentlyRenderingFiber = (workInProgress || current) as any;
  isRendering = true;
  isRerender = false;

  if (__DEV__) {
    hookTypesDev =
      current !== null
        ? (current._debugHookTypes as any as Array<HookType>)
        : null;
    hookTypesUpdateIndexDev = -1;
    isRecordingHookTypesDev = hookTypesDev === null;
    // Used for hot reloading:
    ignorePreviousDependencies =
      current !== null && current.type !== (workInProgress as any).type;

    if (current === null || ignorePreviousDependencies) {
      warnIfAsyncClientComponent(Component);
    }
  }

  const hasKeptHooks =
    current === null &&
    (workInProgress as any).memoizedState !== null &&
    takeKeptHooks(workInProgress as any);
  if (workInProgress !== null) {
    if (!hasKeptHooks) {
      workInProgress.memoizedState = null;
      workInProgress.updateQueue = null;
    } else if (workInProgress.updateQueue !== null) {
      resetFunctionComponentUpdateQueue(workInProgress.updateQueue as any);
    }
    workInProgress.lanes = NoLanes;
  }

  // This is for all components and roots. Usually it's reset already, but not if one threw and
  // there was no room on the stack to handle that.
  currentHook = null;
  workInProgressHook = null;
  didScheduleRenderPhaseUpdate = false;
  didScheduleRenderPhaseUpdateDuringThisPass = false;
  localIdCounter = 0;
  thenableIndexCounter = 0;
  thenableState = null;

  // In Strict Mode, during development, user functions are double invoked to
  // help detect side effects. The logic for how this is implemented for in
  // hook components is a bit complex so let's break it down.
  //
  // We will invoke the entire component function twice. However, during the
  // second invocation of the component, the hook state from the first
  // invocation will be reused. That means things like `useMemo` functions won't
  // run again, because the deps will match and the memoized result will
  // be reused.
  //
  // We want memoized functions to run twice, too, so account for this, user
  // functions are double invoked during the *first* invocation of the component
  // function, and are *not* double invoked during the second incovation:
  //
  // - First execution of component function: user functions are double invoked
  // - Second execution of component function (in Strict Mode, during
  //   development): user functions are not double invoked.
  //
  // This is intentional for a few reasons; most importantly, it's because of
  // how `use` works when something suspends: it reuses the promise that was
  // passed during the first attempt. This is itself a form of memoization.
  // We need to be able to memoize the reactive inputs to the `use` call using
  // a hook (i.e. `useMemo`), which means, the reactive inputs to `use` must
  // come from the same component invocation as the output.
  //
  // There are plenty of tests to ensure this behavior is correct.
  const shouldDoubleRenderDEV =
    __DEV__ && ((workInProgress as any).mode & StrictLegacyMode) !== NoMode;

  shouldDoubleInvokeUserFnsInHooksDEV = shouldDoubleRenderDEV;
  let children = __DEV__
    ? callComponentInDEV(Component, props, secondArg)
    : Component(props, secondArg);
  shouldDoubleInvokeUserFnsInHooksDEV = false;

  // If it had none, a hook can have created it.
  const work = currentlyRenderingFiber;
  if (hasKeptHooks) {
    // It's still mounting, so it doesn't need to have the same number of hooks as
    // before. If there are fewer, the others are gone.
    if (workInProgressHook === null) {
      work.memoizedState = null;
    } else {
      workInProgressHook.next = null;
    }
  }

  // Check if there was a render phase update
  if (didScheduleRenderPhaseUpdateDuringThisPass) {
    // Keep rendering until the component stabilizes (there are no more render
    // phase updates).
    children = renderWithHooksAgain(work, Component, props, secondArg);
  }

  if (shouldDoubleRenderDEV) {
    // In development, components are invoked twice to help detect side effects.
    setIsStrictModeForDevtools(true);
    try {
      children = renderWithHooksAgain(work, Component, props, secondArg);
    } finally {
      setIsStrictModeForDevtools(false);
    }
  }

  finishRenderingHooks(current, work, Component);

  return children;
}

function checkIfEffectsWereAddedInDEV(
  current: Fiber | null,
  workInProgress: Fiber,
): void {
  if (__DEV__) {
    if (
      current === null ||
      // Only a context can be read for the first time in an update.
      ((current.flags ^ workInProgress.flags) &
        StaticMaskEffect &
        ~ContextStatic) ===
        NoFlags
    ) {
      return;
    }
    if (current.type !== workInProgress.type) {
      // Someone just added the effect, and the component was hot reloaded.
      return;
    }
    const hookTypes = hookTypesDev;
    if (current._debugHookTypes === null && hookTypes !== null) {
      // There were no Hooks at all, so nothing has compared them yet.
      hookTypesDev = [];
      hookTypesUpdateIndexDev = 0;
      warnOnHookMismatchInDev(hookTypes[0]);
      return;
    }
    if (
      didWarnAboutMismatchedHooksForComponent.has(
        getComponentNameFromFiber(workInProgress),
      )
    ) {
      return;
    }
    // A static flag must not be added or removed after the first render. If this
    // fires, it suggests that we incorrectly reset the static flags in some
    // other part of the codebase. This has happened before, for example, in the
    // SuspenseList implementation.
    console.error(
      'Internal React error: Expected static flag was missing. Please ' +
        'notify the React team.',
    );
  }
}

function finishRenderingHooks<Props, SecondArg>(
  current: Fiber | null,
  workInProgress: Fiber,
  Component: (p: Props, arg: SecondArg) => any,
): void {
  if (__DEV__) {
    workInProgress._debugHookTypes = hookTypesDev;
    checkIfEffectsWereAddedInDEV(current, workInProgress);
    // Stash the thenable state for use by DevTools.
    if (workInProgress.dependencies === null) {
      if (thenableState !== null) {
        workInProgress.dependencies = {
          firstContext: null,
          _debugThenableState: thenableState,
        };
      }
    } else {
      workInProgress.dependencies._debugThenableState = thenableState;
    }
    checkIfUseWasUsedBefore(workInProgress, thenableState);
  }

  // This check uses currentHook so that it works the same in DEV and prod bundles.
  // hookTypesDev could catch more cases (e.g. context) but only in DEV bundles.
  const didRenderTooFewHooks =
    currentHook !== null && currentHook.next !== null;

  renderLanes = NoLanes;
  isRendering = false;

  currentHook = null;
  workInProgressHook = null;

  if (__DEV__) {
    currentHookNameInDev = null;
    hookTypesDev = null;
    hookTypesUpdateIndexDev = -1;
  }

  didScheduleRenderPhaseUpdate = false;
  // This is reset by checkDidRenderIdHook
  // localIdCounter = 0;

  thenableIndexCounter = 0;
  thenableState = null;

  if (didRenderTooFewHooks) {
    throw new Error(
      'Rendered fewer hooks than expected. This may be caused by an accidental ' +
        'early return statement.',
    );
  }

  if (current !== null) {
    if (!checkIfWorkInProgressReceivedUpdate()) {
      // If there were no changes to props or state, we need to check if there
      // was a context change. We didn't already do this because there's no
      // 1:1 correspondence between dependencies and hooks. Although, because
      // there almost always is in the common case (`readContext` is an
      // internal API), we could compare in there. OTOH, we only hit this case
      // if everything else bails out, so on the whole it might be better to
      // keep the comparison out of the common path.
      const currentDependencies = current.dependencies;
      if (
        currentDependencies !== null &&
        checkIfContextChanged(currentDependencies)
      ) {
        markWorkInProgressReceivedUpdate();
      }
    }
  }

  if (__DEV__) {
    if (checkIfUseWrappedInTryCatch()) {
      const componentName =
        getComponentNameFromFiber(workInProgress) || 'Unknown';
      if (
        !didWarnAboutUseWrappedInTryCatch.has(componentName) &&
        // This warning also fires if you suspend with `use` inside an
        // async component. Since we warn for that above, we'll silence this
        // second warning by checking here.
        !didWarnAboutAsyncClientComponent.has(componentName)
      ) {
        didWarnAboutUseWrappedInTryCatch.add(componentName);
        console.error(
          '`use` was called from inside a try/catch block. This is not allowed ' +
            'and can lead to unexpected behavior. To handle errors triggered ' +
            'by `use`, wrap your component in a error boundary.',
        );
      }
    }
  }
}

/** @noinline */
export function replaySuspendedComponentWithHooks<Props, SecondArg>(
  current: Fiber | null,
  workInProgress: Fiber,
  Component: (p: Props, arg: SecondArg) => any,
  props: Props,
  secondArg: SecondArg,
): any {
  // This function is used to replay a component that previously suspended,
  // after its data resolves.
  //
  // It's a simplified version of renderWithHooks, but it doesn't need to do
  // most of the set up work because they weren't reset when we suspended; they
  // only get reset when the component either completes (finishRenderingHooks)
  // or unwinds (resetHooksOnUnwind).
  if (__DEV__) {
    hookTypesUpdateIndexDev = -1;
    // Used for hot reloading:
    ignorePreviousDependencies =
      current !== null && current.type !== workInProgress.type;
  }
  // renderWithHooks only resets the updateQueue but does not clear it, since
  // it needs to work for both this case (suspense replay) as well as for double
  // renders in dev and setState-in-render. However, for the suspense replay case
  // we need to reset the updateQueue to correctly handle unmount effects, so we
  // clear the queue here
  workInProgress.updateQueue = null;
  const children = renderWithHooksAgain(
    workInProgress,
    Component,
    props,
    secondArg,
  );
  finishRenderingHooks(current, workInProgress, Component);
  return children;
}

function renderWithHooksAgain<Props, SecondArg>(
  workInProgress: Fiber,
  Component: (p: Props, arg: SecondArg) => any,
  props: Props,
  secondArg: SecondArg,
): any {
  // This is used to perform another render pass. It's used when setState is
  // called during render, and for double invoking components in Strict Mode
  // during development.
  //
  // The state from the previous pass is reused whenever possible. So, state
  // updates that were already processed are not processed again, and memoized
  // functions (`useMemo`) are not invoked again.
  //
  // Keep rendering in a loop for as long as render phase updates continue to
  // be scheduled. Use a counter to prevent infinite loops.

  currentlyRenderingFiber = workInProgress;
  isRendering = true;
  // It wasn't called yet if it only waited for its data, see waitForThenables.
  isRerender = workInProgress.memoizedState !== null;

  let numberOfReRenders: number = 0;
  let children;
  do {
    if (didScheduleRenderPhaseUpdateDuringThisPass) {
      // It's possible that a use() value depended on a state that was updated in
      // this rerender, so we need to watch for different thenables this time.
      thenableState = null;
    }
    thenableIndexCounter = 0;
    didScheduleRenderPhaseUpdateDuringThisPass = false;

    if (numberOfReRenders >= RE_RENDER_LIMIT) {
      throw new Error(
        'Too many re-renders. React limits the number of renders to prevent ' +
          'an infinite loop.',
      );
    }

    numberOfReRenders += 1;
    if (__DEV__) {
      // Even when hot reloading, allow dependencies to stabilize
      // after first render to prevent infinite render phase updates.
      ignorePreviousDependencies = false;
    }

    // Start over from the beginning of the list
    currentHook = null;
    workInProgressHook = null;

    if (workInProgress.updateQueue != null) {
      resetFunctionComponentUpdateQueue(workInProgress.updateQueue as any);
    }

    if (__DEV__) {
      // Also validate hook order for cascading updates.
      hookTypesUpdateIndexDev = -1;
    }

    children = __DEV__
      ? callComponentInDEV(Component, props, secondArg)
      : Component(props, secondArg);
  } while (didScheduleRenderPhaseUpdateDuringThisPass);
  return children;
}

export function renderTransitionAwareHostComponentWithHooks(
  current: Fiber | null,
  workInProgress: Fiber,
  lanes: Lanes,
): TransitionStatus {
  // The form isn't the one that reads contexts for what's in it.
  const component = currentlyRenderingFiber;
  try {
    return renderWithHooks(
      current,
      workInProgress,
      TransitionAwareHostComponent,
      null,
      null,
      lanes,
    );
  } finally {
    currentlyRenderingFiber = component;
  }
}

export function TransitionAwareHostComponent(): TransitionStatus {
  const [maybeThenable] = useState<any>(undefined);
  let nextState;
  if (typeof maybeThenable.then === 'function') {
    const thenable: Thenable<TransitionStatus> = maybeThenable as any;
    nextState = useThenable(thenable);
  } else {
    const status: TransitionStatus = maybeThenable;
    nextState = status;
  }

  // The "reset state" is an object. If it changes, that means something
  // requested that we reset the form.
  const [nextResetState] = useState<mixed>(undefined);
  const prevResetState =
    currentHook !== null ? currentHook.memoizedState : null;
  if (prevResetState !== nextResetState) {
    // Schedule a form reset
    currentlyRenderingFiber.flags |= FormReset;
  }

  return nextState;
}

// If a component suspended, these are what it waits for, and what it used before.
export function getThenablesUsedBeforeThrow(): Array<Thenable<any>> {
  return thenableState !== null
    ? getThenablesFromState(thenableState).slice()
    : [];
}

// A component that already suspended has to wait for the last of these. So it waits
// before it's called again. It then uses the same ones in the same order.
export function waitForThenables(
  Component: (p: any, arg: any) => any,
  thenables: Array<Thenable<any>>,
): (p: any, arg: any) => any {
  return (props, secondArg) => {
    thenables.forEach(useThenable);
    // So that the component gets the same ones, also if it's called once more.
    thenableIndexCounter = 0;
    return Component(props, secondArg);
  };
}

export function checkDidRenderIdHook(): boolean {
  // This should be called immediately after every renderWithHooks call.
  // Conceptually, it's part of the return value of renderWithHooks; it's only a
  // separate function to avoid using an array tuple.
  const didRenderIdHook = localIdCounter !== 0;
  localIdCounter = 0;
  return didRenderIdHook;
}

export function bailoutHooks(current: Fiber, workInProgress: Fiber): void {
  workInProgress.updateQueue = current.updateQueue;
  // The state didn't change, but the dependencies of effects or memos can be new.
  // These effects won't run, so if we kept their dependencies, the next render
  // would skip them as well.
  let hook: Hook | null = workInProgress.memoizedState;
  let currentHookToKeep: Hook | null = current.memoizedState;
  while (hook !== null && currentHookToKeep !== null) {
    hook.memoizedState = currentHookToKeep.memoizedState;
    hook = hook.next;
    currentHookToKeep = currentHookToKeep.next;
  }
  // TODO: Don't need to reset the flags here, because they're reset in the
  // complete phase (bubbleProperties).
  if (__DEV__ && (workInProgress.mode & StrictEffectsMode) !== NoMode) {
    workInProgress.flags &= ~(
      MountPassiveDevEffect |
      MountLayoutDevEffect |
      PassiveEffect |
      UpdateEffect
    );
  } else {
    workInProgress.flags &= ~(PassiveEffect | UpdateEffect);
  }
}

// Called if something without hooks reads contexts next, or nothing does.
export function forgetRenderedComponent(): void {
  currentlyRenderingFiber = null as any;
}

export function resetHooksAfterThrow(): void {
  // This is called immediaetly after a throw. It shouldn't reset the entire
  // module state, because the work loop might decide to replay the component
  // again without rewinding.
  //
  // It should only prevent hooks from being called outside of a component.
  isRendering = false;
}

export function resetHooksOnUnwind(workInProgress: Fiber): void {
  if (didScheduleRenderPhaseUpdate) {
    // There were render phase updates. These are only valid for this render
    // phase, which we are now aborting. Remove the updates from the queues so
    // they do not persist to the next render. Do not remove updates from hooks
    // that weren't processed.
    //
    // Only reset the updates from the queue if it has a clone. If it does
    // not have a clone, that means it wasn't processed, and the updates were
    // scheduled before we entered the render phase.
    let hook: Hook | null = workInProgress.memoizedState;
    while (hook !== null) {
      const queue = hook.queue;
      if (queue !== null) {
        queue.pending = null;
      }
      hook = hook.next;
    }
    didScheduleRenderPhaseUpdate = false;
  }

  renderLanes = NoLanes;
  isRendering = false;

  currentHook = null;
  workInProgressHook = null;

  if (__DEV__) {
    hookTypesDev = null;
    hookTypesUpdateIndexDev = -1;

    currentHookNameInDev = null;
  }

  didScheduleRenderPhaseUpdateDuringThisPass = false;
  localIdCounter = 0;
  thenableIndexCounter = 0;
  thenableState = null;
}

function createHook(): Hook {
  return {
    memoizedState: null,

    baseState: null,
    baseQueue: null,
    queue: null,

    next: null,
  };
}

// Whether the component can have hooks that it didn't have before. That's when it
// has never rendered, or never used a hook that has a state. Hooks that don't, like
// useContext, aren't in the list, and it's valid for a component to only use those.
//
// TODO Warn if no hooks are used at all during mount, then some are used during update.
function isMounting(): boolean {
  const current = currentlyRenderingFiber.alternate;
  return !isRerender && (current === null || current.memoizedState === null);
}

// Called by the first hook of a component without a fiber, or if something may read a context
// for it after it returned, see ReactFiberEarlyRender.
export function createFiberOfComponent(): Fiber {
  return (currentlyRenderingFiber = createFiberForHook(!isRendering));
}

// Returns the hook that an earlier pass of this render already processed, a clone of
// the current one, or a new one.
function getNextHook(): Hook {
  checkIsRendering();
  if (currentlyRenderingFiber === componentWithoutFiber) {
    createFiberOfComponent();
  }
  const current = currentlyRenderingFiber.alternate;
  const nextCurrentHook: null | Hook =
    currentHook !== null
      ? currentHook.next
      : current !== null
        ? current.memoizedState
        : null;
  let hook: null | Hook =
    workInProgressHook === null
      ? currentlyRenderingFiber.memoizedState
      : workInProgressHook.next;

  isReusedHook = hook !== null;
  isNewHook = false;
  if (hook === null) {
    hook = createHook();
    if (nextCurrentHook !== null) {
      hook.memoizedState = nextCurrentHook.memoizedState;
      hook.baseState = nextCurrentHook.baseState;
      hook.baseQueue = nextCurrentHook.baseQueue;
      hook.queue = nextCurrentHook.queue;
    } else if (isMounting()) {
      isNewHook = true;
    } else if (current === null) {
      // It rendered more hooks when it rendered again than it did the first time.
      throw new Error(
        'Update hook called on initial render. This is likely a bug in React. Please file an issue.',
      );
    } else {
      throw new Error('Rendered more hooks than during the previous render.');
    }
    if (workInProgressHook === null) {
      // This is the first hook in the list.
      currentlyRenderingFiber.memoizedState = hook;
    } else {
      // Append to the end of the list.
      workInProgressHook.next = hook;
    }
  }
  currentHook = nextCurrentHook;
  workInProgressHook = hook;
  return hook;
}

function getComponentUpdateQueue(
  workInProgress: Fiber,
): FunctionComponentUpdateQueue {
  let updateQueue: FunctionComponentUpdateQueue | null =
    workInProgress.updateQueue as any;
  if (updateQueue === null) {
    updateQueue = workInProgress.updateQueue = {
      lastEffect: null,
      events: null,
      stores: null,
      memoCache: null,
      propsWithoutRef: null,
    };
  }
  return updateQueue;
}

// Like every other component, one that uses forwardRef gets the same props object if
// only its state or a context changes. This is where the copy without the ref is kept.
export function getPropsWithoutRef(
  current: Fiber | null,
  props: any,
): {[string]: any} {
  if (current !== null && current.memoizedProps === props) {
    const updateQueue: FunctionComponentUpdateQueue | null =
      current.updateQueue as any;
    if (updateQueue !== null && updateQueue.propsWithoutRef !== null) {
      return updateQueue.propsWithoutRef;
    }
  }
  const propsWithoutRef: {[string]: any} = {};
  for (const key in props) {
    // Since `ref` should only appear in props via the JSX transform, we can
    // assume that this is a plain object. So we don't need a
    // hasOwnProperty check.
    if (key !== 'ref') {
      propsWithoutRef[key] = props[key];
    }
  }
  return propsWithoutRef;
}

export function keepPropsWithoutRef(
  workInProgress: Fiber,
  propsWithoutRef: {[string]: any},
): void {
  // Without these, it only renders again if it gets other props.
  if (
    workInProgress.memoizedState !== null ||
    workInProgress.dependencies !== null
  ) {
    getComponentUpdateQueue(workInProgress).propsWithoutRef = propsWithoutRef;
  }
}

function resetFunctionComponentUpdateQueue(
  updateQueue: FunctionComponentUpdateQueue,
): void {
  updateQueue.lastEffect = null;
  updateQueue.events = null;
  updateQueue.stores = null;
  if (updateQueue.memoCache != null) {
    // NOTE: this function intentionally does not reset memoCache data. We reuse updateQueue for the memo
    // cache to avoid increasing the size of fibers that don't need a cache, but we don't want to reset
    // the cache when other properties are reset.
    updateQueue.memoCache.index = 0;
  }
}

function useThenable<T>(thenable: Thenable<T>): T {
  // Track the position of the thenable within this fiber.
  const index = thenableIndexCounter;
  thenableIndexCounter += 1;
  if (thenableState === null) {
    thenableState = createThenableState();
  }
  const result = trackUsedThenable(
    thenableState,
    thenable,
    index,
    __DEV__ ? currentlyRenderingFiber : null,
  );
  // Unlike a context, only the component itself can use it.
  checkIsRendering();
  if (currentlyRenderingFiber === componentWithoutFiber) {
    createFiberOfComponent();
  }

  // When something suspends with `use`, the component is called again, with the
  // hooks of the previous attempt. Hooks that come after the `use` that suspended
  // weren't called yet.
  const nextWorkInProgressHook =
    workInProgressHook === null
      ? currentlyRenderingFiber.memoizedState
      : workInProgressHook.next;
  if (nextWorkInProgressHook === null) {
    isRerender = false;
  }
  return result;
}

function use<T>(usable: Usable<T>): T {
  if (__DEV__) {
    warnIfInsideOfHookInDEV();
  }
  // $FlowFixMe[invalid-compare]
  if (usable !== null && typeof usable === 'object') {
    // $FlowFixMe[method-unbinding]
    if (typeof usable.then === 'function') {
      // This is a thenable.
      const thenable: Thenable<T> = usable as any;
      return useThenable(thenable);
    } else if (usable.$$typeof === REACT_RECOVERABLE_TYPE) {
      // Fiber is the final renderer, so there is no downstream host that
      // needs to recover this subtree. Continue rendering through it.
      return undefined as any;
    } else if (usable.$$typeof === REACT_CONTEXT_TYPE) {
      const context: ReactContext<T> = usable as any;
      return readContext(context);
    }
  }

  // eslint-disable-next-line react-internal/safe-string-coercion
  throw new Error('An unsupported type was passed to use(): ' + String(usable));
}

function useMemoCache(size: number): Array<any> {
  if (__DEV__) {
    warnIfInsideOfHookInDEV();
  }
  checkIsRendering();
  if (currentlyRenderingFiber === componentWithoutFiber) {
    createFiberOfComponent();
  }
  const updateQueue = getComponentUpdateQueue(currentlyRenderingFiber);
  let memoCache = updateQueue.memoCache;
  if (memoCache === null) {
    // It's what it had memoized before this render was interrupted.
    let data = getKeptMemoCache(currentlyRenderingFiber);
    if (data === undefined) {
      // Otherwise clone from the current fiber
      const current: Fiber | null = currentlyRenderingFiber.alternate;
      const currentUpdateQueue: FunctionComponentUpdateQueue | null =
        current !== null ? (current.updateQueue as any) : null;
      const currentMemoCache =
        currentUpdateQueue !== null ? currentUpdateQueue.memoCache : null;
      if (currentMemoCache === null) {
        data = [];
      } else {
        // Clone the memo cache before each render (copy-on-write)
        data = currentMemoCache.data.map(array => array.slice());
      }
    }
    memoCache = updateQueue.memoCache = {data, index: 0 as number};
  }

  let data = memoCache.data[memoCache.index];
  if (data === undefined || (__DEV__ && ignorePreviousDependencies)) {
    data = memoCache.data[memoCache.index] = new Array(size);
    for (let i = 0; i < size; i++) {
      data[i] = REACT_MEMO_CACHE_SENTINEL;
    }
  } else if (data.length !== size) {
    // TODO: consider warning or throwing here
    if (__DEV__) {
      console.error(
        'Expected a constant size argument for each invocation of useMemoCache. ' +
          'The previous cache was allocated with size %s but size %s was requested.',
        data.length,
        size,
      );
    }
  }
  memoCache.index++;
  return data;
}

// In Strict Mode, this calls it twice.
function callInitializer<S>(init: () => S): S {
  const initialState = init();
  if (__DEV__ && shouldDoubleInvokeUserFnsInHooksDEV) {
    setIsStrictModeForDevtools(true);
    try {
      init();
    } finally {
      setIsStrictModeForDevtools(false);
    }
  }
  return initialState;
}

// The dispatch function is bound to the queue, and that knows everything else.
function initializeStateHook(
  hook: Hook,
  initialState: any,
  fiber: Fiber,
  dispatch: any,
): void {
  hook.memoizedState = hook.baseState = initialState;
  const queue: HookQueue<any, any> = (hook.queue = {
    pending: null,
    dispatch: null,
    fiber,
    lastRenderedState: initialState,
    lastRenderId: currentRenderId,
  });
  if (dispatch !== null) {
    queue.dispatch = dispatch.bind(queue);
  }
}

function useReducer<S, I, A>(
  reducer: (S, A) => S,
  initialArg: I,
  init?: I => S,
): [S, Dispatch<A>] {
  if (__DEV__) {
    checkHookInDEV('useReducer');
    return runFunctionsOfHookInDEV(() =>
      useReducerImpl(reducer, initialArg, init),
    );
  }
  return useReducerImpl(reducer, initialArg, init);
}

function useReducerImpl<S, I, A>(
  reducer: (S, A) => S,
  initialArg: I,
  init?: I => S,
): [S, Dispatch<A>] {
  const hook = getNextHook();
  if (isNewHook) {
    initializeStateHook(
      hook,
      init !== undefined
        ? callInitializer(() => init(initialArg))
        : (initialArg as any as S),
      currentlyRenderingFiber,
      dispatchReducerAction,
    );
  }
  return processUpdatesOfHook(hook, reducer);
}

function processUpdatesOfHook<S, A>(
  hook: Hook,
  reducer: (S, A) => S,
): [S, Dispatch<A>] {
  const queue: HookQueue<S, A> | null = hook.queue;

  if (queue === null) {
    throw new Error(
      'Should have a queue. You are likely calling Hooks conditionally, ' +
        'which is not allowed. (https://react.dev/link/invalid-hook-call)',
    );
  }

  // If there are no pending updates, then the memoized state should be the
  // same as the base state. Currently these only diverge in the case of
  // useOptimistic, because useOptimistic accepts a new baseState on
  // every render. We don't need to call markWorkInProgressReceivedUpdate then,
  // because baseState is derived from other reactive values.
  if (!hasUpdates(hook)) {
    hook.memoizedState = hook.baseState;
    return [hook.memoizedState, queue.dispatch as any];
  }

  // If this pass renders again because of an update from the render phase, that update
  // goes on top of what the last one did. It doesn't persist past this render, so it's
  // not added to the current hook.
  const current = isReusedHook ? null : currentHook;
  const prevState: S = hook.memoizedState;
  resetDidReadFromEntangledAsyncAction();
  const newState = applyUpdates<S, A>(
    currentlyRenderingFiber,
    hook,
    current,
    reducer,
    renderLanes,
    __DEV__ && shouldDoubleInvokeUserFnsInHooksDEV,
  );

  // Mark that the fiber performed work, but only if the new state is
  // different from the current state.
  queue.lastRenderedState = newState;
  queue.lastRenderId = currentRenderId;
  if (!is(newState, prevState)) {
    markWorkInProgressReceivedUpdate();
    suspendIfUpdateReadFromEntangledAsyncAction();
  }
  hook.memoizedState = newState;

  return [newState, queue.dispatch as any];
}

function useSyncExternalStore<T>(
  subscribe: (() => void) => () => void,
  getSnapshot: () => T,
  getServerSnapshot?: () => T,
): T {
  if (__DEV__) {
    checkHookInDEV('useSyncExternalStore');
  }
  const hook = getNextHook();
  const fiber = currentlyRenderingFiber;
  const isNew = isNewHook;
  // Read the current snapshot from the store on every render. This breaks the
  // normal rules of React, and only works because store updates are
  // always synchronous.
  let nextSnapshot;
  const isHydrating = getIsHydrating();
  if (isHydrating) {
    if (getServerSnapshot === undefined) {
      throw new Error(
        'Missing getServerSnapshot, which is required for ' +
          'server-rendered content. Will revert to client rendering.',
      );
    }
    nextSnapshot = getServerSnapshot();
    if (__DEV__) {
      if (!didWarnUncachedGetSnapshot) {
        if (nextSnapshot !== getServerSnapshot()) {
          console.error(
            'The result of getServerSnapshot should be cached to avoid an infinite loop',
          );
          didWarnUncachedGetSnapshot = true;
        }
      }
    }
  } else {
    nextSnapshot = getSnapshot();
    if (__DEV__) {
      if (!didWarnUncachedGetSnapshot) {
        const cachedSnapshot = getSnapshot();
        if (!is(nextSnapshot, cachedSnapshot)) {
          console.error(
            'The result of getSnapshot should be cached to avoid an infinite loop',
          );
          didWarnUncachedGetSnapshot = true;
        }
      }
    }
  }
  let snapshotChanged = false;
  if (isNew) {
    hook.memoizedState = nextSnapshot;
    hook.queue = {value: nextSnapshot, getSnapshot} as StoreSnapshot<T>;
  } else {
    snapshotChanged = !is((currentHook || hook).memoizedState, nextSnapshot);
    if (snapshotChanged) {
      hook.memoizedState = nextSnapshot;
      markWorkInProgressReceivedUpdate();
    }
  }
  const inst: StoreSnapshot<T> = hook.queue;

  // Schedule an effect to subscribe to the store. Usually that's the same as before. Many
  // components can read a store, so this doesn't create it again then.
  const nextCurrentHook = currentHook !== null ? currentHook.next : null;
  const previousEffect: Effect | null =
    nextCurrentHook !== null ? (nextCurrentHook.memoizedState as any) : null;
  if (
    previousEffect !== null &&
    previousEffect.deps !== null &&
    previousEffect.deps !== undefined &&
    previousEffect.deps[0] === subscribe
  ) {
    pushPassiveEffect(previousEffect.create, previousEffect.deps);
  } else {
    pushPassiveEffect(
      subscribeToStore.bind(null, getPermanentFiber(fiber), inst, subscribe),
      [subscribe],
    );
  }

  // Whenever getSnapshot or subscribe changes, we need to check in the
  // commit phase if there was an interleaved mutation. In concurrent mode
  // this can happen all the time, but even in synchronous mode, an earlier
  // effect may have mutated the store.
  const storeChanged =
    inst.getSnapshot !== getSnapshot ||
    snapshotChanged ||
    // Check if the subscribe function changed. We can save some memory by
    // checking whether we scheduled a subscription effect above.
    (workInProgressHook !== null &&
      (workInProgressHook.memoizedState.tag & HookHasEffect) !== HookNoFlags);

  // Even if nothing changed during this render, we push the effect so it is
  // always in the effect list. That way it re-runs whenever the passive
  // effects are reconnected, like when a hidden Activity tree is shown again.
  // While the tree was hidden we were not subscribed to the store, so
  // mutations during that window notified nobody, and if the reveal didn't
  // re-render this component (or rendered before the mutation), nothing
  // would ever detect them. When nothing changed, the effect is pushed
  // without the HasEffect tag so a regular commit skips it.
  //
  // Many components can read a store. So this has what was rendered in the fields of the
  // effect, instead of a function that has it.
  pushSimpleEffect(
    storeChanged
      ? HookHasEffect | HookPassive | HookStore
      : HookPassive | HookStore,
    inst as any,
    getSnapshot as any,
    nextSnapshot as any,
  );

  if (storeChanged) {
    fiber.flags |= PassiveEffect;
  }

  // Unless we're rendering a blocking lane, schedule a consistency check.
  // Right before committing, we will walk the tree and check if any of the
  // stores were mutated. That's also for a component that read the same as before: this
  // render can be paused and continue after the store changed.
  const root: FiberRoot | null = getWorkInProgressRoot();

  if (root === null) {
    throw new Error(
      'Expected a work-in-progress root. This is a bug in React. Please file an issue.',
    );
  }

  if (
    !isHydrating &&
    // If a hidden tree appears, its lanes include the ones that it skipped before. Those
    // can be blocking, but this render can still be paused. And what mounts next to
    // something that suspends is kept until later, also if it's called again before that.
    (currentHook === null ||
      !includesBlockingLane(getWorkInProgressRootRenderLanes()))
  ) {
    pushStoreConsistencyCheck(fiber, getSnapshot, nextSnapshot);
  }

  return nextSnapshot;
}

function pushStoreConsistencyCheck<T>(
  fiber: Fiber,
  getSnapshot: () => T,
  renderedSnapshot: T,
): void {
  fiber.flags |= StoreConsistency;
  markDidReadStore();
  const check: StoreSnapshot<T> = {
    getSnapshot,
    value: renderedSnapshot,
  };
  const updateQueue = getComponentUpdateQueue(currentlyRenderingFiber);
  if (updateQueue.stores === null) {
    updateQueue.stores = [check];
  } else {
    updateQueue.stores.push(check);
  }
}

export function updateStoreInstance(finishedWork: Fiber, effect: Effect): void {
  const inst: StoreSnapshot<mixed> = effect.inst as any;
  // These are updated in the passive phase
  inst.value = effect.deps;
  inst.getSnapshot = effect.create;

  // Something may have been mutated in between render and commit. This could
  // have been in an event that fired before the passive effects, or it could
  // have been in a layout effect. In that case, we would have used the old
  // snapshot and getSnapshot values to bail out. We need to check one more
  // time. This effect also re-runs when a hidden Activity tree is revealed.
  if (checkIfSnapshotChanged(inst)) {
    // Force a re-render.
    // We intentionally don't log update times and stacks here because this
    // was not an external trigger but rather an internal one.
    forceStoreRerender(getPermanentFiber(finishedWork));
  }
}

function subscribeToStore<T>(
  fiber: Fiber,
  inst: StoreSnapshot<T>,
  subscribe: (() => void) => () => void,
): any {
  const handleStoreChange = () => {
    // The store changed. Check if the snapshot changed since the last time we
    // read from the store.
    if (checkIfSnapshotChanged(inst)) {
      // Force a re-render.
      startUpdateTimerByLane(SyncLane, 'updateSyncExternalStore()', fiber);
      forceStoreRerender(fiber);
    }
  };
  // Subscribe to the store and return a clean-up function.
  return subscribe(handleStoreChange);
}

function forceStoreRerender(fiber: Fiber) {
  const root = enqueueConcurrentRenderForLane(fiber, SyncLane);
  if (root !== null) {
    scheduleUpdateOnFiber(root, fiber, SyncLane);
  }
}

function useState<S>(
  initialState: (() => S) | S,
): [S, Dispatch<BasicStateAction<S>>] {
  if (__DEV__) {
    checkHookInDEV('useState');
    return runFunctionsOfHookInDEV(() => useStateImpl(initialState));
  }
  return useStateImpl(initialState);
}

function useStateImpl<S>(
  initialState: (() => S) | S,
): [S, Dispatch<BasicStateAction<S>>] {
  const hook = getNextHook();
  if (isNewHook) {
    initializeStateHook(
      hook,
      typeof initialState === 'function'
        ? // $FlowFixMe[incompatible-use]: Flow doesn't like mixed types
          callInitializer(initialState as any)
        : initialState,
      currentlyRenderingFiber,
      dispatchSetState,
    );
  }
  return processUpdatesOfHook(hook, basicStateReducer as any);
}

function useOptimistic<S, A>(
  passthrough: S,
  reducer: ?(S, A) => S,
): [S, (A) => void] {
  if (__DEV__) {
    checkHookInDEV('useOptimistic');
  }
  const hook = getNextHook();
  if (isNewHook) {
    // This is different than the normal setState function.
    initializeStateHook(
      hook,
      passthrough,
      currentlyRenderingFiber,
      dispatchOptimisticSetState,
    );
  }
  // Optimistic updates are always rebased on top of the latest value passed in
  // as an argument. It's called a passthrough because if there are no pending
  // updates, it will be returned as-is.
  //
  // Reset the base state to the passthrough. Future updates will be applied
  // on top of this.
  hook.baseState = passthrough;

  // Unlike useState, useOptimistic doesn't support render phase updates.
  // Also unlike useState, we need to replay all pending updates again in case
  // the passthrough value changed. So a rerender does the same as an update.
  return processUpdatesOfHook(
    hook,
    // If a reducer is not provided, default to the same one used by useState.
    typeof reducer === 'function' ? reducer : (basicStateReducer as any),
  );
}

// useActionState actions run sequentially, because each action receives the
// previous state as an argument. We store pending actions on a queue.
type ActionStateQueue<S, P> = {
  // This is the most recent state returned from an action. It's updated as
  // soon as the action finishes running.
  state: Awaited<S>,
  // A stable dispatch method, passed to the user.
  dispatch: Dispatch<P>,
  // This is the most recent action function that was rendered. It's updated
  // during the commit phase.
  // If it's null, it means the action queue errored and subsequent actions
  // should not run.
  action: ((Awaited<S>, P) => S) | null,
  // This is a circular linked list of pending action payloads. It incudes the
  // action that is currently running.
  pending: ActionStateQueueNode<S, P> | null,
};

type ActionStateQueueNode<S, P> = {
  payload: P,
  // This is the action implementation at the time it was dispatched.
  action: (Awaited<S>, P) => S,
  // This is never null because it's part of a circular linked list.
  next: ActionStateQueueNode<S, P>,

  // The lane of the transition that the action was dispatched in, or NoLane if
  // it wasn't part of one. We use this to restore the transition context when
  // the queued action is run.
  transitionLane: Lane,

  // Implements the Thenable interface. We use it to suspend until the action
  // finishes.
  then: (listener: () => void) => void,
  status: 'pending' | 'rejected' | 'fulfilled',
  value: any,
  reason: any,
  listeners: Array<() => void>,
};

function dispatchActionState<S, P>(
  fiber: Fiber,
  actionQueue: ActionStateQueue<S, P>,
  setPendingState: boolean => void,
  setState: Dispatch<ActionStateQueueNode<S, P>>,
  payload: P,
): void {
  if (isRenderPhaseUpdate(fiber)) {
    throw new Error('Cannot update action state while rendering.');
  }

  const currentAction = actionQueue.action;
  if (currentAction === null) {
    // An earlier action errored. Subsequent actions should not run.
    return;
  }

  // Check if we're inside a transition. If so, we'll need to restore the
  // transition context when the action is run.
  const prevTransition = ReactSharedInternals.T;
  const actionNode: ActionStateQueueNode<S, P> = {
    payload,
    action: currentAction,
    next: null as any, // circular
    transitionLane:
      prevTransition !== null ? requestTransitionLane(prevTransition) : NoLane,

    status: 'pending',
    value: null,
    reason: null,
    listeners: [],
    then(listener) {
      // We know the only thing that subscribes to these promises is `use` so
      // this implementation is simpler than a generic thenable. E.g. we don't
      // bother to check if the thenable is still pending because `use` already
      // does that.
      actionNode.listeners.push(listener);
    },
  };

  if (prevTransition !== null) {
    // Optimistically update the pending state, similar to useTransition.
    // This will be reverted automatically when all actions are finished.
    setPendingState(true);
  }
  // `actionNode` is a thenable that resolves to the return value of the action.
  setState(actionNode);

  const last = actionQueue.pending;
  if (last === null) {
    // There are no pending actions; this is the first one. We can run
    // it immediately.
    actionNode.next = actionQueue.pending = actionNode;
    runActionStateAction(actionQueue, actionNode);
  } else {
    // There's already an action running. Add to the queue.
    if (prevTransition !== null) {
      // The transition is waiting for this action, even though it's not
      // running yet.
      entangleAsyncAction(prevTransition, actionNode as any);
    }
    const first = last.next;
    actionNode.next = first;
    actionQueue.pending = last.next = actionNode;
  }
}

function runInTransition(
  run: (transition: Transition) => void,
  // It's null if this continues an earlier transition.
  options: StartTransitionOptions | void | null,
): void {
  const prevTransition = ReactSharedInternals.T;
  const currentTransition: Transition = {} as any;
  currentTransition.types =
    prevTransition !== null
      ? // If we're a nested transition, we should use the same set as the parent
        // since we're conceptually always joined into the same entangled transition.
        // In practice, this only matters if we add transition types in the inner
        // without setting state. In that case, the inner transition can finish
        // without waiting for the outer.
        prevTransition.types
      : null;
  if (enableGestureTransition) {
    currentTransition.gesture = null;
  }
  if (__DEV__) {
    currentTransition._updatedFibers = new Set();
  }

  ReactSharedInternals.T = currentTransition;
  try {
    run(currentTransition);
  } finally {
    if (prevTransition !== null && currentTransition.types !== null) {
      // If we created a new types set in the inner transition, we transfer it to the parent
      // since they should share the same set. They're conceptually entangled.
      if (__DEV__) {
        if (
          prevTransition.types !== null &&
          prevTransition.types !== currentTransition.types
        ) {
          // Just assert that assumption holds that we're not overriding anything.
          console.error(
            'We expected inner Transitions to have transferred the outer types set and ' +
              'that you cannot add to the outer Transition while inside the inner.' +
              'This is a bug in React.',
          );
        }
      }
      prevTransition.types = currentTransition.types;
    }
    ReactSharedInternals.T = prevTransition;

    if (__DEV__) {
      if (prevTransition === null && currentTransition._updatedFibers) {
        const updatedFibersCount = currentTransition._updatedFibers.size;
        currentTransition._updatedFibers.clear();
        if (updatedFibersCount > 10) {
          console.warn(
            'Detected a large number of updates inside startTransition. ' +
              'If this is due to a subscription please re-write it to use React provided hooks. ' +
              'Otherwise concurrent mode guarantees are off the table.',
          );
        }
      }
    }
  }
}

// Tells the rest of React what an action returned, in case it's async.
function callAction(transition: Transition, action: () => mixed): any {
  const returnValue = action();
  const onStartTransitionFinish = ReactSharedInternals.S;
  if (onStartTransitionFinish !== null) {
    onStartTransitionFinish(transition, returnValue);
  }
  return returnValue;
}

function runActionStateAction<S, P>(
  actionQueue: ActionStateQueue<S, P>,
  node: ActionStateQueueNode<S, P>,
) {
  // `node.action` represents the action function at the time it was dispatched.
  // If this action was queued, it might be stale, i.e. it's not necessarily the
  // most current implementation of the action, stored on `actionQueue`. This is
  // intentional. The conceptual model for queued actions is that they are
  // queued in a remote worker; the dispatch happens immediately, only the
  // execution is delayed.
  const action = node.action;
  const payload = node.payload;
  const prevState = actionQueue.state;

  if (node.transitionLane !== NoLane) {
    // The original dispatch was part of a transition. We restore its
    // transition context here.

    runInTransition(currentTransition => {
      try {
        handleActionReturnValue(
          actionQueue,
          node,
          callAction(currentTransition, () => action(prevState, payload)),
        );
      } catch (error) {
        onActionError(actionQueue, node, error);
      }
    }, null);
  } else {
    // The original dispatch was not part of a transition.
    try {
      const returnValue = action(prevState, payload);
      handleActionReturnValue(actionQueue, node, returnValue);
    } catch (error) {
      onActionError(actionQueue, node, error);
    }
  }
}

function handleActionReturnValue<S, P>(
  actionQueue: ActionStateQueue<S, P>,
  node: ActionStateQueueNode<S, P>,
  returnValue: mixed,
) {
  if (
    returnValue !== null &&
    typeof returnValue === 'object' &&
    // $FlowFixMe[method-unbinding]
    typeof returnValue.then === 'function'
  ) {
    const thenable = returnValue as any as Thenable<Awaited<S>>;
    if (__DEV__) {
      // Keep track of the number of async transitions still running so we can warn.
      ReactSharedInternals.asyncTransitions++;
      thenable.then(releaseAsyncTransition, releaseAsyncTransition);
    }
    // Attach a listener to read the return state of the action. As soon as
    // this resolves, we can run the next action in the sequence.
    thenable.then(
      (nextState: Awaited<S>) => {
        onActionSuccess(actionQueue, node, nextState);
      },
      (error: mixed) => onActionError(actionQueue, node, error),
    );

    if (__DEV__) {
      if (node.transitionLane === NoLane) {
        console.error(
          'An async function with useActionState was called outside of a transition. ' +
            'This is likely not what you intended (for example, isPending will not update ' +
            'correctly). Either call the returned function inside startTransition, or pass it ' +
            'to an `action` or `formAction` prop.',
        );
      }
    }
  } else {
    const nextState = returnValue as any as Awaited<S>;
    onActionSuccess(actionQueue, node, nextState);
  }
}

function onActionSuccess<S, P>(
  actionQueue: ActionStateQueue<S, P>,
  actionNode: ActionStateQueueNode<S, P>,
  nextState: Awaited<S>,
) {
  // The action finished running.
  actionNode.status = 'fulfilled';
  actionNode.value = nextState;
  notifyActionListeners(actionNode);

  actionQueue.state = nextState;

  // Pop the action from the queue and run the next pending action, if there
  // are any.
  const last = actionQueue.pending;
  if (last !== null) {
    const first = last.next;
    if (first === last) {
      // This was the last action in the queue.
      actionQueue.pending = null;
    } else {
      // Remove the first node from the circular queue.
      const next = first.next;
      last.next = next;

      // Run the next action.
      if (next.transitionLane !== NoLane) {
        runQueuedAction(
          next.transitionLane,
          runActionStateAction,
          actionQueue,
          next,
        );
      } else {
        runActionStateAction(actionQueue, next);
      }
    }
  }
}

function onActionError<S, P>(
  actionQueue: ActionStateQueue<S, P>,
  actionNode: ActionStateQueueNode<S, P>,
  error: mixed,
) {
  // Mark all the following actions as rejected.
  const last = actionQueue.pending;
  actionQueue.pending = null;
  if (last !== null) {
    const first = last.next;
    do {
      actionNode.status = 'rejected';
      actionNode.reason = error;
      notifyActionListeners(actionNode);
      actionNode = actionNode.next;
    } while (actionNode !== first);
  }

  // Prevent subsequent actions from being dispatched.
  actionQueue.action = null;
}

function notifyActionListeners<S, P>(actionNode: ActionStateQueueNode<S, P>) {
  // Notify React that the action has finished.
  const listeners = actionNode.listeners;
  for (let i = 0; i < listeners.length; i++) {
    // This is always a React internal listener, so we don't need to worry
    // about it throwing.
    const listener = listeners[i];
    listener();
  }
}

function useFormStateInDEV<S, P>(
  action: (Awaited<S>, P) => S,
  initialState: Awaited<S>,
  permalink?: string,
): [Awaited<S>, (P) => void, boolean] {
  checkHookInDEV('useFormState');
  if (!isCallingFunctionOfHookInDEV) {
    warnOnUseFormStateInDev();
  }
  return useActionStateImpl(action, initialState);
}

function useActionState<S, P>(
  action: (Awaited<S>, P) => S,
  initialState: Awaited<S>,
  permalink?: string,
): [Awaited<S>, (P) => void, boolean] {
  if (__DEV__) {
    checkHookInDEV('useActionState');
  }
  return useActionStateImpl(action, initialState);
}

/** @noinline */
function useActionStateImpl<S, P>(
  action: (Awaited<S>, P) => S,
  initialStateProp: Awaited<S>,
): [Awaited<S>, (P) => void, boolean] {
  // State hook. The state is stored in a thenable which is then unwrapped by
  // the `use` algorithm during render.
  const stateHook = getNextHook();
  const fiber = currentlyRenderingFiber;
  if (isNewHook) {
    let initialState: Awaited<S> = initialStateProp;
    if (getIsHydrating()) {
      const root: FiberRoot = getWorkInProgressRoot() as any;
      const ssrFormState = root.formState;
      // If a formState option was passed to the root, there are form state
      // markers that we need to hydrate. These indicate whether the form state
      // matches this hook instance.
      if (ssrFormState !== null) {
        const isMatching =
          hydration.tryToClaimNextHydratableFormMarkerInstance(fiber);
        if (isMatching) {
          initialState = ssrFormState[0];
        }
      }
    }
    initializeStateHook(stateHook, initialState, fiber, dispatchSetState);
  }
  // Unlike useState, useActionState doesn't support render phase updates. So a
  // rerender does the same as an update.
  const [actionResult, setState] = processUpdatesOfHook<S | Thenable<S>, any>(
    stateHook,
    basicStateReducer,
  );

  // Pending state. This is used to store the pending state of the action.
  // Tracked optimistically, like a transition pending state.
  const pendingStateHook = getNextHook();
  if (isNewHook) {
    initializeStateHook(pendingStateHook, false, fiber, dispatchPendingState);
  }
  const [isPending, setPendingState] = processUpdatesOfHook<boolean, any>(
    pendingStateHook,
    basicStateReducer,
  );

  // This will suspend until the action finishes.
  let state: Awaited<S>;
  if (
    // While it mounts, this is what was passed to it.
    currentHook !== null &&
    typeof actionResult === 'object' &&
    // $FlowFixMe[invalid-compare]
    actionResult !== null &&
    // $FlowFixMe[method-unbinding]
    typeof actionResult.then === 'function'
  ) {
    try {
      state = useThenable(actionResult as any as Thenable<Awaited<S>>);
    } catch (x) {
      if (x === SuspenseException) {
        // If we Suspend here, mark this separately so that we can track this
        // as an Action in Profiling tools.
        throw SuspenseActionException;
      } else {
        throw x;
      }
    }
  } else {
    state = actionResult as any;
  }

  // Action queue hook. This is used to queue pending actions. The queue is
  // shared between all instances of the hook. Similar to a regular state queue,
  // but different because the actions are run sequentially, and they run in
  // an event instead of during render.
  const actionQueueHook = getNextHook();
  if (isNewHook) {
    const newActionQueue: ActionStateQueue<S, P> = {
      state,
      dispatch: null as any, // circular
      action,
      pending: null,
    };
    newActionQueue.dispatch = (dispatchActionState as any).bind(
      null,
      fiber,
      newActionQueue,
      setPendingState,
      setState,
    );
    actionQueueHook.queue = newActionQueue;
  }
  const actionQueue: ActionStateQueue<S, P> = actionQueueHook.queue;

  if (currentHook === null) {
    // Stash the action function on the memoized state of the hook. We'll use this
    // to detect when the action function changes so we can update it in
    // an effect. If this is a rerender, it may have changed since the last one.
    actionQueueHook.memoizedState = action;
    actionQueue.action = action;
  } else if (action !== actionQueueHook.memoizedState) {
    // A new action was passed. Update it in an effect.
    fiber.flags |= PassiveEffect;
    pushSimpleEffect(
      HookHasEffect | HookPassive,
      createEffectInstance(),
      actionStateActionEffect.bind(null, actionQueue, action),
      null,
    );
  }

  return [state, actionQueue.dispatch, isPending];
}

function actionStateActionEffect<S, P>(
  actionQueue: ActionStateQueue<S, P>,
  action: (Awaited<S>, P) => S,
): void {
  actionQueue.action = action;
}

function pushSimpleEffect(
  tag: HookFlags,
  inst: EffectInstance,
  create: () => (() => void) | void,
  deps: Array<mixed> | void | null,
): Effect {
  const effect: Effect = {
    tag,
    create,
    deps,
    inst,
    // Circular
    next: null as any,
  };
  const updateQueue = getComponentUpdateQueue(currentlyRenderingFiber);
  const lastEffect = updateQueue.lastEffect;
  if (lastEffect === null) {
    effect.next = effect;
  } else {
    effect.next = lastEffect.next;
    lastEffect.next = effect;
  }
  updateQueue.lastEffect = effect;
  return effect;
}

function createEffectInstance(): EffectInstance {
  return {destroy: undefined};
}

function useRef<T>(initialValue: T): {current: T} {
  if (__DEV__) {
    checkHookInDEV('useRef');
  }
  const hook = getNextHook();
  if (isNewHook) {
    hook.memoizedState = {current: initialValue};
  }
  return hook.memoizedState;
}

function pushEffectOfHook(
  fiberFlags: Flags,
  mountFlagsInDEV: Flags,
  hookFlags: HookFlags,
  create: () => (() => void) | void,
  deps: Array<mixed> | void | null,
): void {
  const hook = getNextHook();
  const nextDeps = deps === undefined ? null : deps;
  let inst;
  if (isNewHook) {
    inst = createEffectInstance();
    if (
      __DEV__ &&
      (currentlyRenderingFiber.mode & StrictEffectsMode) !== NoMode
    ) {
      currentlyRenderingFiber.flags |= mountFlagsInDEV;
    }
  } else {
    inst = (hook.memoizedState as Effect).inst;
  }

  // currentHook is null when rerendering after a render phase state update.
  if (
    currentHook === null ||
    nextDeps === null ||
    !areHookInputsEqual(nextDeps, currentHook.memoizedState.deps)
  ) {
    currentlyRenderingFiber.flags |= fiberFlags;
    hookFlags |= HookHasEffect;
  }

  hook.memoizedState = pushSimpleEffect(hookFlags, inst, create, nextDeps);
}

function pushPassiveEffect(
  create: () => (() => void) | void,
  deps: Array<mixed> | void | null,
): void {
  pushEffectOfHook(
    PassiveEffect | PassiveStaticEffect,
    MountPassiveDevEffect,
    HookPassive,
    create,
    deps,
  );
}

function useEffect(
  create: () => (() => void) | void,
  deps: Array<mixed> | void | null,
): void {
  if (__DEV__) {
    checkHookInDEV('useEffect', deps);
  }
  pushPassiveEffect(create, deps);
}

function useEffectEvent<Args, Return, F: (...Array<Args>) => Return>(
  callback: F,
): F {
  if (__DEV__) {
    checkHookInDEV('useEffectEvent');
  }
  const hook = getNextHook();
  if (isNewHook) {
    hook.memoizedState = {impl: callback};
  } else {
    // The commit phase changes it.
    currentlyRenderingFiber.flags |= UpdateEffect;
    const payload = {ref: hook.memoizedState, nextImpl: callback};
    const updateQueue = getComponentUpdateQueue(currentlyRenderingFiber);
    if (updateQueue.events === null) {
      updateQueue.events = [payload];
    } else {
      updateQueue.events.push(payload);
    }
  }
  const ref = hook.memoizedState;
  // $FlowFixMe[incompatible-type]
  return function eventFn() {
    if (isInvalidExecutionContextForEventFunction()) {
      throw new Error(
        "A function wrapped in useEffectEvent can't be called during rendering.",
      );
    }
    return ref.impl.apply(undefined, arguments);
  };
}

function useInsertionEffect(
  create: () => (() => void) | void,
  deps: Array<mixed> | void | null,
): void {
  if (__DEV__) {
    checkHookInDEV('useInsertionEffect', deps);
  }
  pushEffectOfHook(UpdateEffect, NoFlags, HookInsertion, create, deps);
}

function pushLayoutEffect(
  create: () => (() => void) | void,
  deps: Array<mixed> | void | null,
): void {
  pushEffectOfHook(
    UpdateEffect | LayoutStaticEffect,
    MountLayoutDevEffect,
    HookLayout,
    create,
    deps,
  );
}

function useLayoutEffect(
  create: () => (() => void) | void,
  deps: Array<mixed> | void | null,
): void {
  if (__DEV__) {
    checkHookInDEV('useLayoutEffect', deps);
  }
  pushLayoutEffect(create, deps);
}

function imperativeHandleEffect<T>(
  create: () => T,
  ref: {current: T | null} | ((inst: T | null) => mixed) | null | void,
): void | (() => void) {
  if (typeof ref === 'function') {
    const refCallback = ref;
    const inst = create();
    const refCleanup = refCallback(inst);
    return () => {
      if (typeof refCleanup === 'function') {
        // $FlowFixMe[incompatible-use] we need to assume no parameters
        refCleanup();
      } else {
        refCallback(null);
      }
    };
  } else if (ref !== null && ref !== undefined) {
    const refObject = ref;
    if (__DEV__) {
      if (!hasOwn(refObject, 'current')) {
        console.error(
          'Expected useImperativeHandle() first argument to either be a ' +
            'ref callback or React.createRef() object. Instead received: %s.',
          'an object with keys {' + Object.keys(refObject).join(', ') + '}',
        );
      }
    }
    const inst = create();
    refObject.current = inst;
    return () => {
      refObject.current = null;
    };
  }
}

function useImperativeHandle<T>(
  ref: {current: T | null} | ((inst: T | null) => mixed) | null | void,
  create: () => T,
  deps: Array<mixed> | void | null,
): void {
  if (__DEV__) {
    checkHookInDEV('useImperativeHandle', deps);
    if (typeof create !== 'function') {
      console.error(
        'Expected useImperativeHandle() second argument to be a function ' +
          'that creates a handle. Instead received: %s.',
        // $FlowFixMe[invalid-compare]
        create !== null ? typeof create : 'null',
      );
    }
  }

  // TODO: If deps are provided, should we skip comparing the ref itself?
  pushLayoutEffect(
    imperativeHandleEffect.bind(null, create, ref),
    deps !== null && deps !== undefined ? deps.concat([ref]) : null,
  );
}

function useDebugValue<T>(value: T, formatterFn: ?(value: T) => mixed): void {
  // This hook is normally a no-op.
  // The react-debug-hooks package injects its own implementation
  // so that e.g. DevTools can display custom hook values.
  if (__DEV__) {
    checkHookInDEV('useDebugValue');
  }
  checkIsRendering();
}

function useCallback<T>(callback: T, deps: Array<mixed> | void | null): T {
  if (__DEV__) {
    checkHookInDEV('useCallback', deps);
  }
  return memoize(null, callback, deps);
}

function useMemo<T>(create: () => T, deps: Array<mixed> | void | null): T {
  if (__DEV__) {
    checkHookInDEV('useMemo', deps);
    return runFunctionsOfHookInDEV(() => memoize(create, undefined, deps));
  }
  return memoize(create, undefined, deps);
}

function memoize<T>(
  create: (() => T) | null,
  value: any,
  deps: Array<mixed> | void | null,
): T {
  const hook = getNextHook();
  const nextDeps = deps === undefined ? null : deps;
  const prevState = hook.memoizedState;
  if (
    !isNewHook &&
    nextDeps !== null &&
    areHookInputsEqual(nextDeps, prevState[1])
  ) {
    return prevState[0];
  }
  const nextValue = create !== null ? callInitializer(create) : value;
  hook.memoizedState = [nextValue, nextDeps];
  return nextValue;
}

function useDeferredValue<T>(value: T, initialValue?: T): T {
  if (__DEV__) {
    checkHookInDEV('useDeferredValue');
  }
  const hook = getNextHook();
  if (currentHook === null) {
    return mountDeferredValueImpl(hook, value, initialValue);
  }
  const prevState: DeferredValueState<T> = currentHook.memoizedState;
  return updateDeferredValueImpl(
    hook,
    prevState.value,
    prevState.isInitial,
    value,
    initialValue,
  );
}

function isRenderingDeferredWork(): boolean {
  if (!includesSomeLane(renderLanes, DeferredLane)) {
    // None of the render lanes are deferred lanes.
    return false;
  }
  // At least one of the render lanes are deferred lanes. However, if the
  // current render is also batched together with an update, then we can't
  // say that the render is wholly the result of deferred work. We can check
  // this by checking if the root render lanes contain any "update" lanes, i.e.
  // lanes that are only assigned to updates, like setState.
  const rootRenderLanes = getWorkInProgressRootRenderLanes();
  return !includesSomeLane(rootRenderLanes, UpdateLanes);
}

function mountDeferredValueImpl<T>(hook: Hook, value: T, initialValue?: T): T {
  if (
    // When `initialValue` is provided, we defer the initial render even if the
    // current render is not synchronous.
    initialValue !== undefined &&
    !is(value, initialValue) &&
    // However, to avoid waterfalls, we do not defer if this render
    // was itself spawned by an earlier useDeferredValue. Check if DeferredLane
    // is part of the render lanes.
    !isRenderingDeferredWork()
  ) {
    // Render with the initial value
    const initialState: DeferredValueState<T> = {
      value: initialValue,
      isInitial: true,
    };
    hook.memoizedState = initialState;

    // Schedule a deferred render to switch to the final value.
    const deferredLane = requestDeferredLane();
    currentlyRenderingFiber.lanes = mergeLanes(
      currentlyRenderingFiber.lanes,
      deferredLane,
    );
    markSkippedUpdateLanes(deferredLane);

    return initialValue;
  } else {
    const nextState: DeferredValueState<T> = {value, isInitial: false};
    hook.memoizedState = nextState;
    return value;
  }
}

type DeferredValueState<T> = {
  value: T,
  isInitial: boolean,
};

function updateDeferredValueImpl<T>(
  hook: Hook,
  prevValue: T,
  prevIsInitial: boolean,
  value: T,
  initialValue?: T,
): T {
  // Unlike `useState`, the `initialValue` option to `useDeferredValue` is
  // reactive: if the hook re-renders with a different initial value before
  // the final value commits, React should update to the new initial value.
  if (prevIsInitial) {
    if (is(value, prevValue)) {
      // The value matches the initial value that's already shown, so we're
      // now showing the final value. Leave the initial state for good, even
      // if no initialValue was passed this time.
      const nextState: DeferredValueState<T> = {value, isInitial: false};
      hook.memoizedState = nextState;
      return value;
    }
    if (initialValue !== undefined) {
      const resultValue = mountDeferredValueImpl(hook, value, initialValue);
      if (!is(resultValue, prevValue)) {
        markWorkInProgressReceivedUpdate();
      }
      return resultValue;
    }
  }

  if (is(value, prevValue)) {
    // The incoming value is referentially identical to the currently rendered
    // value, so we can bail out quickly.
    return value;
  } else {
    // Received a new value that's different from the current value.

    // Check if we're inside a hidden tree
    if (isCurrentTreeHidden()) {
      // Revealing a prerendered tree is considered the same as mounting new
      // one, so we reuse the "mount" path in this case.
      const resultValue = mountDeferredValueImpl(hook, value, initialValue);
      // Unlike during an actual mount, we need to mark this as an update if
      // the value changed.
      if (!is(resultValue, prevValue)) {
        markWorkInProgressReceivedUpdate();
      }
      return resultValue;
    }

    const shouldDeferValue =
      !includesOnlyNonUrgentLanes(renderLanes) && !isRenderingDeferredWork();
    if (shouldDeferValue) {
      // This is an urgent update. Since the value has changed, keep using the
      // previous value and spawn a deferred render to update it later.

      // Schedule a deferred render
      const deferredLane = requestDeferredLane();
      currentlyRenderingFiber.lanes = mergeLanes(
        currentlyRenderingFiber.lanes,
        deferredLane,
      );
      markSkippedUpdateLanes(deferredLane);

      // Reuse the previous value. We do not need to mark this as an update,
      // because we did not render a new value.
      return prevValue;
    } else {
      // This is not an urgent update, so we can use the latest value regardless
      // of what it is. No need to defer it.

      // Mark this as an update to prevent the fiber from bailing out.
      markWorkInProgressReceivedUpdate();
      const nextState: DeferredValueState<T> = {value, isInitial: false};
      hook.memoizedState = nextState;
      return value;
    }
  }
}

function releaseAsyncTransition() {
  if (__DEV__) {
    ReactSharedInternals.asyncTransitions--;
  }
}

function startTransition<S>(
  queue: HookQueue<S | Thenable<S>, BasicStateAction<S | Thenable<S>>>,
  pendingState: S,
  finishedState: S,
  callback: () => mixed,
  options?: StartTransitionOptions,
): void {
  const previousPriority = getCurrentUpdatePriority();
  setCurrentUpdatePriority(
    higherEventPriority(previousPriority, ContinuousEventPriority),
  );

  runInTransition(currentTransition => {
    // We don't really need to use an optimistic update here, because we
    // schedule a second "revert" update below (which we use to suspend the
    // transition until the async action scope has finished). But we'll use an
    // optimistic update anyway to make it less likely the behavior accidentally
    // diverges; for example, both an optimistic update and this one should
    // share the same lane.
    // If this continues an action that is running, it's pending already.
    const isContinuation = enterActionOfQueue(queue);
    if (!isContinuation) {
      dispatchOptimisticUpdate(queue, false, pendingState);
    }

    try {
      const returnValue = callAction(currentTransition, callback);

      // Check if we're inside an async action scope. If so, we'll entangle
      // this new action with the existing scope.
      //
      // If we're not already inside an async action scope, and this action is
      // async, then we'll create a new async scope.
      //
      // In the async case, the resulting render will suspend until the async
      // action scope has finished.
      if (
        returnValue !== null &&
        typeof returnValue === 'object' &&
        typeof returnValue.then === 'function'
      ) {
        const thenable = returnValue as any as Thenable<mixed>;
        if (__DEV__) {
          // Keep track of the number of async transitions still running so we can warn.
          ReactSharedInternals.asyncTransitions++;
          thenable.then(releaseAsyncTransition, releaseAsyncTransition);
        }
        // Create a thenable that resolves to `finishedState` once the async
        // action has completed.
        const thenableForFinishedState = chainThenableValue(
          thenable,
          finishedState,
        );
        dispatchSetStateInternal(
          queue,
          thenableForFinishedState as any,
          requestUpdateLane(queue.fiber),
        );
      } else if (!isContinuation) {
        // The action that this continues sets this state when it has finished. If
        // it fails, that has to be the last update, or else the error is lost.
        dispatchSetStateInternal(
          queue,
          finishedState,
          requestUpdateLane(queue.fiber),
        );
      }
    } catch (error) {
      // This is a trick to get the `useTransition` hook to rethrow the error.
      // When it unwraps the thenable with the `use` algorithm, the error
      // will be thrown.
      const rejectedThenable: RejectedThenable<S> = {
        then() {},
        status: 'rejected',
        reason: error,
      };
      dispatchSetStateInternal(
        queue,
        rejectedThenable,
        requestUpdateLane(queue.fiber),
      );
    } finally {
      if (isContinuation) {
        exitActionOfQueue();
      }
      setCurrentUpdatePriority(previousPriority);
    }
  }, options);
}

const noop = () => {};

export function startHostTransition<F>(
  formFiber: Fiber,
  pendingState: TransitionStatus,
  action: (F => mixed) | null,
  formData: F,
): void {
  if (formFiber.tag !== HostComponent) {
    throw new Error(
      'Expected the form instance to be a HostComponent. This ' +
        'is a bug in React.',
    );
  }

  const stateHook = ensureFormComponentIsStateful(formFiber);

  const queue: HookQueue<
    Thenable<TransitionStatus> | TransitionStatus,
    BasicStateAction<Thenable<TransitionStatus> | TransitionStatus>,
  > = stateHook.queue;

  startHostActionTimer(formFiber);

  startTransition(
    queue,
    pendingState,
    NoPendingHostTransition,
    // TODO: `startTransition` both sets the pending state and dispatches
    // the action, if one is provided. Consider refactoring these two
    // concerns to avoid the extra lambda.

    action === null
      ? // No action was provided, but we still call `startTransition` to
        // set the pending form status.
        noop
      : () => {
          // Automatically reset the form when the action completes.
          requestFormReset(formFiber);
          return action(formData);
        },
  );
}

function ensureFormComponentIsStateful(formFiber: Fiber) {
  const existingStateHook: Hook | null = formFiber.memoizedState;
  if (existingStateHook !== null) {
    // This fiber was already upgraded to be stateful.
    return existingStateHook;
  }

  // Upgrade this host component fiber to be stateful. We're going to pretend
  // it was stateful all along so we can reuse most of the implementation
  // for function components and useTransition.
  //
  // Create the state hook used by TransitionAwareHostComponent. It has no bound
  // dispatch method, because we can call it directly in startTransition.
  const stateHook = createHook();
  initializeStateHook(stateHook, NoPendingHostTransition, formFiber, null);

  // We use another state hook to track whether the form needs to be reset.
  // The state is an empty object. To trigger a reset, we update the state
  // to a new object. Then during rendering, we detect that the state has
  // changed and schedule a commit effect.
  const resetStateHook = (stateHook.next = createHook());
  initializeStateHook(resetStateHook, {}, formFiber, null);

  // Add the hook list to both fiber alternates. The idea is that the fiber
  // had this hook all along.
  formFiber.memoizedState = stateHook;
  const alternate = formFiber.alternate;
  if (alternate !== null) {
    alternate.memoizedState = stateHook;
  }

  return stateHook;
}

export function requestFormReset(formFiber: Fiber) {
  const transition = requestCurrentTransition();

  if (transition === null) {
    if (__DEV__) {
      // An optimistic update occurred, but startTransition is not on the stack.
      // The form reset will be scheduled at default (sync) priority, which
      // is probably not what the user intended. Most likely because the
      // requestFormReset call happened after an `await`.
      // TODO: Theoretically, requestFormReset is still useful even for
      // non-transition updates because it allows you to update defaultValue
      // synchronously and then wait to reset until after the update commits.
      // I've chosen to warn anyway because it's more likely the `await` mistake
      // described above. But arguably we shouldn't.
      console.error(
        'requestFormReset was called outside a transition or action. To ' +
          'fix, move to an action, or wrap with startTransition.',
      );
    }
  } else if (enableGestureTransition && transition.gesture) {
    throw new Error(
      'Cannot requestFormReset() inside a startGestureTransition. ' +
        'There should be no side-effects associated with starting a ' +
        'Gesture until its Action is invoked. Move side-effects to the ' +
        'Action instead.',
    );
  }

  let stateHook: Hook = ensureFormComponentIsStateful(formFiber);
  const newResetState = {};
  if (stateHook.next === null) {
    // Hack alert. If formFiber is the workInProgress Fiber then
    // we might get a broken intermediate state. Try the alternate
    // instead.
    // TODO: We should really stash the Queue somewhere stateful
    // just like how setState binds the Queue.
    stateHook = (formFiber.alternate as any).memoizedState;
  }
  const resetStateHook: Hook = stateHook.next as any;
  const resetStateQueue = resetStateHook.queue;
  dispatchSetStateInternal(
    resetStateQueue,
    newResetState,
    requestUpdateLane(formFiber),
  );
}

function useTransition(): [
  boolean,
  (callback: () => void, options?: StartTransitionOptions) => void,
] {
  if (__DEV__) {
    checkHookInDEV('useTransition');
  }
  const stateHook = getNextHook();
  if (isNewHook) {
    // Nothing calls a dispatch function, because `start` knows the queue.
    initializeStateHook(stateHook, false, currentlyRenderingFiber, null);
  }
  const [booleanOrThenable] = processUpdatesOfHook<
    Thenable<boolean> | boolean,
    any,
  >(stateHook, basicStateReducer);
  const hook = getNextHook();
  if (isNewHook) {
    hook.memoizedState = startTransition.bind(
      null,
      stateHook.queue,
      true,
      false,
    );
  }
  const start = hook.memoizedState;
  const isPending =
    typeof booleanOrThenable === 'boolean'
      ? booleanOrThenable
      : // This will suspend until the async action scope has finished.
        useThenable(booleanOrThenable);
  return [isPending, start];
}

function readContext<T>(context: ReactContext<T>): T {
  if (currentlyRenderingFiber === componentWithoutFiber) {
    createFiberOfComponent();
  }
  return readContextOfHooks(currentlyRenderingFiber, context);
}

function useHostTransitionStatus(): TransitionStatus {
  checkIsRendering();
  return readContext(HostTransitionContext);
}

function useContext<T>(context: ReactContext<T>): T {
  if (__DEV__) {
    checkHookInDEV('useContext');
  }
  checkIsRendering();
  return readContext(context);
}

function readContextOfHooksInDEV<T>(context: ReactContext<T>): T {
  if (__DEV__) {
    if (isCallingFunctionOfHookInDEV) {
      console.error(
        'Context can only be read while React is rendering. ' +
          'In classes, you can read it in the render method or getDerivedStateFromProps. ' +
          'In function components, you can read it directly in the function body, but not ' +
          'inside Hooks like useReducer() or useMemo().',
      );
    }
  }
  return readContext(context);
}

function useId(): string {
  if (__DEV__) {
    checkHookInDEV('useId');
  }
  const hook = getNextHook();
  if (!isNewHook) {
    return hook.memoizedState;
  }

  const root = getWorkInProgressRoot() as any as FiberRoot;
  // TODO: In Fizz, id generation is specific to each server config. Maybe we
  // should do this in Fiber, too? Deferring this decision for now because
  // there's no other place to store the prefix except for an internal field on
  // the public createRoot object, which the fiber tree does not currently have
  // a reference to.
  const identifierPrefix = root.identifierPrefix;

  let id;
  if (getIsHydrating()) {
    const treeId = hydration.getTreeId();

    // Use a captial R prefix for server-generated ids.
    id = '_' + identifierPrefix + 'R_' + treeId;

    // Unless this is the first id at this level, append a number at the end
    // that represents the position of this useId hook among all the useId
    // hooks for this fiber.
    const localId = localIdCounter++;
    if (localId > 0) {
      id += 'H' + localId.toString(32);
    }

    id += '_';
  } else {
    // Use a lowercase r prefix for client-generated ids.
    const globalClientId = globalClientIdCounter++;
    id = '_' + identifierPrefix + 'r_' + globalClientId.toString(32) + '_';
  }

  hook.memoizedState = id;
  return id;
}

function scheduleHookUpdate<S, A>(
  queue: HookQueue<S, A>,
  update: StateUpdate<S, A>,
  lane: Lane,
): FiberRoot | null {
  const {fiber} = queue;
  const root = enqueueConcurrentUpdate(fiber, queue, update, lane);
  if (root !== null) {
    scheduleUpdateOnFiber(root, fiber, lane);
    if (isTransitionLane(lane)) {
      entangleTransitionsOfQueue(root, queue, lane);
    }
  }
  return root;
}

function dispatchReducerAction<S, A>(this: HookQueue<S, A>, action: A): void {
  if (__DEV__) {
    // using a reference to `arguments` bails out of GCC optimizations which affect function arity
    const args = arguments;
    if (typeof args[1] === 'function') {
      console.error(
        "State updates from the useState() and useReducer() Hooks don't support the " +
          'second callback argument. To execute a side effect after ' +
          'rendering, declare it in the component body with useEffect().',
      );
    }
  }

  const {fiber} = this;
  const lane = requestUpdateLane(fiber);

  const update = createStateUpdate<S, A>(lane, action);

  if (isRenderPhaseUpdate(fiber)) {
    enqueueRenderPhaseUpdate(this, update);
  } else {
    const root = scheduleHookUpdate(this, update, lane);
    if (root !== null) {
      startUpdateTimerByLane(lane, 'dispatch()', fiber);
    }
  }

  markUpdateInDevTools(fiber, lane, action);
}

function dispatchSetState<S, A>(this: HookQueue<S, A>, action: A): void {
  if (__DEV__) {
    // using a reference to `arguments` bails out of GCC optimizations which affect function arity
    const args = arguments;
    if (typeof args[1] === 'function') {
      console.error(
        "State updates from the useState() and useReducer() Hooks don't support the " +
          'second callback argument. To execute a side effect after ' +
          'rendering, declare it in the component body with useEffect().',
      );
    }
  }

  const {fiber} = this;
  const lane = requestUpdateLane(fiber);
  const didScheduleUpdate = dispatchSetStateInternal(this, action, lane);
  if (didScheduleUpdate) {
    startUpdateTimerByLane(lane, 'setState()', fiber);
  }
  markUpdateInDevTools(fiber, lane, action);
}

// The last render of a component may not have committed. Another one that was paused
// before it can commit without rendering the component again, so lastRenderedState
// can be different from what's on the screen. This is the hook that has that.
function findCommittedHook(
  current: Fiber,
  queue: HookQueue<any, any>,
): Hook | null {
  let hook: Hook | null = current.memoizedState;
  while (hook !== null && hook.queue !== queue) {
    hook = hook.next;
  }
  return hook;
}

function dispatchSetStateInternal<S, A>(
  queue: HookQueue<S, A>,
  action: A,
  lane: Lane,
): boolean {
  const update = createStateUpdate<S, A>(lane, action);

  // Only this one knows whether other updates are waiting.
  const fiber = getPermanentFiber(queue.fiber);
  if (isRenderPhaseUpdate(fiber)) {
    enqueueRenderPhaseUpdate(queue, update);
  } else {
    // With one permanent tree, this is the fiber that has just committed while
    // effects run. The other one isn't up to date then.
    const current = getCurrentFiber(fiber);
    if (current.lanes === NoLanes) {
      // The queue is currently empty, which means we can eagerly compute the
      // next state before entering the render phase. If the new state is the
      // same as the current state, we may be able to bail out entirely.
      //
      // This relies on a fiber keeping the lane of every update that is
      // waiting for it, including the updates that are not in a queue yet
      // because they were dispatched during a render. Otherwise we could get
      // here with such an update waiting, compute the state without it, and
      // append this update ahead of it. See bailoutHooks, which keeps those
      // lanes when a component bails out.
      // Usually the last render has committed. A component can have many hooks, so this
      // only looks for the right one if it may not have.
      const didCommit = queue.lastRenderId > lastUncommittedRenderId;
      const committedHook = didCommit
        ? null
        : findCommittedHook(current, queue);
      if (
        // Otherwise, it's still mounting.
        didCommit ||
        committedHook !== null
      ) {
        const wasCallingFunctionOfHook = isCallingFunctionOfHookInDEV;
        if (__DEV__) {
          isCallingFunctionOfHookInDEV = true;
        }
        try {
          const currentState: S =
            committedHook !== null
              ? committedHook.memoizedState
              : (queue.lastRenderedState as any);
          // Everything that gets here is a state of this kind. Reducers can change, and
          // optimistic states depend on what's passed to them.
          const eagerState = basicStateReducer(currentState, action as any);
          // Stash the eagerly computed state on the update object, so that the render
          // phase doesn't have to call the reducer again.
          update.hasEagerState = true;
          update.eagerState = eagerState;
          if (is(eagerState, currentState)) {
            // Fast path. We can bail out without scheduling React to re-render.
            // TODO: Do we still need to entangle transitions in this case?
            // Nothing was in the queue, and this doesn't change the state. The
            // reducer of useState never changes, so it can be forgotten. It
            // would stay in memory until the component renders again.
            return false;
          }
        } catch (error) {
          // Suppress the error. It will throw again in the render phase.
        } finally {
          if (__DEV__) {
            isCallingFunctionOfHookInDEV = wasCallingFunctionOfHook;
          }
        }
      }
    }

    return scheduleHookUpdate(queue, update, lane) !== null;
  }
  return false;
}

function dispatchOptimisticSetState<S, A>(
  this: HookQueue<S, A>,
  action: A,
): void {
  dispatchOptimisticUpdate(this, true, action);
}

function dispatchPendingState<S, A>(this: HookQueue<S, A>, action: A): void {
  dispatchOptimisticUpdate(this, false, action);
}

function dispatchOptimisticUpdate<S, A>(
  queue: HookQueue<S, A>,
  throwIfDuringRender: boolean,
  action: A,
): void {
  const {fiber} = queue;
  const transition = requestCurrentTransition();

  if (__DEV__) {
    if (transition === null) {
      // An optimistic update occurred, but startTransition is not on the stack.
      // There are two likely scenarios.

      // One possibility is that the optimistic update is triggered by a regular
      // event handler (e.g. `onSubmit`) instead of an action. This is a mistake
      // and we will warn.

      // The other possibility is the optimistic update is inside an async
      // action, but after an `await`. In this case, we can make it "just work"
      // by associating the optimistic update with the pending async action.

      // Technically it's possible that the optimistic update is unrelated to
      // the pending action, but we don't have a way of knowing this for sure
      // because browsers currently do not provide a way to track async scope.
      // (The AsyncContext proposal, if it lands, will solve this in the
      // future.) However, this is no different than the problem of unrelated
      // transitions being grouped together — it's not wrong per se, but it's
      // not ideal.

      // Once AsyncContext starts landing in browsers, we will provide better
      // warnings in development for these cases.
      if (peekRunningActionThenable(peekUpdatedTransitionLane()) !== null) {
        // The update will be part of a pending async action. Don't warn.
      } else {
        // There's no pending async action. The most likely cause is that we're
        // inside a regular event handler (e.g. onSubmit) instead of an action.
        console.error(
          'An optimistic state update occurred outside a transition or ' +
            'action. To fix, move the update to an action, or wrap ' +
            'with startTransition.',
        );
      }
    }
  }

  // For regular Transitions an optimistic update commits synchronously.
  // For gesture Transitions an optimistic update commits on the GestureLane.
  const lane =
    enableGestureTransition && transition !== null && transition.gesture
      ? GestureLane
      : SyncLane;
  const update = createStateUpdate<S, A>(lane, action);
  // After committing, the optimistic update is "reverted" using the same
  // lane as the transition it's associated with.
  update.revertLane = requestTransitionLane(transition);

  if (isRenderPhaseUpdate(fiber)) {
    // When calling startTransition during render, this warns instead of
    // throwing because throwing would be a breaking change. setOptimisticState
    // is a new API so it's OK to throw.
    if (throwIfDuringRender) {
      throw new Error('Cannot update optimistic state while rendering.');
    } else {
      // startTransition was called during render. We don't need to do anything
      // besides warn here because the render phase update would be overidden by
      // the second update, anyway. We can remove this branch and make it throw
      // in a future release.
      if (__DEV__) {
        console.error('Cannot call startTransition while rendering.');
      }
    }
  } else {
    const root = scheduleHookUpdate(queue, update, lane);
    if (root !== null) {
      // NOTE: The optimistic update implementation assumes that the transition
      // will never be attempted before the optimistic update. This currently
      // holds because the optimistic update is always synchronous. If we ever
      // change that, we'll need to account for this.
      startUpdateTimerByLane(lane, 'setOptimistic()', fiber);
      if (lane === SyncLane) {
        // The update has to be reverted when the transition is finished. Mark
        // the fiber and the root now, like for any other update. The render
        // that applies the update marks the fiber as well, but that render
        // may be thrown away.
        const revertLane = update.revertLane;
        enqueueConcurrentRenderForLane(fiber, revertLane);
        scheduleUpdateOnFiber(root, fiber, revertLane);
      }
      if (enableGestureTransition && transition !== null) {
        const provider = transition.gesture;
        if (provider !== null) {
          // If this was a gesture, ensure we have a scheduled gesture and that
          // we associate this update with this specific gesture instance.
          const gesture = (update.gesture = scheduleGesture(root, provider));
          // Ensure the gesture always uses the same revert lane. This can happen for
          // two startGestureTransition calls to the same provider in different events.
          if (gesture.revertLane === NoLane) {
            gesture.revertLane = update.revertLane;
          } else {
            update.revertLane = gesture.revertLane;
          }
        }
      }
    }
  }

  markUpdateInDevTools(fiber, lane, action);
}

function isRenderPhaseUpdate(fiber: Fiber): boolean {
  return isRendering && isSameNode(fiber, currentlyRenderingFiber);
}

function enqueueRenderPhaseUpdate<S, A>(
  queue: HookQueue<S, A>,
  update: StateUpdate<S, A>,
): void {
  // This is a render phase update. After this render pass, we'll restart
  // and apply the stashed updates on top of the work-in-progress hook.
  didScheduleRenderPhaseUpdateDuringThisPass =
    didScheduleRenderPhaseUpdate = true;
  // It's never skipped.
  update.lane = NoLane;
  addPendingUpdate(queue, update);
}

function markUpdateInDevTools<A>(fiber: Fiber, lane: Lane, action: A): void {
  if (enableSchedulingProfiler) {
    markStateUpdateScheduled(fiber, lane);
  }
}

// The hooks know themselves whether something renders, and whether it renders for the
// first time. So there's one dispatcher for everything.
export const HooksDispatcher: Dispatcher = {
  readContext: __DEV__ ? readContextOfHooksInDEV : readContext,

  use,
  useCallback,
  useContext,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useInsertionEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  useDebugValue,
  useDeferredValue,
  useTransition,
  useSyncExternalStore,
  useId,
  useHostTransitionStatus,
  useFormState: __DEV__ ? useFormStateInDEV : useActionState,
  useActionState,
  useOptimistic,
  useMemoCache,
  useEffectEvent,
};

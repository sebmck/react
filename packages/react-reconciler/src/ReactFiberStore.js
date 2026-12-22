/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

import type {ReactExternalStore, Thenable} from 'shared/ReactTypes';
import type {Fiber, FiberRoot} from './ReactInternalTypes';
import type {Lane, Lanes} from './ReactFiberLane';

import is from 'shared/objectIs';
import reportGlobalError from 'shared/reportGlobalError';

import {
  NoLane,
  NoLanes,
  DefaultLane,
  SyncUpdateLanes,
  includesOnlyTransitions,
  includesSomeLane,
  isSubsetOfLanes,
  isTransitionLane,
  markRootEntangled,
  markRootUpdated,
  mergeLanes,
  pickArbitraryLane,
  removeLanes,
} from './ReactFiberLane';
import {
  peekEntangledActionLane,
  peekEntangledActionThenable,
} from './ReactFiberAsyncAction';
import {
  isRootIdle,
  markSkippedUpdateLanes,
  requestUpdateLane,
  scheduleUpdateOnFiber,
} from './ReactFiberWorkLoop';
import {discardPausedRenders} from './ReactFiberPausedRender';
import {enqueueConcurrentStoreUpdate} from './ReactFiberConcurrentUpdates';

// Each root has one queue of updates per external store, like the queue of a
// useReducer hook, except that all components that read the store share it.
//
// What a render sees only depends on its lanes and on how much of the queue was
// there when it started. So all components agree without comparing notes, a paused
// render can be checked by asking again, and there are no versions to keep: a state
// that's needed again is computed from the queue.
//
// The lane of an update stays on the root until a render with that lane commits. Then
// it's done, no matter which components read the store by then.

type StoreUpdate<S, A> = {
  id: number,
  // NoLane once it's committed. It stays in the queue while one before it is pending.
  lane: Lane,
  action: A | void,
  // The state of the store itself, which has all updates until this one.
  state: S,
};

// The state after some of the first `count` updates: those in `lanes`.
type StoreView<S> = {
  lanes: Lanes,
  count: number,
  state: S,
  skippedLanes: Lanes,
};

type RootStore<S, A> = {
  source: ReactExternalStore<S, A>,
  // The state before the first update in the queue.
  baseState: S,
  updates: Array<StoreUpdate<S, A>>,
  // How many of them the current render knows about. Later ones wait for the next.
  settledCount: number,
  // What's on the screen.
  committed: StoreView<S>,
  // The last ones that were asked for, so that only new updates are applied.
  rendered: StoreView<S> | null,
  upcoming: StoreView<S> | null,
  // For entangling transitions.
  transitionLanes: Lanes,
  readers: Set<StoreReader<any, any>>,
  unsubscribe: null | (() => void),
};

export type RootStores = {
  bySource: Map<ReactExternalStore<any, any>, RootStore<any, any>>,
  // Those with updates in their queue.
  updated: Set<RootStore<any, any>>,
  // Those that have no committed readers. The root doesn't listen to them.
  unused: Set<RootStore<any, any>>,
};

// What a component has read. It's the state of the hook, and never changes.
export type StoreRead<S, T> = {
  source: ReactExternalStore<S, any>,
  selector: void | ((state: S, previous: T | void) => T),
  state: S,
  value: T,
  // The last update that was in the queue.
  lastUpdateId: number,
};

let lastUpdateId: number = 0;

export const NoUpdateId = 0;

// A component on the screen, with what it has read.
export type StoreReader<S, T> = {
  fiber: Fiber,
  read: StoreRead<S, T>,
};

function getRootStore<S, A>(
  root: FiberRoot,
  source: ReactExternalStore<S, A>,
): RootStore<S, A> {
  let stores = root.stores;
  if (stores === null) {
    stores = root.stores = {
      bySource: new Map(),
      updated: new Set(),
      unused: new Set(),
    };
  }
  let store = stores.bySource.get(source);
  if (store === undefined) {
    const state = source.getState();
    store = {
      source,
      baseState: state,
      updates: [],
      settledCount: 0,
      committed: {lanes: NoLanes, count: 0, state, skippedLanes: NoLanes},
      rendered: null,
      upcoming: null,
      transitionLanes: NoLanes,
      readers: new Set(),
      unsubscribe: null,
    };
    stores.bySource.set(source, store);
    stores.unused.add(store);
  }
  return store;
}

function getLatestState<S, A>(store: RootStore<S, A>): S {
  const {updates} = store;
  return updates.length === 0
    ? store.baseState
    : updates[updates.length - 1].state;
}

function getLastSettledUpdateId(store: RootStore<any, any>): number {
  const {updates, settledCount} = store;
  return settledCount === 0 ? NoUpdateId : updates[settledCount - 1].id;
}

function applyUpdate<S, A>(
  store: RootStore<S, A>,
  state: S,
  skippedLanes: Lanes,
  update: StoreUpdate<S, A>,
): S {
  const reducer = store.source.reducer;
  const action = update.action;
  if (
    // The store has already done it.
    skippedLanes === NoLanes ||
    // It can't be done again, so this shows the skipped updates early.
    reducer === undefined ||
    action === undefined
  ) {
    return update.state;
  }
  try {
    return reducer(state, action);
  } catch (error) {
    // It worked for the store, but not without the skipped updates. A commit can't
    // stop here, and everything has to agree, so do the same everywhere.
    reportGlobalError(error);
    return update.state;
  }
}

// Returns the state with the updates in these lanes. If the last view had the same
// lanes, only the updates since then are applied.
function getView<S, A>(
  store: RootStore<S, A>,
  previous: StoreView<S> | null,
  lanes: Lanes,
  count: number,
): StoreView<S> {
  let view = previous;
  if (view === null || view.lanes !== lanes || view.count > count) {
    const committed = store.committed;
    view = includesSomeLane(committed.skippedLanes, lanes)
      ? {lanes, count: 0, state: store.baseState, skippedLanes: NoLanes}
      : {
          lanes,
          count: committed.count,
          state: committed.state,
          skippedLanes: committed.skippedLanes,
        };
  }
  const {updates} = store;
  while (view.count < count) {
    const update = updates[view.count];
    if (isSubsetOfLanes(lanes, update.lane)) {
      view.state = applyUpdate(store, view.state, view.skippedLanes, update);
    } else {
      view.skippedLanes = mergeLanes(view.skippedLanes, update.lane);
    }
    view.count++;
  }
  return view;
}

function getRenderedView<S, A>(
  root: FiberRoot,
  store: RootStore<S, A>,
): StoreView<S> {
  return (store.rendered = getView(
    store,
    store.rendered,
    root.storeRenderLanes,
    store.settledCount,
  ));
}

// Whether the next render that includes any of these lanes includes all of them. The
// transitions of a store are always entangled.
function renderTogether(lanes: Lanes): boolean {
  return includesOnlyTransitions(lanes) || (lanes & (lanes - 1)) === NoLanes;
}

function select<S, T>(
  selector: void | ((state: S, previous: T | void) => T),
  state: S,
  previous: T | void,
): T {
  return selector === undefined ? (state as any) : selector(state, previous);
}

function selectsSame<S, T>(
  selector: void | ((state: S, previous: T | void) => T),
  state: S,
  value: T,
): boolean {
  try {
    return is(value, select(selector, state, value));
  } catch (error) {
    // It may be about to get other props, or to be removed. If not, it throws again
    // when it renders.
    return false;
  }
}

// Called before a render starts, or continues.
export function prepareStoresForRender(root: FiberRoot, lanes: Lanes): void {
  root.storeRenderLanes = lanes;
  const stores = root.stores;
  if (stores !== null) {
    stores.updated.forEach(store => {
      store.settledCount = store.updates.length;
    });
    if (
      root.pausedRenders !== null &&
      getPendingStoreAction(stores, lanes) !== null
    ) {
      // It has to begin at the root, and suspends there.
      discardPausedRenders(root);
    }
    stores.unused.forEach(store => {
      if (store.unsubscribe === null) {
        // Nothing told us about its updates.
        store.baseState = store.committed.state = store.source.getState();
        store.rendered = null;
      }
    });
  }
}

// The lanes of all updates that won't be done when the current render commits. The root
// keeps these, even if no component has to render for them.
export function getRemainingStoreLanes(
  root: FiberRoot,
  stores: RootStores,
): Lanes {
  let lanes = NoLanes;
  stores.updated.forEach(store => {
    lanes = mergeLanes(lanes, getRenderedView(root, store).skippedLanes);
    for (let i = store.settledCount; i < store.updates.length; i++) {
      lanes = mergeLanes(lanes, store.updates[i].lane);
    }
  });
  return lanes;
}

// Whether this render has updates of an async action that hasn't finished.
function getPendingStoreAction(
  stores: RootStores,
  renderLanes: Lanes,
): Thenable<mixed> | null {
  const actionLane = peekEntangledActionLane();
  let result = null;
  if (actionLane !== NoLane && isSubsetOfLanes(renderLanes, actionLane)) {
    stores.updated.forEach(store => {
      if (includesSomeLane(store.transitionLanes, actionLane)) {
        result = peekEntangledActionThenable();
      }
    });
  }
  return result;
}

// Called when the root fiber begins. Like for other updates in an action, the render
// waits until that has finished. The root does it, because there may be no component
// that has to render.
export function suspendIfStoreActionIsPending(
  root: FiberRoot,
  renderLanes: Lanes,
): void {
  if (root.stores !== null) {
    const thenable = getPendingStoreAction(root.stores, renderLanes);
    if (thenable !== null) {
      throw thenable;
    }
  }
}

export function readStore<S, T>(
  root: FiberRoot,
  fiber: Fiber,
  source: ReactExternalStore<S, any>,
  selector: void | ((state: S, previous: T | void) => T),
  previous: StoreRead<S, T> | null,
): StoreRead<S, T> {
  const store = getRootStore(root, source);
  const {state, skippedLanes} = getRenderedView(root, store);
  const isSameSource = previous !== null && previous.source === source;
  const value =
    previous !== null &&
    isSameSource &&
    previous.selector === selector &&
    is(previous.state, state)
      ? previous.value
      : select(
          selector,
          state,
          previous !== null && isSameSource ? previous.value : undefined,
        );
  if (
    skippedLanes !== NoLanes &&
    // If the updates that are skipped don't change what this shows, it doesn't have
    // to render for them.
    (!renderTogether(skippedLanes) ||
      !selectsSame(
        selector,
        store.updates[store.settledCount - 1].state,
        value,
      ))
  ) {
    fiber.lanes = mergeLanes(fiber.lanes, skippedLanes);
    markSkippedUpdateLanes(skippedLanes);
  }
  return {
    source,
    selector,
    state,
    value,
    lastUpdateId: getLastSettledUpdateId(store),
  };
}

export function hasStoreUpdates(
  root: FiberRoot,
  source: ReactExternalStore<any, any>,
): boolean {
  return getRootStore(root, source).updates.length > 0;
}

// Whether a render that continues would read something else. Returns what it would
// read, to be compared with what it did.
export function readStoreAgain<S, T>(
  root: FiberRoot,
  read: StoreRead<S, T>,
): T | StoreView<S> {
  const store = getRootStore(root, read.source);
  const view = getRenderedView(root, store);
  if (
    view.skippedLanes !== NoLanes &&
    getLastSettledUpdateId(store) !== read.lastUpdateId
  ) {
    // Whether the component has to render for the skipped ones may be different now.
    return view;
  }
  return is(view.state, read.state)
    ? read.value
    : select(read.selector, view.state, read.value);
}

// Called in the mutation phase.
export function subscribeReader<S, T>(
  root: FiberRoot,
  source: ReactExternalStore<S, any>,
  reader: StoreReader<S, T>,
): () => void {
  const store = getRootStore(root, source);
  store.readers.add(reader);
  if (store.unsubscribe === null) {
    store.unsubscribe = source.subscribe(action => {
      handleStoreUpdate(root, store, action);
    });
    const state = source.getState();
    if (!is(state, getLatestState(store))) {
      // It was updated since the render started. We don't know how.
      addUpdate(root, store, DefaultLane, undefined, state);
      markRootUpdated(root, DefaultLane);
    }
  }
  return () => {
    store.readers.delete(reader);
    if (store.readers.size === 0 && root.stores !== null) {
      root.stores.unused.add(store);
    }
  };
}

// Called in the mutation phase if a component read something else than before.
export function commitStoreRead<S, T>(
  root: FiberRoot,
  reader: StoreReader<S, T>,
  read: StoreRead<S, T>,
  isHydrating: boolean,
): void {
  reader.read = read;
  const store = getRootStore(root, read.source);
  const {updates, settledCount} = store;
  // These looked at what it read before, or didn't know about it.
  for (let i = settledCount; i < updates.length; i++) {
    enqueueConcurrentStoreUpdate(root, reader.fiber, updates[i].lane);
  }
  if (isHydrating) {
    const {state, skippedLanes} = getRenderedView(root, store);
    if (!is(state, read.state) || skippedLanes !== NoLanes) {
      // It has what the server rendered. Update it to what the others show.
      enqueueConcurrentStoreUpdate(root, reader.fiber, DefaultLane);
      markRootUpdated(root, DefaultLane);
    }
  }
}

// Called when the page has changed to what was rendered.
export function commitStores(root: FiberRoot, stores: RootStores): void {
  const lanes = root.storeRenderLanes;
  stores.updated.forEach(store => {
    const {updates, committed, settledCount} = store;
    let i = includesSomeLane(committed.skippedLanes, lanes)
      ? 0
      : committed.count;
    const view = getRenderedView(root, store);
    for (; i < settledCount; i++) {
      if (isSubsetOfLanes(lanes, updates[i].lane)) {
        updates[i].lane = NoLane;
      }
    }
    // Remove those that no other one has to be inserted before.
    let doneCount = 0;
    while (doneCount < settledCount && updates[doneCount].lane === NoLane) {
      doneCount++;
    }
    if (doneCount > 0) {
      store.baseState = updates[doneCount - 1].state;
      updates.splice(0, doneCount);
      store.settledCount = settledCount - doneCount;
    }
    store.committed = {
      lanes: NoLanes,
      count: store.settledCount,
      state: view.state,
      skippedLanes: view.skippedLanes,
    };
    store.rendered = store.upcoming = null;
    store.transitionLanes = removeLanes(store.transitionLanes, lanes);
    for (let j = store.settledCount; j < updates.length; j++) {
      if (isTransitionLane(updates[j].lane)) {
        store.transitionLanes = mergeLanes(
          store.transitionLanes,
          updates[j].lane,
        );
      }
    }
    if (updates.length === 0) {
      stores.updated.delete(store);
    }
  });
  stores.unused.forEach(store => {
    if (store.readers.size > 0) {
      stores.unused.delete(store);
    } else if (store.updates.length === 0) {
      stores.unused.delete(store);
      stores.bySource.delete(store.source);
      if (store.unsubscribe !== null) {
        store.unsubscribe();
      }
    }
  });
}

function addUpdate<S, A>(
  root: FiberRoot,
  store: RootStore<S, A>,
  lane: Lane,
  action: A | void,
  state: S,
): void {
  store.updates.push({id: ++lastUpdateId, lane, action, state});
  if (root.stores !== null) {
    root.stores.updated.add(store);
  }
}

// Which lane a component has to render in, now that there's another update.
function getLaneForReader<S, T>(
  reader: StoreReader<S, T>,
  lane: Lane,
  nextState: S,
  otherLanes: Lanes,
  previousLatestState: S,
  latestState: S,
): Lane {
  const {selector, value} = reader.read;
  if (!selectsSame(selector, nextState, value)) {
    return lane;
  }
  if (otherLanes === NoLanes) {
    return NoLane;
  }
  // It shows the same for now. But the render that includes the others may not.
  if (!renderTogether(otherLanes)) {
    return lane;
  }
  try {
    return is(
      select(selector, previousLatestState, value),
      select(selector, latestState, value),
    )
      ? NoLane
      : pickArbitraryLane(otherLanes);
  } catch (error) {
    return pickArbitraryLane(otherLanes);
  }
}

function handleStoreUpdate<S, A>(
  root: FiberRoot,
  store: RootStore<S, A>,
  action: A | void,
): void {
  const previousState = getLatestState(store);
  const state = store.source.getState();
  const isUnchanged = is(previousState, state);
  if (isUnchanged && store.updates.length === 0) {
    return;
  }
  const lane = requestUpdateLane(root.current);
  const isTransition = isTransitionLane(lane);

  // The next render that has this update also has those in these lanes.
  const nextLanes = isTransition
    ? mergeLanes(store.transitionLanes, lane)
    : lane;
  addUpdate(root, store, lane, action, state);
  const view = getView(store, store.upcoming, nextLanes, store.updates.length);
  store.upcoming = view;

  const updatedReaders: Array<Fiber> = [];
  const readerLanes: Array<Lane> = [];
  store.readers.forEach(reader => {
    const readerLane = getLaneForReader(
      reader,
      lane,
      view.state,
      view.skippedLanes,
      previousState,
      state,
    );
    if (readerLane !== NoLane) {
      updatedReaders.push(reader.fiber);
      readerLanes.push(readerLane);
    }
  });

  if (
    updatedReaders.length === 0 &&
    // These always render together, and before everything else. So no render can still
    // have to be without it.
    isSubsetOfLanes(SyncUpdateLanes, lane) &&
    store.updates.length === 1 &&
    isRootIdle(root)
  ) {
    // Nothing shows this, and nothing will show the state before it.
    store.updates.length = 0;
    store.baseState = store.committed.state = state;
    store.upcoming = store.rendered = null;
    if (root.stores !== null) {
      root.stores.updated.delete(store);
    }
    return;
  }

  for (let i = 0; i < updatedReaders.length; i++) {
    enqueueConcurrentStoreUpdate(root, updatedReaders[i], readerLanes[i]);
  }
  scheduleUpdateOnFiber(
    root,
    updatedReaders.length > 0 ? updatedReaders[0] : root.current,
    lane,
  );
  if (isTransition) {
    store.transitionLanes = nextLanes;
    markRootEntangled(root, nextLanes);
  }
}

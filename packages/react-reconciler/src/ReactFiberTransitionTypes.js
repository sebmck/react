/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

import type {FiberRoot} from './ReactInternalTypes';
import type {Lane, Lanes} from './ReactFiberLane';
import type {TransitionTypes} from 'react/src/ReactTransitionType';

import {enableViewTransition} from 'shared/ReactFeatureFlags';
import {
  NoLanes,
  includesSomeLane,
  pickArbitraryLaneIndex,
} from './ReactFiberLane';

export function mergeTransitionTypes(
  existingTypes: null | TransitionTypes,
  newTypes: TransitionTypes,
): TransitionTypes {
  const merged = existingTypes === null ? [] : existingTypes;
  for (let i = 0; i < newTypes.length; i++) {
    const transitionType = newTypes[i];
    if (merged.indexOf(transitionType) === -1) {
      merged.push(transitionType);
    }
  }
  return merged;
}

export function queueTransitionTypes(
  root: FiberRoot,
  lane: Lane,
  transitionTypes: TransitionTypes,
): void {
  if (enableViewTransition && includesSomeLane(root.pendingLanes, lane)) {
    const index = pickArbitraryLaneIndex(lane);
    root.transitionTypes[index] = mergeTransitionTypes(
      root.transitionTypes[index],
      transitionTypes,
    );
  }
}

export function claimQueuedTransitionTypes(
  root: FiberRoot,
  finishedLanes: Lanes,
): null | TransitionTypes {
  let claimed: null | TransitionTypes = null;
  let lanes = finishedLanes;
  while (lanes !== NoLanes) {
    const index = pickArbitraryLaneIndex(lanes);
    lanes &= ~(1 << index);
    const transitionTypes = root.transitionTypes[index];
    if (transitionTypes !== null) {
      root.transitionTypes[index] = null;
      claimed = mergeTransitionTypes(claimed, transitionTypes);
    }
  }
  return claimed;
}

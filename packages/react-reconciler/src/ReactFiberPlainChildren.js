/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

import type {Fiber} from './ReactInternalTypes';

import {enableElementsWithoutFibers} from 'shared/ReactFeatureFlags';
import isArray from 'shared/isArray';
import {expandTemplate, isTemplate} from 'shared/ReactElementTemplate';

import {createFiberFromHostElement, createFiberFromText} from './ReactFiber';
import {
  arePlainChildren,
  canCopyTemplate,
  comparePlainChildren,
  connectPlainNode,
  findPlainNode,
  shouldSetTextContent,
  supportsPlainChildren,
} from './ReactFiberConfig';
import {isDevToolsPresent} from './ReactFiberDevToolsHook';
import {NoLanes} from './ReactFiberLane';
import {markPermanentChildrenCreated} from './ReactFiberPausedRender';
import {
  PermanentFiberId,
  setPlainChildrenReader,
} from './ReactFiberPermanentFiber';
import {PlainChildrenMode} from './ReactTypeOfMode';

// Most elements only contain other elements and text. The renderer can create and
// update all of that by itself, by comparing the elements. So only the outermost
// one gets a fiber, and it's marked with PlainChildrenMode. If something changes
// that needs fibers, like the number of children, they're created then, one level
// at a time.

// Whether a new element can be created without fibers for its children.
export function canMountPlainChildren(type: string, children: any): boolean {
  return (
    enableElementsWithoutFibers &&
    supportsPlainChildren &&
    typeof children === 'object' &&
    children !== null &&
    // DevTools wants to know about every element.
    !isDevToolsPresent &&
    arePlainChildren(type, children)
  );
}

export const SamePlainChildren = 0;
export const UpdatedPlainChildren = 1;
export const NeedsChildFibers = 2;

export function compareChildren(
  prevChildren: any,
  nextChildren: any,
): 0 | 1 | 2 {
  return comparePlainChildren(prevChildren, nextChildren);
}

// Whether an element can be created or updated from the values of its template.
export function canUseTemplate(
  current: Fiber | null,
  nextProps: any,
  hostContext: any,
): boolean {
  return (
    enableElementsWithoutFibers &&
    isTemplate(nextProps) &&
    !isDevToolsPresent &&
    canCopyTemplate(hostContext) &&
    (current === null || current.memoizedProps.$t === nextProps.$t)
  );
}

// If something doesn't fit the template anymore, it goes on with the elements that
// it stands for.
export function expandPermanentTemplate(permanent: Fiber): void {
  permanent.memoizedProps = expandTemplate(permanent.memoizedProps);
  permanent.pendingProps = permanent.memoizedProps;
  if (
    !canMountPlainChildren(permanent.type, permanent.memoizedProps.children)
  ) {
    // It only has text.
    permanent.mode &= ~PlainChildrenMode;
  }
}

function createChildFibers(parent: Fiber, isTemporary: boolean): Fiber | null {
  const children = expandTemplate(parent.memoizedProps).children;
  const isList = isArray(children);
  const count = isList ? children.length : 1;
  let first: Fiber | null = null;
  let previous: Fiber | null = null;
  let previousNode: any = null;
  for (let i = 0; i < count; i++) {
    const child: any = isList ? children[i] : children;
    if (
      child === null ||
      child === undefined ||
      child === '' ||
      typeof child === 'boolean'
    ) {
      continue;
    }
    let fiber;
    if (typeof child === 'object') {
      fiber = createFiberFromHostElement(child, parent.mode);
      const grandchildren = child.props.children;
      if (
        typeof grandchildren === 'object' &&
        grandchildren !== null &&
        !shouldSetTextContent(child.type, child.props)
      ) {
        fiber.mode |= PlainChildrenMode;
      }
    } else {
      // It's a string or a number.
      // eslint-disable-next-line react-internal/safe-string-coercion
      fiber = createFiberFromText('' + child, parent.mode, NoLanes);
    }
    fiber.renderId = PermanentFiberId;
    fiber.memoizedProps = fiber.pendingProps;
    fiber.index = i;
    fiber.return = parent;
    const node = findPlainNode(parent.stateNode, previousNode, child);
    fiber.stateNode = node;
    previousNode = node;
    if (!isTemporary) {
      connectPlainNode(node, fiber, fiber.memoizedProps);
    }
    if (previous === null) {
      first = fiber;
    } else {
      previous.sibling = fiber;
    }
    previous = fiber;
  }
  return first;
}

// Called before the children of a permanent fiber render as fibers.
export function createPermanentChildren(permanent: Fiber): void {
  permanent.child = createChildFibers(permanent, false);
  permanent.mode &= ~PlainChildrenMode;
  // Paused renders may have worked on it when it had none.
  markPermanentChildrenCreated(permanent);
}

if (enableElementsWithoutFibers) {
  setPlainChildrenReader(fiber => createChildFibers(fiber, true));
}

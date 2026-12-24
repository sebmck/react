/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

import type {Fiber} from './ReactInternalTypes';

import {REACT_ELEMENT_TYPE, isOptimisticKey} from 'shared/ReactSymbols';
import {enableOptimisticKey} from 'shared/ReactFeatureFlags';
import {canReuseHostParent, setInstanceProps} from './ReactFiberConfig';
import {hasSameAttributes} from './ReactFiberHostUpdate';
import {NoMode, HasAnyRefMode} from './ReactTypeOfMode';
import {HostComponent} from './ReactWorkTags';

function isHostElement(child: any): boolean {
  return (
    child.$$typeof === REACT_ELEMENT_TYPE &&
    typeof child.type === 'string' &&
    child.props.ref == null &&
    !(enableOptimisticKey && isOptimisticKey(child.key)) &&
    // The fiber has a copy of this.
    (!__DEV__ || child._debugInfo == null)
  );
}

// A parent can recreate a chain of host elements while the first
// mount of its children waits behind a fallback. Only compare the
// chain at the boundary, so a mismatch never scans it a second time.
export function tryReuseHostParents(mount: Fiber, props: any): boolean {
  if (canReuseHostParent == null || mount.tag !== HostComponent) {
    return false;
  }
  let node = mount;
  let next = props;
  while (true) {
    const prev = node.memoizedProps;
    if (
      node.stateNode === null ||
      node.alternate !== null ||
      (node.mode & HasAnyRefMode) !== NoMode ||
      prev === null ||
      !canReuseHostParent(node.elementType, next) ||
      !hasSameAttributes(prev, next)
    ) {
      return false;
    }
    const child = next.children;
    if (child === prev.children) {
      break;
    }
    const previous = prev.children;
    const fiber = node.child;
    if (
      fiber === null ||
      fiber.sibling !== null ||
      fiber.tag !== HostComponent ||
      child == null ||
      !isHostElement(child) ||
      previous == null ||
      !isHostElement(previous) ||
      previous.type !== child.type ||
      previous.key !== child.key ||
      fiber.memoizedProps !== previous.props ||
      child.type !== fiber.elementType ||
      child.key !== fiber.key
    ) {
      return false;
    }
    node = fiber;
    next = child.props;
  }
  // Keep the latest props on the instances and release the old elements.
  let current = mount;
  while (true) {
    current.memoizedProps = props;
    setInstanceProps(current.stateNode, props);
    if (current === node) {
      break;
    }
    const element = props.children;
    current = current.child as any;
    if (__DEV__) {
      current._debugOwner = element._owner;
      current._debugStack = element._debugStack;
      current._debugTask = element._debugTask;
    }
    props = element.props;
  }
  return true;
}

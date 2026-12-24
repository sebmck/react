'use strict';

// React skips a part of its tree if the parent says that there's nothing in it: no effects to
// clean up, nothing that reads a context, no updates. So a parent that forgot one of its
// children looks right until somebody needs that child. This compares what each parent says
// with what's really there.
//
// It only knows a tree in which each node has one fiber that stays.

const ContextStatic = 1 << 17;
const SnapshotStatic = 1 << 21;
const LayoutStatic = 1 << 22;
const PassiveStatic = 1 << 23;
const MaySuspendCommit = 1 << 24;
const ViewTransitionStatic = 1 << 25;
const PortalStatic = 1 << 26;
const ViewTransitionStaticParent = 1 << 30;

const namesOfFlags = {
  SnapshotStatic,
  LayoutStatic,
  PassiveStatic,
  MaySuspendCommit,
  ViewTransitionStatic,
  ViewTransitionStaticParent,
  PortalStatic,
  ContextStatic,
};

// Elements, also those that are hoisted or are there only once, classes, fragments, scopes and
// view transitions.
const HAS_REF = new Set([1, 5, 7, 21, 26, 27, 30]);
const FunctionComponent = 0;
const ClassComponent = 1;
const HostRoot = 3;
const HostPortal = 4;
const HostComponent = 5;
const Fragment = 7;
const ContextProvider = 10;
const ForwardRef = 11;
const SuspenseComponent = 13;
const SimpleMemoComponent = 15;
const SuspenseListComponent = 19;
const OffscreenComponent = 22;
const HostSingleton = 27;

const GestureLane = 0b0000000000000000000000001000000;
const RetryLanes = 0b0000011110000000000000000000000;
const OffscreenLane = 1 << 29;

const HookLayout = 0b0100;
const HookPassive = 0b1000;

const HasInlineRefMode = 1 << 11;
const HasUpdateQueueMode = 1 << 13;
const HasDependenciesMode = 1 << 14;
const ContextConsumer = 9;

const isFunctionQueueTag = tag =>
  tag === FunctionComponent ||
  tag === SimpleMemoComponent ||
  tag === ForwardRef;
const isFunctionDepTag = tag =>
  isFunctionQueueTag(tag) || tag === ContextConsumer;

const readField = (object, name) => object[name];

function readFiberField(fiber, name, read) {
  const value = read(fiber, name);
  if (value !== undefined) {
    return value;
  }
  const {tag, mode} = fiber;
  if (name === 'type') {
    return tag === SimpleMemoComponent && fiber.elementType != null
      ? fiber.elementType.type
      : fiber.elementType;
  }
  if (name === 'ref') {
    return (mode & HasInlineRefMode) !== 0 ? fiber.memoizedState : null;
  }
  if (name === 'updateQueue') {
    return isFunctionQueueTag(tag) && (mode & HasUpdateQueueMode) !== 0
      ? fiber.stateNode
      : null;
  }
  if (name === 'dependencies') {
    if (!isFunctionDepTag(tag) || (mode & HasDependenciesMode) === 0) {
      return null;
    }
    return (mode & HasUpdateQueueMode) !== 0
      ? read(fiber.stateNode, 'dependencies')
      : fiber.stateNode;
  }
  return value;
}

function describe(fiber, read) {
  const {key, tag} = fiber;
  const type = readFiberField(fiber, 'type', read);
  const name =
    typeof type === 'string'
      ? type
      : type?.displayName || type?.name || type?.render?.name || `tag ${tag}`;
  const props = read(fiber, 'memoizedProps');
  const id = props !== null && typeof props === 'object' ? props.id : undefined;
  return `<${name}${key !== null ? ` key=${String(key)}` : ''}${
    id !== undefined && id !== key ? ` id=${String(id)}` : ''
  }>`;
}

// What the fiber has to say about itself, from what it has.
function getExpectedFlags(fiber, read) {
  let flags = 0;
  const dependencies = readFiberField(fiber, 'dependencies', read);
  if (dependencies !== null && read(dependencies, 'firstContext') !== null) {
    flags |= ContextStatic;
  }
  const {tag} = fiber;
  // All others ignore it, or get it as an argument.
  if (HAS_REF.has(tag) && readFiberField(fiber, 'ref', read) !== null) {
    flags |= LayoutStatic;
  }
  if (tag === SuspenseComponent && read(fiber, 'memoizedState') !== null) {
    flags |= ContextStatic;
  }
  if (
    tag === OffscreenComponent &&
    read(fiber, 'memoizedState') !== null &&
    fiber.child !== null &&
    // A Suspense that shows its fallback always has this itself, and is looked at again.
    fiber.return.tag !== SuspenseComponent
  ) {
    // Then the flags of its children aren't in its own yet, and this stands for them.
    flags |= ContextStatic;
  }
  if (tag === HostPortal) {
    flags |= PortalStatic;
  } else if (tag === ClassComponent) {
    const instance = fiber.stateNode;
    if (
      instance !== null &&
      (typeof instance.componentDidMount === 'function' ||
        typeof instance.componentWillUnmount === 'function')
    ) {
      flags |= LayoutStatic;
    }
  } else if (
    tag === FunctionComponent ||
    tag === ForwardRef ||
    tag === SimpleMemoComponent
  ) {
    const updateQueue = readFiberField(fiber, 'updateQueue', read);
    const last = updateQueue === null ? null : read(updateQueue, 'lastEffect');
    if (last !== null) {
      let effect = last;
      do {
        // React itself adds effects for useActionState and useSyncExternalStore, always with
        // bind. They never have anything to clean up, and don't say that they're there.
        if (effect.create.name.startsWith('bound ')) {
          // Nothing.
        } else if ((effect.tag & HookLayout) !== 0) {
          flags |= LayoutStatic;
        } else if ((effect.tag & HookPassive) !== 0) {
          flags |= PassiveStatic;
        }
        effect = effect.next;
      } while (effect !== last);
    }
  }
  return flags;
}

function getLanesOfUpdates(updates, read) {
  let lanes = 0;
  if (updates !== null) {
    (Array.isArray(updates) ? updates : [updates]).forEach(update => {
      // One that didn't change anything is only kept for later ones.
      // What a gesture shows for as long as it takes isn't scheduled.
      const lane = read(update, 'lane');
      if (!read(update, 'hasEagerState') && lane !== GestureLane) {
        // An optimistic update only has to be taken back once it was applied. Until then, it
        // waits for its own lane.
        lanes |= lane !== 0 ? lane : read(update, 'revertLane');
      }
    });
  }
  return lanes & ~OffscreenLane;
}

// Not if it's the fallback from the server. That isn't updated, but hydrated.
function isShowingFallback(fiber, read) {
  const state = read(fiber, 'memoizedState');
  return (
    fiber.tag === SuspenseComponent &&
    state !== null &&
    !read(state, 'dehydrated')
  );
}

// It only has to try again once, so one of them is enough. If it has others too, they're all
// from a render that passed a context on to it, which is done.
function getRetryLanes(fiber, pendingLanes, read) {
  const lanes = read(fiber, 'lanes');
  return (lanes & pendingLanes) !== 0 || (lanes & ~RetryLanes) !== 0
    ? 0
    : lanes;
}

// What still has to happen here. A fiber can also have lanes that are left from a render that
// was given up. They only mean that it renders again, if somebody looks.
function getWaitingLanes(fiber, pendingLanes, read) {
  const state = read(fiber, 'memoizedState');
  switch (fiber.tag) {
    case FunctionComponent:
    case ForwardRef:
    case SimpleMemoComponent: {
      let lanes = 0;
      for (let hook = state; hook != null; hook = hook.next) {
        const queue = read(hook, 'queue');
        if (queue != null && queue.pending !== undefined) {
          lanes |=
            getLanesOfUpdates(queue.pending, read) |
            getLanesOfUpdates(read(hook, 'baseQueue'), read);
        }
      }
      return lanes;
    }
    case ClassComponent:
    case HostRoot: {
      const updateQueue = readFiberField(fiber, 'updateQueue', read);
      return updateQueue === null
        ? 0
        : getLanesOfUpdates(read(updateQueue, 'queue').pending, read) |
            getLanesOfUpdates(read(updateQueue, 'baseQueue'), read);
    }
    case SuspenseComponent:
      return isShowingFallback(fiber, read)
        ? getRetryLanes(fiber, pendingLanes, read)
        : 0;
    case SuspenseListComponent:
      for (let row = fiber.child; row !== null; row = row.sibling) {
        if (isShowingFallback(row, read)) {
          return getRetryLanes(fiber, pendingLanes, read);
        }
      }
      return 0;
  }
  return 0;
}

// These forget the contexts from before when they render.
const COMPONENTS = new Set([0, 1, 9, 11, 14, 15]);

const isIterable = child => typeof child[Symbol.iterator] === 'function';

// Elements, portals and texts can't be a context. What's in another list has a fragment of its
// own. All others can be one, or turn out to be one: a promise, or something that's lazy.
function canBeContext(child) {
  return (
    child !== null &&
    typeof child === 'object' &&
    !isIterable(child) &&
    child.$$typeof !== Symbol.for('react.transitional.element') &&
    child.$$typeof !== Symbol.for('react.portal')
  );
}

// Whether a fiber with these children may have read a context for one of them.
function mayHaveContext(givenChildren) {
  let children = givenChildren;
  if (
    children !== null &&
    typeof children === 'object' &&
    children.type === Symbol.for('react.fragment') &&
    children.key === null &&
    children.props.ref === undefined
  ) {
    // React leaves out this fragment, but not another one in it.
    children = children.props.children;
  }
  if (children === null || typeof children !== 'object') {
    return false;
  }
  if (Array.isArray(children)) {
    return children.some(canBeContext);
  }
  // Another iterable is the app's own code, which can only run while React renders.
  return isIterable(children) || canBeContext(children);
}

// Everything that isn't a component only reads a context if that's one of its children. If
// it has other children later, it still remembers the context. Then React looks at it once
// too often when that changes, but it shows nothing of it.
function mayRead(fiber, read) {
  if (COMPONENTS.has(fiber.tag)) {
    return true;
  }
  const props = read(fiber, 'memoizedProps');
  // Those of a fragment and of a portal are its children.
  return mayHaveContext(
    fiber.tag === Fragment || fiber.tag === HostPortal || props === null
      ? props
      : props.children
  );
}

// Whether something is shown with the value that a context had before.
function hasOldValue(fiber, read) {
  const dependencies = readFiberField(fiber, 'dependencies', read);
  let item = dependencies === null ? null : read(dependencies, 'firstContext');
  for (; item !== null; item = item.next) {
    // A provider can have its context as a child, and then reads its own value.
    let provider = fiber;
    while (
      provider !== null &&
      (provider.tag !== ContextProvider ||
        readFiberField(provider, 'type', read) !== item.context)
    ) {
      provider = provider.return;
    }
    // The default can't change.
    if (
      provider !== null &&
      mayRead(fiber, read) &&
      !Object.is(
        read(item, 'memoizedValue'),
        read(provider, 'memoizedProps').value
      )
    ) {
      return true;
    }
  }
  return false;
}

const allFlags = Object.values(namesOfFlags).reduce((a, b) => a | b, 0);

function nameFlags(flags) {
  return Object.keys(namesOfFlags)
    .filter(name => (flags & namesOfFlags[name]) !== 0)
    .join(', ');
}

// Returns what's missing, and how many parents say more than what's there. That only costs
// time. `read` gets a field, because some have short names in production builds.
function checkFiberTree(rootFiber, read = readField) {
  const missing = [];
  let tooMuch = 0;
  const root = rootFiber.stateNode;
  const pendingLanes = read(root, 'pendingLanes');
  const hasPausedRenders = !!read(root, 'pausedRenders');
  // Parents before their children.
  const order = [];
  const waiting = [rootFiber];
  const hidden = new Set();
  while (waiting.length > 0) {
    const fiber = waiting.pop();
    order.push(fiber);
    if (
      hidden.has(fiber.return) ||
      (fiber.tag === OffscreenComponent &&
        read(fiber, 'memoizedState') !== null)
    ) {
      hidden.add(fiber);
    }
    for (let child = fiber.child; child !== null; child = child.sibling) {
      waiting.push(child);
    }
  }
  // What still has to happen in each tree.
  const lanesOfTrees = new Map();
  while (order.length > 0) {
    const parent = order.pop();
    const forgottenItself =
      getExpectedFlags(parent, read) & ~read(parent, 'flags');
    if (forgottenItself !== 0) {
      missing.push(
        `${describe(parent, read)} doesn't say that it has ` +
          nameFlags(forgottenItself)
      );
    }
    if (!hidden.has(parent) && !hasPausedRenders && hasOldValue(parent, read)) {
      missing.push(`${describe(parent, read)} has an old value of a context`);
    }
    // What's hidden only counts once it's shown. Everything that goes through a tree looks into
    // an Offscreen that's hidden, whatever its flags say.
    const isHiding =
      parent.tag === OffscreenComponent &&
      read(parent, 'memoizedState') !== null;
    let flagsToKnow = isHiding ? 0 : allFlags;
    if (parent.tag === HostComponent || parent.tag === HostSingleton) {
      flagsToKnow &= ~ViewTransitionStatic;
    }
    const known = read(parent, 'subtreeFlags');
    const knownLanes = read(parent, 'childLanes');
    let found = 0;
    let foundLanes = 0;
    for (let child = parent.child; child !== null; child = child.sibling) {
      const flags =
        (read(child, 'flags') | read(child, 'subtreeFlags')) & flagsToKnow;
      const lanes = lanesOfTrees.get(child);
      found |= flags;
      foundLanes |= lanes;
      if ((flags & ~known) !== 0) {
        missing.push(
          `${describe(parent, read)} doesn't know that there's ` +
            `${nameFlags(flags & ~known)} in ${describe(child, read)}`
        );
      }
      // An update that waits is only in the root and its own fiber at first. What's hidden keeps
      // its lanes for itself until it shows again, and while a render is paused, a commit can
      // have finished some of them.
      const forgottenLanes = lanes & ~knownLanes & ~pendingLanes;
      if (forgottenLanes !== 0 && !hidden.has(parent) && !hasPausedRenders) {
        missing.push(
          `${describe(parent, read)} doesn't know about the lanes ` +
            `${forgottenLanes} in ${describe(child, read)}`
        );
      }
    }
    const waitingLanes = getWaitingLanes(parent, pendingLanes, read);
    const forgottenOwnLanes =
      waitingLanes & ~read(parent, 'lanes') & ~pendingLanes;
    if (forgottenOwnLanes !== 0 && !hidden.has(parent) && !hasPausedRenders) {
      missing.push(
        `${describe(parent, read)} has an update with the lanes ` +
          `${forgottenOwnLanes}, but doesn't say so`
      );
    }
    lanesOfTrees.set(parent, isHiding ? 0 : foundLanes | waitingLanes);
    if (
      (known & flagsToKnow & ~found) !== 0 ||
      (knownLanes & ~foundLanes) !== 0 ||
      (read(parent, 'lanes') & ~waitingLanes) !== 0
    ) {
      tooMuch++;
    }
  }
  return {missing, tooMuch};
}

module.exports = {checkFiberTree, namesOfFlags};

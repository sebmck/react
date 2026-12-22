'use strict';

/**
 * Lets time pass in random apps, because some of what React does depends on it:
 *
 * - a transition that waits for too long expires, and then nothing can interrupt it
 * - a SuspenseList stops if its rows take too long, and renders the others later
 * - content that's ready soon after other content waits for a moment before it's shown
 * - data can arrive while something else renders
 *
 * How long a build takes depends on how much it renders, and that can be different. So two
 * builds only have to show the same once everything is done, but not in the same order.
 *
 * It also checks each build by itself: after everything is done, the state of each component
 * has to be the number of updates that it got.
 */

// In milliseconds. React lets transitions wait for 5,000 and updates for 250, gives a
// render 500, and shows content at most every 300.
const RENDER_TIMES = [0, 0, 0, 5, 40, 120, 300, 700];
const DELAYS = [0, 10, 60, 200, 310, 700, 5100];

// If one of these updates, it can remove what's in it or start it again.
const CHANGES_STRUCTURE = new Set([
  ...['list', 'toggle', 'memorows', 'newkey', 'keyed', 'bigadd', 'image'],
  ...['portal', 'single', 'children', 'ref', 'error', 'throws', 'longlists'],
]);

const SKIPPED_BY_NEXT = 'view transitions that were skipped by the next one';

const HOST_ROOT = 3;
const SUSPENSE_LIST = 19;

// Always the same for a component, so that it's slow in each build.
function getRenderTime(id) {
  let hash = 7;
  for (let i = 0; i < id.length; i++) {
    hash = (hash * 31 + id.charCodeAt(i)) % 1000003;
  }
  return RENDER_TIMES[hash % RENDER_TIMES.length];
}

// Notices what happens because of the time, to know if the apps really get there.
function watchTime() {
  const counts = {
    'transitions and updates that expired': 0,
    'lists that stopped because of the time': 0,
    'content that waited before it was shown': 0,
    'retries that were interrupted': 0,
    'steps that never ended': 0,
    'view transitions': 0,
    // An urgent update can skip one, but it doesn't start another. So this is a bug, unless
    // the next one had already waited for a minute. Then React doesn't wait any longer.
    [SKIPPED_BY_NEXT]: 0,
  };
  let root = null;
  let wasExpired = false;
  // For the function that sets it: how many updates there were, and what it shows.
  const states = new Map();
  const getState = setState => {
    if (!states.has(setState)) {
      states.set(setState, {id: null, updates: 0, shown: 0});
    }
    return states.get(setState);
  };
  const hook = {
    supportsFiber: true,
    inject: () => 1,
    onScheduleFiberRoot() {},
    onCommitFiberUnmount() {},
    onPostCommitFiberRoot() {},
    onCommitFiberRoot(_, committedRoot) {
      root = committedRoot;
      const fibers = [root.current];
      while (fibers.length > 0) {
        const fiber = fibers.pop();
        // It only has a lane itself if it has to come back for the other rows.
        if (fiber.tag === SUSPENSE_LIST && fiber.lanes !== 0) {
          counts['lists that stopped because of the time']++;
        }
        for (let child = fiber.child; child !== null; child = child.sibling) {
          fibers.push(child);
        }
      }
    },
  };
  return {
    hook,
    counts,
    renderCount: 0,
    // What each path is.
    kinds: new Map(),
    // Whether an update of one of them can remove the other one. The first one has to be
    // around it, and something from there on has to change its structure.
    canRemove(around, inside) {
      if (!inside.startsWith(around) || !/[/#]/.test(inside[around.length])) {
        return false;
      }
      for (let end = around.length; end < inside.length; end++) {
        const kind = this.kinds.get(inside.slice(0, end));
        if (/[/#]/.test(inside[end]) && CHANGES_STRUCTURE.has(kind)) {
          return true;
        }
      }
      return false;
    },
    changesStructure(id) {
      for (const [path, kind] of this.kinds) {
        if (CHANGES_STRUCTURE.has(kind) && path.startsWith(id)) {
          return true;
        }
      }
      return false;
    },
    // Whether something in both can be removed and added again between the two.
    changeTheSame(id, other, before) {
      if (id === other) {
        return before.includes(id) && this.changesStructure(id);
      }
      const isAround = id.startsWith(other) || other.startsWith(id);
      return (
        isAround && this.changesStructure(id.length > other.length ? id : other)
      );
    },
    // If something is removed and added again, an update before that is gone. That depends
    // on the time, so it's not in the same step. It can also be removed and added between
    // two updates, or both can be shown at once.
    pickIndependent(ids, updated) {
      const before = [...updated];
      return ids.filter(id => {
        const isIndependent = ![...before, ...updated].some(
          other =>
            this.canRemove(id, other) ||
            this.canRemove(other, id) ||
            this.changeTheSame(id, other, before)
        );
        if (isIndependent) {
          updated.add(id);
        }
        return isIndependent;
      });
    },
    // The paths of all Suspense boundaries so far.
    boundaries: new Set(),
    onUpdate(setState) {
      getState(setState).updates++;
    },
    onShow(id, setState, shown) {
      Object.assign(getState(setState), {id, shown});
    },
    findLostUpdates(isMounted) {
      const lost = [];
      states.forEach(({id, updates, shown}, setState) => {
        if (id !== null && updates !== shown && isMounted(id, setState)) {
          lost.push(`${id} got ${updates} updates, but its state is ${shown}`);
        }
      });
      return lost;
    },
    onRender() {
      this.renderCount++;
      if (root !== null && root.current.tag === HOST_ROOT) {
        const isExpired = root.expiredLanes !== 0;
        if (isExpired && !wasExpired) {
          counts['transitions and updates that expired']++;
        }
        wasExpired = isExpired;
      }
    },
    onTimeout(delay) {
      if (delay > 10 && delay <= 300) {
        counts['content that waited before it was shown']++;
      }
    },
    onInterruptedRetry() {
      counts['retries that were interrupted']++;
    },
    onViewTransition(skipsAnotherOne) {
      counts['view transitions']++;
      if (skipsAnotherOne) {
        counts[SKIPPED_BY_NEXT]++;
      }
    },
    onNeverEnds() {
      counts['steps that never ended']++;
    },
  };
}

// If React waits for a promise, it stops and continues with another task. In a browser,
// the promise can settle in between. The mock Scheduler would run that task at once, and
// then React would only stop again, forever.
function letPromisesSettle(Scheduler, time) {
  const {unstable_scheduleCallback: schedule} = Scheduler;
  const wrap = (priority, callback) => {
    let count = 0;
    let lastRenderCount = -1;
    const run = task => didTimeout => {
      const next = task(didTimeout);
      if (typeof next !== 'function') {
        return next;
      }
      count = time.renderCount === lastRenderCount ? count + 1 : 0;
      lastRenderCount = time.renderCount;
      if (count < 10) {
        return run(next);
      }
      count = 0;
      Promise.resolve().then(() => schedule(priority, run(next)));
      return null;
    };
    return run(callback);
  };
  Scheduler.unstable_scheduleCallback = (priority, callback, options) =>
    schedule(priority, wrap(priority, callback), options);
}

// Like in a browser, there's only one at a time. It first waits for the next frame, and
// then it takes a while.
function installSlowViewTransitions(document, clock, time) {
  let running = null;
  // Until the code that skipped one is done.
  let didJustSkip = false;
  document.startViewTransition = ({update}) => {
    if (running !== null) {
      running.skipTransition();
    }
    time.onViewTransition(didJustSkip);
    didJustSkip = false;
    let isReady = false;
    let finish;
    let fail;
    const transition = {
      ready: new Promise((resolve, reject) => {
        fail = reject;
        clock.setTimeout(async () => {
          if (!isReady) {
            isReady = true;
            await update();
            resolve();
            clock.setTimeout(finish, 250);
          }
        }, 16);
      }),
      finished: new Promise(resolve => {
        finish = () => {
          if (running === transition) {
            running = null;
          }
          resolve();
        };
      }),
      skipTransition() {
        if (!isReady) {
          isReady = true;
          didJustSkip = true;
          Promise.resolve().then(() => {
            didJustSkip = false;
            update();
          });
          const error = new Error('Transition was skipped');
          error.name = 'AbortError';
          fail(error);
        }
        finish();
      },
    };
    running = transition;
    return transition;
  };
}

function pickDelay(random) {
  return DELAYS[random(DELAYS.length)];
}

module.exports = {
  getRenderTime,
  watchTime,
  letPromisesSettle,
  installSlowViewTransitions,
  pickDelay,
  SKIPPED_BY_NEXT,
};

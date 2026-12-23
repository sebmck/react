'use strict';

// `act` for React's production files. production-build.js puts it into a copy of a build.
//
// In development, React gives its tasks to `act` while that runs. In production it doesn't
// know about it. So this gives it a Scheduler, queueMicrotask and setTimeout that do the same
// thing. Outside of `act` they call the original ones. What `act` itself
// does is the same as in packages/react/src/ReactAct.js, without its warnings.

// Tests can load React several times, and `act` has to know all of them.
const key = Symbol.for('react.production-act');
const state = (globalThis[key] = globalThis[key] || {
  queue: null,
  depth: 0,
  isFlushing: false,
  errors: [],
  // What an `act` that nobody awaited left, because it waits for data.
  leftTasks: [],
  scheduleCallback: null,
});

// -----------------------------------------------------------------------------
// What React's production files get instead of the original
// -----------------------------------------------------------------------------

function addTask(callback) {
  const task = {callback};
  state.queue.push(task);
  return task;
}

// The next `act` goes on with these, or the Scheduler if there's none before that. In
// development, they'd be lost, but there a warning says that the test has to await it.
function leaveTasks(tasks) {
  for (const task of tasks) {
    if (task.callback === null) {
      continue;
    }
    state.leftTasks.push(task);
    const run = didTimeout => {
      if (!state.leftTasks.includes(task) || task.callback === null) {
        return;
      }
      let continuation;
      try {
        continuation = (0, task.callback)(didTimeout);
      } finally {
        if (typeof continuation === 'function' && task.callback !== null) {
          task.callback = continuation;
        } else {
          // It's done, or it threw. Someone can still await its `act`.
          task.callback = null;
          state.leftTasks = state.leftTasks.filter(left => left !== task);
        }
      }
      return task.callback !== null ? run : undefined;
    };
    state.scheduleCallback(3, run);
  }
}

const actTasks = new WeakSet();

const originalQueueMicrotask = globalThis.queueMicrotask;
state.queueMicrotask = callback => {
  let didRun = false;
  const runOnce = () => {
    if (!didRun) {
      didRun = true;
      callback();
    }
  };
  if (state.queue !== null) {
    addTask(runOnce);
  }
  if (typeof originalQueueMicrotask === 'function') {
    originalQueueMicrotask(runOnce);
  } else {
    Promise.resolve().then(runOnce);
  }
};

exports.wrapScheduler = Scheduler => {
  const {
    unstable_scheduleCallback: scheduleCallback,
    unstable_cancelCallback: cancelCallback,
    unstable_shouldYield: shouldYield,
  } = Scheduler;
  state.scheduleCallback = scheduleCallback;
  Scheduler.unstable_scheduleCallback = (priority, callback, options) => {
    if (state.queue === null) {
      return scheduleCallback(priority, callback, options);
    }
    const task = addTask(callback);
    actTasks.add(task);
    return task;
  };
  Scheduler.unstable_cancelCallback = task => {
    if (actTasks.has(task)) {
      task.callback = null;
    } else {
      cancelCallback(task);
    }
  };
  // `act` renders without a break. If a task has more to do then, it waits for data.
  Scheduler.unstable_shouldYield = () => !state.isFlushing && shouldYield();
};

// React reads these when it loads. Returns a function that puts the original ones back.
exports.replaceGlobals = isTestRenderer => {
  const original = {};
  const replace = (name, value) => {
    original[name] = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, {
      configurable: true,
      writable: true,
      value,
    });
  };
  const {setTimeout, clearTimeout} = globalThis;

  replace('queueMicrotask', state.queueMicrotask);
  // React only waits like this before it shows more content after a fallback. In
  // development, it doesn't wait in `act`.
  const timers = new WeakSet();
  replace('setTimeout', (callback, ...rest) => {
    if (state.queue === null) {
      return setTimeout(callback, ...rest);
    }
    const task = addTask(() => callback());
    timers.add(task);
    return task;
  });
  replace('clearTimeout', timer => {
    if (typeof timer === 'object' && timer !== null && timers.has(timer)) {
      timer.callback = null;
    } else {
      clearTimeout(timer);
    }
  });
  // The test renderer has no options for errors that no error boundary catches.
  if (isTestRenderer) {
    replace('reportError', error => {
      if (state.queue !== null) {
        state.errors.push(error);
      } else {
        reportUncaughtError(error);
      }
    });
  }
  return () => {
    for (const name in original) {
      if (original[name] === undefined) {
        delete globalThis[name];
      } else {
        Object.defineProperty(globalThis, name, original[name]);
      }
    }
  };
};

// `act` throws errors that no error boundary catches.
exports.wrapRoots = renderer => {
  const wrap = (name, optionsIndex) => {
    const original = renderer[name];
    if (typeof original !== 'function') {
      return;
    }
    renderer[name] = (...args) => {
      const options = args[optionsIndex];
      const onUncaughtError =
        (options && options.onUncaughtError) || reportUncaughtError;
      args[optionsIndex] = {
        ...options,
        onUncaughtError(error, info) {
          if (state.queue !== null) {
            state.errors.push(error);
          } else {
            onUncaughtError(error, info);
          }
        },
      };
      return original(...args);
    };
  };
  wrap('createRoot', 1);
  wrap('hydrateRoot', 2);
};

// This is what React does without the option.
function reportUncaughtError(error) {
  if (typeof reportError === 'function') {
    reportError(error);
  } else if (
    typeof window === 'object' &&
    typeof window.ErrorEvent === 'function'
  ) {
    const event = new window.ErrorEvent('error', {
      bubbles: true,
      cancelable: true,
      message:
        typeof error === 'object' &&
        error !== null &&
        typeof error.message === 'string'
          ? String(error.message)
          : String(error),
      error,
    });
    if (window.dispatchEvent(event)) {
      console.error(error);
    }
  } else if (
    typeof process === 'object' &&
    typeof process.emit === 'function'
  ) {
    process.emit('uncaughtException', error);
  } else {
    console.error(error);
  }
}

// -----------------------------------------------------------------------------
// act
// -----------------------------------------------------------------------------

function combineErrors(errors) {
  return errors.length > 1 && typeof AggregateError === 'function'
    ? new AggregateError(errors)
    : errors[0];
}

function takeErrors() {
  return combineErrors(state.errors.splice(0));
}

const timers = (() => {
  try {
    // Fake timers don't replace this one. Not `require`, so that bundlers ignore it.
    return module['require']('timers');
  } catch {
    return null;
  }
})();

function queueMacrotask(callback) {
  if (timers && timers.setImmediate) {
    timers.setImmediate(callback);
  } else {
    const channel = new MessageChannel();
    channel.port1.onmessage = () => {
      channel.port1.close();
      callback();
    };
    channel.port2.postMessage(undefined);
  }
}

function flush(queue) {
  if (state.isFlushing) {
    return;
  }
  state.isFlushing = true;
  let i = 0;
  try {
    for (; i < queue.length; i++) {
      const task = queue[i];
      if (task.callback === null) {
        continue;
      }
      // If there's still more to do after that many times, it waits for data. Maybe that's
      // there already, and then it goes on in a microtask.
      for (let times = 0; times < 50; times++) {
        const continuation = (0, task.callback)(false);
        if (typeof continuation !== 'function' || task.callback === null) {
          task.callback = null;
          break;
        }
        task.callback = continuation;
      }
      if (task.callback !== null) {
        queue.splice(0, i);
        return;
      }
    }
    queue.length = 0;
  } catch (error) {
    queue.splice(0, i + 1);
    state.errors.push(error);
  } finally {
    state.isFlushing = false;
  }
}

function flushUntilDone(value, resolve, reject) {
  const {queue} = state;
  if (queue !== null) {
    if (queue.length > 0) {
      flush(queue);
      if (state.errors.length === 0) {
        queueMacrotask(() => flushUntilDone(value, resolve, reject));
        return;
      }
    } else {
      state.queue = null;
    }
  }
  if (state.errors.length > 0) {
    reject(takeErrors());
  } else {
    resolve(value);
  }
}

exports.act = callback => {
  const depth = state.depth;
  const isOutermost = depth === 0 && !state.isFlushing;
  state.depth++;
  const queue = (state.queue = state.queue || state.leftTasks.splice(0));
  let result;
  try {
    result = callback();
  } catch (error) {
    state.errors.push(error);
  }
  if (state.errors.length > 0) {
    const error = takeErrors();
    state.depth = depth;
    if (isOutermost) {
      flush(queue);
      if (queue.length === 0) {
        state.queue = null;
      }
      if (state.errors.length > 0) {
        throw combineErrors([error, takeErrors()]);
      }
    }
    throw error;
  }
  if (
    typeof result === 'object' &&
    result !== null &&
    typeof result.then === 'function'
  ) {
    return {
      then(resolve, reject) {
        result.then(
          value => {
            state.depth = depth;
            if (!isOutermost) {
              resolve(value);
              return;
            }
            flush(queue);
            if (state.errors.length > 0) {
              reject(takeErrors());
            }
            queueMacrotask(() => flushUntilDone(value, resolve, reject));
          },
          reason => {
            const error = state.errors.length > 0 ? takeErrors() : reason;
            state.depth = depth;
            if (!isOutermost) {
              reject(error);
              return;
            }
            flush(queue);
            queueMacrotask(() =>
              flushUntilDone(
                undefined,
                () => reject(error),
                other => reject(combineErrors([error, other]))
              )
            );
          }
        );
      },
    };
  }
  state.depth = depth;
  if (isOutermost) {
    flush(queue);
    state.queue = null;
    leaveTasks(queue);
  }
  if (state.errors.length > 0) {
    throw takeErrors();
  }
  return {
    then(resolve, reject) {
      if (isOutermost) {
        state.leftTasks = state.leftTasks.filter(task => !queue.includes(task));
        state.queue = queue;
        queueMacrotask(() => flushUntilDone(result, resolve, reject));
      } else {
        resolve(result);
      }
    },
  };
};

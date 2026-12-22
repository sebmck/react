'use strict';

// Replaces the timers of the browser. They use the time of the mock Scheduler, so
// that nothing depends on how fast this computer is.
function createClock(getTime) {
  let lastId = 0;
  const timers = new Map();
  return {
    setTimeout(callback, delay = 0, ...args) {
      timers.set(++lastId, {
        callback: () => callback(...args),
        time: getTime() + Math.max(0, delay),
      });
      return lastId;
    },
    clearTimeout(id) {
      timers.delete(id);
    },
    hasTimers: () => timers.size > 0,
    runDueTimers() {
      const due = [...timers]
        .filter(([, timer]) => timer.time <= getTime())
        .sort(([, a], [, b]) => a.time - b.time);
      for (const [id, {callback}] of due) {
        // One of the others can have removed it.
        if (timers.delete(id)) {
          callback();
        }
      }
    },
  };
}

module.exports = {createClock};

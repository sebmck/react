// A browser's event loop with a clock that only moves when something says that it took
// time. The page is a real one, but whatever else runs on the machine makes no difference:
// the same seed gives the same result.
//
// It has to load before React, which keeps the functions that it finds.

const FRAME_MS = 1000 / 60;
// Creating or changing a node, and layout and paint for each node that changed.
const NODE_MS = 0.0005;
const PAINT_MS = 1;
const PAINT_PER_NODE_MS = 0.004;
const TIME_LIMIT_MS = 120000;

// Chromium doesn't start other tasks between an input and the frame that shows its result.
const {paintsAfterInput} = window.simulationOptions;

const realChannel = new MessageChannel();
const realPostMessage = realChannel.port2.postMessage.bind(realChannel.port2);

let now = 0;
let order = 0;
let tasks = [];
let inputs = [];
let frameCallbacks = [];
let changedNodes = 0;
let isInputWaitingForPaint = false;
let onPaint = [];

const advance = ms => {
  now += ms;
};

function addTask(time, run) {
  const task = {time, order: order++, run};
  tasks.push(task);
  return task.order;
}

performance.now = () => now;
Date.now = () => Math.floor(now);

window.setTimeout = (callback, ms = 0, ...args) =>
  addTask(now + Math.max(ms, 1), () => callback(...args)) + 1;
window.clearTimeout = id => {
  tasks = tasks.filter(task => task.order !== id - 1);
};
window.requestAnimationFrame = callback => {
  frameCallbacks.push(callback);
  return frameCallbacks.length;
};
Object.defineProperty(navigator, 'scheduling', {
  value: {isInputPending: () => inputs.some(input => input.time <= now)},
});
window.MessageChannel = class {
  constructor() {
    this.port1 = {onmessage: null};
    this.port2 = {
      postMessage: data => addTask(now, () => this.port1.onmessage({data})),
    };
  }
};

for (const [prototype, names] of [
  [
    Node.prototype,
    ['appendChild', 'insertBefore', 'removeChild', 'replaceChild'],
  ],
  [Element.prototype, ['setAttribute', 'removeAttribute']],
  [Document.prototype, ['createElement', 'createTextNode']],
]) {
  for (const name of names) {
    const original = prototype[name];
    prototype[name] = function (...args) {
      now += NODE_MS;
      changedNodes++;
      return original.apply(this, args);
    };
  }
}
for (const [prototype, name] of [
  [Node.prototype, 'textContent'],
  [CharacterData.prototype, 'data'],
  [Node.prototype, 'nodeValue'],
]) {
  const {get, set} = Object.getOwnPropertyDescriptor(prototype, name);
  Object.defineProperty(prototype, name, {
    configurable: true,
    get,
    set(value) {
      now += NODE_MS;
      changedNodes++;
      set.call(this, value);
    },
  });
}

// Runs a task and all of its microtasks.
function run(task) {
  return new Promise((resolve, reject) => {
    realChannel.port1.onmessage = resolve;
    try {
      task();
    } catch (error) {
      reject(error);
      return;
    }
    realPostMessage(null);
  });
}

function takeNext(list) {
  let next = null;
  for (const item of list) {
    if (
      item.time <= now &&
      (next === null ||
        item.time < next.time ||
        (item.time === next.time && item.order < next.order))
    ) {
      next = item;
    }
  }
  if (next !== null) {
    list.splice(list.indexOf(next), 1);
  }
  return next;
}

let lastFrame = 0;

async function paint() {
  lastFrame = Math.floor(now / FRAME_MS);
  const callbacks = frameCallbacks;
  frameCallbacks = [];
  await run(() => callbacks.forEach(callback => callback(now)));
  const start = now;
  now += PAINT_MS + changedNodes * PAINT_PER_NODE_MS;
  window.activity.push(['layout and paint', start, now]);
  changedNodes = 0;
  isInputWaitingForPaint = false;
  const waiting = onPaint;
  onPaint = [];
  waiting.forEach(callback => callback(now));
}

async function runUntil(isDone) {
  const limit = now + TIME_LIMIT_MS;
  while (!isDone()) {
    if (now > limit) {
      throw new Error('The scenario took more than two minutes.');
    }
    const input = takeNext(inputs);
    if (input !== null) {
      await input.start();
      continue;
    }
    const needsPaint = changedNodes > 0 || frameCallbacks.length > 0;
    if (
      (needsPaint || onPaint.length > 0) &&
      Math.floor(now / FRAME_MS) > lastFrame
    ) {
      await paint();
      continue;
    }
    const nextFrame = (Math.floor(now / FRAME_MS) + 1) * FRAME_MS + 1e-6;
    if (paintsAfterInput && isInputWaitingForPaint) {
      now = nextFrame;
      continue;
    }
    const task = takeNext(tasks);
    if (task !== null) {
      await run(task.run);
      continue;
    }
    // Nothing to do. Go to when something happens.
    now = Math.min(
      ...tasks.map(it => it.time),
      ...inputs.map(it => it.time),
      needsPaint || onPaint.length > 0 ? nextFrame : Infinity
    );
    if (now === Infinity) {
      throw new Error('The page waits for something that never happens.');
    }
  }
}

function createRandom(seed) {
  let state = seed;
  return () => {
    state = (state * 48271) % 2147483647;
    return state / 2147483647;
  };
}

const setValue = Object.getOwnPropertyDescriptor(
  HTMLInputElement.prototype,
  'value'
).set;

function dispatchInput(target) {
  if (target === 'field') {
    const field = document.getElementById('field');
    field.dispatchEvent(
      new KeyboardEvent('keydown', {key: 'a', bubbles: true, cancelable: true})
    );
    setValue.call(field, field.value.length > 20 ? '' : field.value + 'a');
    field.dispatchEvent(new InputEvent('input', {bubbles: true}));
  } else {
    document
      .getElementById(target)
      .dispatchEvent(
        new MouseEvent('click', {bubbles: true, cancelable: true})
      );
  }
}

window.simulatedBrowser = {
  advance,
  // Runs a scenario several times, with an input at random moments.
  async simulate(name, times, targets, seed) {
    const random = createRandom(seed);
    const interactions = [];
    let totalTime = 0;
    await run(() => window.prepareScenario(name));
    for (let i = 0; i < times; i++) {
      let isFinished = false;
      let failure = null;
      window.runScenario(name).then(
        ms => {
          totalTime += ms;
          isFinished = true;
        },
        error => {
          failure = error;
        }
      );
      const scheduleInput = () => {
        const time = now + 20 + random() * 250;
        const target = targets[Math.floor(random() * targets.length)];
        const start = async () => {
          if (!window.isBusy) {
            // It was too late for this one.
            scheduleInput();
            return;
          }
          const interaction = {target, time, start: now};
          await run(() => dispatchInput(target));
          isInputWaitingForPaint = true;
          interaction.end = now;
          interactions.push(interaction);
          requestAnimationFrame(() => {
            interaction.frame = now;
          });
          onPaint.push(painted => {
            interaction.painted = painted;
          });
          scheduleInput();
        };
        inputs = [{time, order: order++, start}];
      };
      scheduleInput();
      await run(() => {});
      await runUntil(() => {
        if (failure !== null) {
          throw failure;
        }
        return isFinished && onPaint.length === 0;
      });
      inputs = [];
    }
    return {
      interactions,
      totalTime,
      activity: window.activity,
      milestones: window.milestones,
    };
  },
};

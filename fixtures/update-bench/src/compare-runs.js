'use strict';

/**
 * What a random tester needs to compare two builds of React: numbers that are
 * the same for the same seed, a fresh copy of React for each app, and code that
 * finds and prints the first step that was different.
 */

const fs = require('fs');
const path = require('path');
const esbuild = require('esbuild');
// This comes from the root of the repository.
const {diff} = require('jest-diff');

const MAX_DIFF_LINES = 40;

// The same seed always gives the same numbers, so both builds get the same app
// and the same updates. `random(n)` is a whole number from 0 to n - 1.
function createRandom(seed) {
  let state = seed * 7919 + 1;
  return n => {
    state = (state * 48271) % 2147483647;
    return state % n;
  };
}

// Puts one build into a single script. Running that gives a fresh copy of React,
// so each app starts without anything from the one before.
async function loadVersion(name, folder, isDevelopment = false) {
  const result = await esbuild.build({
    stdin: {
      contents: `module.exports = {
        React: require('react'),
        ReactDOM: require('react-dom'),
        ReactDOMClient: require('react-dom/client'),
        Scheduler: require('scheduler'),
      };`,
      resolveDir: folder,
    },
    // React DOM requires these too, and has to get the same ones.
    alias: {
      react: path.join(folder, 'react'),
      'react-dom': path.join(folder, 'react-dom'),
      scheduler: path.join(folder, 'scheduler/unstable_mock.js'),
    },
    define: {
      'process.env.NODE_ENV': isDevelopment ? '"development"' : '"production"',
    },
    bundle: true,
    write: false,
    format: 'iife',
    globalName: 'version',
  });
  const code = result.outputFiles[0].text + '\nreturn version;';
  return {name, folder, createReact: new Function(code)};
}

// Loads each build that `yarn build-decisions` made.
async function loadDecisions(folder, load) {
  if (folder === undefined) {
    return [];
  }
  // The one with all of them comes last, because it says the least.
  const names = fs
    .readdirSync(folder)
    .sort((a, b) => a.length - b.length || a.localeCompare(b));
  return Promise.all(names.map(name => load(name, path.resolve(folder, name))));
}

// React expects a browser, so this puts the globals it uses in place. Returns a
// function that puts the previous ones back.
function installGlobals(globals) {
  const previous = new Map();
  for (const name in globals) {
    previous.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, {
      value: globals[name],
      configurable: true,
      writable: true,
    });
  }
  return () => {
    previous.forEach((descriptor, name) => {
      if (descriptor === undefined) {
        delete globalThis[name];
      } else {
        Object.defineProperty(globalThis, name, descriptor);
      }
    });
  };
}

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

function areListsEqual(a, b) {
  return a.length === b.length && a.every((item, i) => item === b[i]);
}

function splitHTML(html) {
  return html.replace(/></g, '>\n<').split('\n');
}

function compareStep(a, b) {
  if (!a || !b || a.description !== b.description) {
    // The updates are picked from what's mounted, so something was different
    // before, and the rest can't be compared.
    return {
      kind: 'different steps',
      a: [a ? a.description : 'no more steps'],
      b: [b ? b.description : 'no more steps'],
    };
  }
  if (a.html !== b.html) {
    return {kind: 'different DOM', a: splitHTML(a.html), b: splitHTML(b.html)};
  }
  for (const name of ['elements', 'inputs', 'errors']) {
    if (!areListsEqual(a[name], b[name])) {
      return {kind: `different ${name}`, a: a[name], b: b[name]};
    }
  }
  if (!areListsEqual(a.log, b.log)) {
    const isSameWhenSorted = areListsEqual(
      [...a.log].sort(),
      [...b.log].sort()
    );
    return {
      kind: isSameWhenSorted ? 'different order' : 'different log',
      a: a.log,
      b: b.log,
    };
  }
  return null;
}

// Only finds the first one, because what's after it is often a result of it.
function findDifference(runA, runB) {
  const stepCount = Math.max(runA.steps.length, runB.steps.length);
  for (let i = 0; i < stepCount; i++) {
    const difference = compareStep(runA.steps[i], runB.steps[i]);
    if (difference !== null) {
      const step = runA.steps[i] || runB.steps[i];
      return {...difference, stepIndex: i, description: step.description};
    }
  }
  return null;
}

// Prints what's only in a with a minus, and what's only in b with a plus.
function printLineDifference(a, b) {
  const lines = diff(a.join('\n'), b.join('\n'), {
    aAnnotation: 'a',
    bAnnotation: 'b',
    contextLines: 2,
    expand: false,
  }).split('\n');
  const shown = lines.slice(0, MAX_DIFF_LINES);
  if (shown.length < lines.length) {
    shown.push(`(${lines.length - shown.length} more lines)`);
  }
  console.log(shown.map(line => ('    ' + line).trimEnd()).join('\n'));
}

function printDifferences(differences, maxShown) {
  for (const difference of differences.slice(0, maxShown)) {
    const {seed, kind, stepIndex, description, a, b} = difference;
    console.log(`\nSeed ${seed}, step ${stepIndex}: ${kind}`);
    console.log(`  The step: ${description}\n`);
    printLineDifference(a, b);
  }
  if (differences.length > maxShown) {
    console.log(
      `\n${differences.length - maxShown} more are different. ` +
        'Use SHOW=<number> to see them.'
    );
  }
}

function printEveryStep(seed, runA, runB) {
  console.log(`\nSeed ${seed}`);
  runA.steps.forEach((step, i) => {
    const difference = compareStep(step, runB.steps[i]);
    const result = difference === null ? 'same' : difference.kind;
    console.log(`  ${i}. ${step.description}: ${result}`);
  });
}

module.exports = {
  createRandom,
  createClock,
  loadVersion,
  loadDecisions,
  installGlobals,
  compareStep,
  findDifference,
  printDifferences,
  printEveryStep,
};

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
const {createClock} = require('./clock');
const {getLoadedFiles} = require('./loaded-files');

// The scorecard needs all of them, to know if a difference is still the same one.
const MAX_DIFF_LINES = Number(process.env.DIFF_LINES || 40);

// The same seed always gives the same numbers, so both builds get the same app
// and the same updates. `random(n)` is a whole number from 0 to n - 1.
function createRandom(seed) {
  let state = seed * 7919 + 1;
  const random = n => {
    state = (state * 48271) % 2147483647;
    return state % n;
  };
  // For searches that go through a list.
  random.seed = seed;
  return random;
}

const COMMIT_HOOK = 'commit-hook';

// Each commit calls this last, except for passive effects. React keeps the function when it
// loads, so this has to be a module that loads before it.
function createCommitHook(folder) {
  return {
    name: COMMIT_HOOK,
    setup(build) {
      build.onResolve({filter: /^scheduler that says/}, () => ({
        path: 'scheduler',
        namespace: COMMIT_HOOK,
      }));
      build.onLoad({filter: /./, namespace: COMMIT_HOOK}, () => ({
        contents: `const Scheduler = require('scheduler');
        const {unstable_requestPaint: requestPaint} = Scheduler;
        Scheduler.unstable_requestPaint = () => {
          globalThis.onReactCommit?.();
          requestPaint();
        };
        module.exports = Scheduler;`,
        resolveDir: folder,
      }));
    },
  };
}

// Puts one build into a single script. Running that gives a fresh copy of React,
// so each app starts without anything from the one before.
async function loadVersion(name, givenFolder, isDevelopment = false) {
  // The real one, because that's what esbuild says for each file.
  const folder = fs.realpathSync(givenFolder);
  const result = await esbuild.build({
    stdin: {
      contents: `import Scheduler from 'scheduler that says when React commits';
      import * as React from 'react';
      import * as ReactDOM from 'react-dom';
      import * as ReactDOMClient from 'react-dom/client';
      export {React, ReactDOM, ReactDOMClient, Scheduler};`,
      resolveDir: folder,
    },
    plugins: [createCommitHook(folder)],
    // Like in node_modules, so that this gets the files that apps get with a bundler. That's
    // ES modules, and CommonJS for React today.
    nodePaths: [folder],
    conditions: ['module', isDevelopment ? 'development' : 'production'],
    // React DOM requires this too, and has to get the same one.
    alias: {scheduler: path.join(folder, 'scheduler/unstable_mock.js')},
    define: {
      'process.env.NODE_ENV': isDevelopment ? '"development"' : '"production"',
    },
    bundle: true,
    write: false,
    metafile: true,
    format: 'iife',
    globalName: 'version',
  });
  // Another React could be in a node_modules above the build.
  for (const input in result.metafile.inputs) {
    if (
      input !== '<stdin>' &&
      !input.startsWith(COMMIT_HOOK) &&
      !path.resolve(input).startsWith(folder + path.sep)
    ) {
      throw new Error(`${input} isn't in ${folder}, but it was loaded.`);
    }
  }
  // Apps always run ES modules in strict mode.
  const code = `'use strict';\n${result.outputFiles[0].text}\nreturn version;`;
  return {
    name,
    folder,
    files: getLoadedFiles(result.metafile, folder),
    // For a real browser, which has to run it there.
    code,
    createReact: new Function(code),
  };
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
    if (globalThis[name] === globals[name]) {
      // A real browser has these.
      continue;
    }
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

function areListsEqual(a, b) {
  return a.length === b.length && a.every((item, i) => item === b[i]);
}

function splitHTML(html) {
  return html.replace(/></g, '>\n<').split('\n');
}

// Everything that's different in a step. What's different in the page can also be in the log,
// but another bug can be in there too.
function findDifferencesInStep(a, b) {
  if (!a || !b || a.description !== b.description) {
    // The updates are picked from what's mounted, so something was different
    // before, and the rest can't be compared.
    return [
      {
        kind: 'different steps',
        a: [a ? a.description : 'no more steps'],
        b: [b ? b.description : 'no more steps'],
      },
    ];
  }
  const differences = [];
  if (a.html !== b.html) {
    differences.push({
      kind: 'different DOM',
      a: splitHTML(a.html),
      b: splitHTML(b.html),
    });
  }
  // Not every script has all of these.
  for (const name of ['elements', 'inputs', 'errors']) {
    if (a[name] !== undefined && !areListsEqual(a[name], b[name])) {
      differences.push({kind: `different ${name}`, a: a[name], b: b[name]});
    }
  }
  if (!areListsEqual(a.log, b.log)) {
    const isSameWhenSorted = areListsEqual(
      [...a.log].sort(),
      [...b.log].sort()
    );
    differences.push({
      kind: isSameWhenSorted ? 'different order' : 'different log',
      a: a.log,
      b: b.log,
    });
  } else if (a.commits !== undefined && !areListsEqual(a.commits, b.commits)) {
    differences.push({kind: 'different commits', a: a.commits, b: b.commits});
  }
  return differences;
}

function compareStep(a, b) {
  return findDifferencesInStep(a, b)[0] ?? null;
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

// Everything else that's different in these runs, also after the first difference. Much of it
// is often a result of that one. But if only the first one counted, a new bug could hide behind
// a known one.
function findOtherDifferences(runA, runB, {stepIndex, kind}) {
  const others = [];
  const stepCount = Math.max(runA.steps.length, runB.steps.length);
  for (let i = 0; i < stepCount; i++) {
    const found = findDifferencesInStep(runA.steps[i], runB.steps[i]);
    others.push(
      ...found
        .filter(other => i !== stepIndex || other.kind !== kind)
        .map(other => ({...other, stepIndex: i}))
    );
    if (found.some(other => other.kind === 'different steps')) {
      break;
    }
  }
  return others;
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

function printDifference({seed, kind, stepIndex, description, a, b, others}) {
  console.log(`\nSeed ${seed}, step ${stepIndex}: ${kind}`);
  console.log(`  The step: ${description}\n`);
  printLineDifference(a, b);
  if (others === undefined) {
    return;
  }
  const list = others.map(other => `step ${other.stepIndex} (${other.kind})`);
  console.log(
    `\n  Also different: ${list.length > 0 ? list.join(', ') : 'nothing else'}`
  );
  // The scorecard asks for all of it, so that it can tell if it's still the same.
  if (process.env.DIFF_LINES !== undefined) {
    for (const other of others) {
      console.log(`\n  Step ${other.stepIndex}, ${other.kind}`);
      printLineDifference(other.a, other.b);
    }
  }
}

function printDifferences(differences, maxShown) {
  differences.slice(0, maxShown).forEach(printDifference);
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

// Renders this many components. With a half, it goes on after that until something commits.
function workUntil(Scheduler, componentCount) {
  if (componentCount >= 1) {
    Scheduler.unstable_flushNumberOfYields(Math.floor(componentCount));
  }
  if (componentCount % 1 !== 0) {
    Scheduler.unstable_flushUntilNextPaint();
  }
}

// What React does depends on where its renders are stopped. So before a difference counts, an
// app can run again with all stops at other places.
const OTHER_PAUSES = Number(process.env.PAUSES || 0);
const MAX_COMPONENTS_BEFORE_PAUSE = 150;

// Half of them stop each render up to four components earlier or later, and the others after
// any number. Some of the stops are right after a commit.
function createPauses(seed, index) {
  const random = createRandom(seed * 1000 + index);
  return componentCount =>
    (index % 2 === 0
      ? Math.max(0, componentCount + random(9) - 4)
      : random(MAX_COMPONENTS_BEFORE_PAUSE)) + (random(4) === 0 ? 0.5 : 0);
}

const isAboutTheLog = kind => /order|log|commits/.test(kind);

// Whether two steps are the same in what was different at first. If that was the page or its
// fields, the log doesn't matter: it depends even more on the stops.
function hasSameResult(step, otherStep, kind, compare) {
  const difference = compare(step, otherStep);
  return (
    difference === null ||
    (!isAboutTheLog(kind) && isAboutTheLog(difference.kind))
  );
}

// Whether the first version is allowed to do what the second one did: it only has to be stopped
// at other places for that. Then the difference isn't a bug of the second one.
//
// That the second one can also do what the first one did proves nothing. Every bug that needs
// a pause looks like that. So it's only printed, because it says that this depends on one.
//
// `run` gets the name of a version and its stops.
async function isOnlyTiming(
  seed,
  {a, b},
  difference,
  run,
  compare = compareStep
) {
  const {stepIndex, kind} = difference;
  // The last one unmounts everything. If they were still different before that, what the
  // second one did has to stay like that in the first one too, and not only be there for a
  // moment. Later updates depend on what's mounted, so the steps can have other names.
  const getEnd = ({steps}) => ({...steps.at(-2), description: ''});
  const differenceAtEnd = compare(getEnd(a), getEnd(b));
  const isLike = (next, other) =>
    hasSameResult(
      next.steps[stepIndex],
      other.steps[stepIndex],
      kind,
      compare
    ) &&
    (differenceAtEnd === null ||
      hasSameResult(
        getEnd(next),
        getEnd(other),
        differenceAtEnd.kind,
        compare
      ));
  let allowed = 0;
  let repeated = 0;
  let avoided = 0;
  for (let i = 0; i < OTHER_PAUSES; i++) {
    allowed += isLike(await run('a', createPauses(seed, i)), b) ? 1 : 0;
    const next = await run('b', createPauses(seed, i));
    repeated += isLike(next, b) ? 1 : 0;
    avoided += isLike(next, a) ? 1 : 0;
  }
  // If the first one hardly ever does it, and the second one often, they're still different.
  const isTiming = allowed > 0 && allowed * 4 >= repeated;
  console.log(
    `Seed ${seed}: with ${OTHER_PAUSES} other pauses, a did what b did ${allowed} times, and ` +
      `b did it again ${repeated} times. ${isTiming ? "So it's only timing" : 'So it stays different'}. ` +
      `b did what a did ${avoided} times`
  );
  return isTiming;
}

module.exports = {
  OTHER_PAUSES,
  isOnlyTiming,
  workUntil,
  createRandom,
  createClock,
  loadVersion,
  loadDecisions,
  installGlobals,
  compareStep,
  findDifference,
  findOtherDifferences,
  printDifference,
  printDifferences,
  printEveryStep,
};

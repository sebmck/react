'use strict';

// Compares an app with React today. A render that pauses after a number of components has got
// further here, because it doesn't start over, and only pauses between components. What's on
// the page between two updates then differs, without anything being wrong. So if a step is
// different, this looks for other places where React today could have paused, that give the
// same page, focus, effects and errors in each step.

// How many components render before each pause. With a half, it goes on until it commits.
const PAUSES = [
  undefined,
  1.5,
  2.5,
  3.5,
  4.5,
  5.5,
  6.5,
  7.5,
  8.5,
  9.5,
  11.5,
  13.5,
  1,
  2,
  3,
  4,
  5,
  6,
  7,
  8,
  9,
  10,
  11,
  12,
  13,
  14,
  16,
  18,
  20,
  25,
  30,
  Infinity,
  0,
];

// Ids say how many components rendered before, and that can be different.
const withoutIds = html =>
  html.replace(/ data-id="[^"]*"/g, '').replace(/_[a-z]*[tRr]_\w+_/g, '_id_');

const getEffects = ({log, renders}) => {
  const rendered = new Set(renders);
  return log.filter((_, i) => !rendered.has(i));
};
const isSamePage = (a, b) =>
  withoutIds(a.html) === withoutIds(b.html) &&
  a.inputs.join() === b.inputs.join();
const isSameStep = (a, b) =>
  a.description === b.description &&
  isSamePage(a, b) &&
  a.errors.join() === b.errors.join() &&
  a.commits.join('\n') === b.commits.join('\n') &&
  getEffects(a).join() === getEffects(b).join();

function findFirstDifference(a, b) {
  const count = Math.max(a.steps.length, b.steps.length);
  for (let i = 0; i < count; i++) {
    if (!a.steps[i] || !b.steps[i] || !isSameStep(a.steps[i], b.steps[i])) {
      return i;
    }
  }
  return -1;
}

const countRenders = ({steps}) =>
  steps.reduce((count, {renders}) => count + renders.length, 0);

// Returns what's different, or null, and whether React today has to pause somewhere else for
// that. `isUnknown` means that it gave up after `maxRuns`.
async function compareApp({
  runApp,
  search,
  // Has to give the same numbers each time.
  createAppRandom,
  today,
  version,
  options,
  maxRuns,
  onRun,
}) {
  const run = (which, pauses) => {
    onRun?.(which);
    return runApp(search, which, createAppRandom(), {...options, pauses});
  };
  const {exportNames, searchError} = await run(today, []);
  if (searchError !== null) {
    // Then it stops at the same place in both, and nothing was compared.
    throw searchError;
  }
  options = {...options, exportNames};
  const newRun = await run(version, []);
  let runs = 0;
  let furthest = null;
  const runToday = async pauses => {
    runs++;
    const todayRun = await run(today, pauses);
    const index = findFirstDifference(todayRun, newRun);
    if (furthest === null || index === -1 || index > furthest.index) {
      furthest = {index, pauses, today: todayRun, version: newRun};
    }
    return {index, steps: todayRun.steps};
  };
  // Tries each place for the pause with this number, and then for the next ones.
  const tryPauses = async (pauses, number) => {
    const seen = new Set();
    for (const pause of PAUSES) {
      if (runs >= maxRuns) {
        return false;
      }
      const nextPauses = [...pauses];
      nextPauses[number] = pause;
      const {index, steps} = await runToday(nextPauses);
      if (index === -1) {
        return true;
      }
      const paused = steps.findIndex(({pauseCount}) => pauseCount > number);
      if (paused === -1) {
        return false;
      }
      const calls = steps[paused].log.join();
      if (
        index > paused &&
        !seen.has(calls) &&
        // Otherwise the next ones are too late to change that.
        steps[index]?.pauseCount > number + 1
      ) {
        seen.add(calls);
        if (await tryPauses(nextPauses, number + 1)) {
          return true;
        }
      }
    }
    return false;
  };

  const first = await runToday([]);
  const renders = {
    today: countRenders(furthest.today),
    version: countRenders(newRun),
  };
  if (first.index === -1) {
    return {kind: 'same', renders};
  }
  if (await tryPauses([], 0)) {
    return {kind: 'pauses', renders};
  }
  return {
    ...furthest,
    kind: runs >= maxRuns ? 'unknown' : 'different',
    renders,
  };
}

// Leaves out parts of the app as long as it's still different.
async function findSmallest(app) {
  let without = new Set();
  const compare = keys =>
    compareApp({
      ...app,
      maxRuns: 150,
      options: {...app.options, without: keys},
    });
  let result = await compare(without);
  if (result.kind !== 'different') {
    return null;
  }
  const keys = [...result.version.keys];
  for (let size = keys.length >> 1; size >= 1; size >>= 1) {
    for (let start = 0; start < keys.length; ) {
      const smaller = new Set([...without, ...keys.slice(start, start + size)]);
      const next = await compare(smaller);
      if (next.kind === 'different') {
        without = smaller;
        result = next;
        keys.splice(start, size);
      } else {
        start += size;
      }
    }
  }
  return {...result, parts: keys};
}

function describe({index, parts, today, version}) {
  const lines = [`  Only with: ${parts.join(', ')}`];
  for (let i = 0; i <= index; i++) {
    const a = today.steps[i];
    const b = version.steps[i];
    const calls = [a, b].map(step => step?.log.join(' | ') ?? 'no such step');
    if (calls.some(Boolean)) {
      lines.push(`  ${(a ?? b).description}`);
      lines.push(
        ...(calls[0] === calls[1]
          ? [`    both:  ${calls[0]}`]
          : [`    today: ${calls[0]}`, `    this:  ${calls[1]}`])
      );
      const commits = [a, b].map(step => step?.commits.join(' || '));
      if (commits[0] !== commits[1]) {
        lines.push(`    commits today: ${commits[0]}`);
        lines.push(`    commits now:   ${commits[1]}`);
      }
    }
    if (i === index && a && b && !isSamePage(a, b)) {
      const pages = [a, b].map(({html}) =>
        withoutIds(html).replace(/\n/g, ' ')
      );
      lines.push(`    page today: ${pages[0]}`, `    page now:   ${pages[1]}`);
    }
  }
  return lines.join('\n');
}

module.exports = {compareApp, findSmallest, describe};

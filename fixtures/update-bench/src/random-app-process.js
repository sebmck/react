'use strict';

// Runs the random apps of keep-searching.js, in a process of its own, because React could
// never stop, and jsdom needs more and more memory.

const path = require('path');
const {loadVersion, createRandom} = require('./compare-runs');
const {compareApp, describe} = require('./compare-with-today');
const {replayNumbers} = require('./random-numbers');
const {runApp} = require('../searches/page');
const {
  createCase,
  describeCase,
  findDifference,
  getKind,
  hasKind,
  loadBuild,
  runCase,
} = require('./server-cases');

const getSearch = name => require(path.join(__dirname, '../searches', name));

// Which functions and branches ran that no app before did in this process.
function createCoverage(points) {
  const ran = (globalThis.whatRan = new Uint8Array(points.length));
  const seen = new Set();
  return {
    takeFound() {
      const found = [];
      ran.forEach((didRun, i) => {
        if (didRun === 1 && !seen.has(i)) {
          seen.add(i);
          found.push(i);
        }
      });
      return found;
    },
  };
}

const createServerCase = (numbers, next) => {
  const {random, used} = replayNumbers(numbers, next);
  return {testCase: createCase(random, random(1000)), used};
};
// What's wrong in a page of a server, in names that are the same for other pages.
const getProblems = results =>
  results.flatMap(({problems}) =>
    problems.map(problem => ({step: 0, message: getKind(problem), problem}))
  );

// React today still renders boundaries in a fallback that's not needed anymore, and tells
// onError if they fail.
function removeErrorsOfFallbacks({children}, result) {
  const ids = new Set();
  const addAll = (nodes, isInFallback) => {
    for (const node of nodes) {
      if (isInFallback) {
        ids.add(`error: ${node.id}`);
      }
      addAll(node.children, isInFallback);
      addAll(node.fallback ?? [], true);
    }
  };
  addAll(children, false);
  const {run} = result;
  return {
    ...result,
    run: {...run, log: run.log.filter(line => !ids.has(line))},
  };
}

// Renders a page on the server, and compares it with React today.
async function compareServer({numbers}, {today, production}) {
  const {testCase} = createServerCase(numbers);
  const a = await runCase(today, testCase);
  const b = await runCase(production, testCase);
  for (let i = 0; i < a.length; i++) {
    if (
      a[i].problems.length === 0 &&
      // Hooks fail after a nested render in React today.
      !hasKind(testCase.trees[i], 'nestedRender')
    ) {
      const [before, after] = [a[i], b[i]].map(result =>
        removeErrorsOfFallbacks(testCase.trees[i], result)
      );
      const difference = findDifference(before, after);
      if (difference !== null) {
        const {name, textA, textB} = difference;
        return {
          wrong: [
            {step: 0, message: `It has another ${name} than React today`},
          ],
          details: `${describeCase(testCase)}\n  today: ${textA}\n  this:  ${textB}`,
        };
      }
    }
  }
  return {wrong: []};
}

async function main({builds, points, isServer}) {
  // First, because files of a server already run something when they load.
  const coverage = createCoverage(points);
  const versions = {};
  for (const [name, folder] of Object.entries(builds)) {
    versions[name] = isServer
      ? await loadBuild(name, folder)
      : await loadVersion(name, folder, name === 'development');
  }

  process.on(
    'message',
    async ({app, build, seed, isComparison, isVerbose, maxRuns}) => {
      const {search: name, numbers, isDocument, isStrict} = app;
      if (isServer) {
        if (isComparison) {
          process.send(await compareServer(app, versions));
          return;
        }
        const {testCase, used} = createServerCase(
          numbers,
          seed === undefined ? undefined : createRandom(seed)
        );
        const wrong = getProblems(await runCase(versions[build], testCase));
        process.send({
          numbers: used,
          wrong,
          found: build === 'production' ? coverage.takeFound() : [],
          steps: [],
          details: isVerbose
            ? `${describeCase(testCase)}\n${wrong.map(({problem}) => `  ${problem}`).join('\n')}`
            : '',
        });
        return;
      }
      const search = getSearch(name);
      const options = {isDocument, isStrict};
      if (isComparison) {
        const {kind, ...result} = await compareApp({
          runApp,
          search,
          createAppRandom: () => replayNumbers(numbers).random,
          today: versions.today,
          version: versions.production,
          options,
          maxRuns,
        });
        process.send({
          wrong:
            kind === 'different'
              ? [{step: result.index, message: 'It differs from React today'}]
              : [],
          details:
            kind === 'different' ? describe({...result, parts: ['these']}) : '',
        });
        return;
      }
      const {random, used} = replayNumbers(
        numbers,
        seed === undefined ? undefined : createRandom(seed)
      );
      const {wrong, steps} = await runApp(search, versions[build], random, {
        ...options,
        isDevelopment: build === 'development',
      });
      process.send({
        numbers: used,
        wrong,
        found: build === 'production' ? coverage.takeFound() : [],
        // All of them would be a lot to send.
        steps: isVerbose
          ? steps.map(({description, log}) => ({description, log}))
          : [],
      });
    }
  );
  process.send('ready');
}

process.once('message', main);

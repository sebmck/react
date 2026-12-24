'use strict';

/**
 * Checks the HTML that two builds of React render on the server.
 *
 * It makes up random apps with Suspense, SuspenseList, lazy components, data, errors,
 * ids, forms, stylesheets and so on, and renders them in all ways that React has for
 * it: to streams, to a string, and in advance with a part that's continued later.
 * Data arrives in a random order, whoever reads the HTML can be slow, and renders are
 * aborted. Up to three of them run at the same time.
 *
 * For each build, it checks that:
 *
 * - every render ends, and calls onShellReady, onShellError, onAllReady and onError when
 *   it should. React never has an error of its own.
 * - the finished page is what the client renders from scratch. The scripts in the HTML
 *   run in jsdom, also while the page still arrives. A Suspense boundary has to show its
 *   content, or its fallback if something in it failed or was aborted.
 * - no id is there twice, and each stylesheet, script, title and so on is there once
 * - the page hydrates without an error, is still the same, and useId is the same
 * - a finished render doesn't stay in memory
 *
 * Then it compares the finished pages and the callbacks of the two builds.
 *
 * How to run it
 *
 *   yarn compare-server <build a> <build b> [first seed] [last seed]
 *
 *   A seed is up to three apps and what happens to them, and it's always the same. The
 *   default is seeds 1 to 200. Make both builds with SERVER=1. With one build twice, it
 *   only checks what always has to be true.
 *
 *   ONLY=resume,pipe  Only render in these ways. The others are "pipe when all is ready",
 *                     "web", "web when all is ready", "prerender" and "string".
 *   RUNTIME=edge      Use the files for edge functions. Also "browser", which Workers use
 *                     too. The default is "node", and Bun's files aren't compared.
 *   SHOW=10           Print the first 10 of each problem, instead of 2.
 *   REDUCE=0          Don't make apps with a problem smaller.
 *   VERBOSE=1         Print the app and the HTML of every seed.
 *   DEV=1             The builds are development builds. Their warnings are problems too.
 *   SAME=0            Don't compare the builds.
 *   EXACT=1           All of the HTML, the headers and the order of callbacks have to be the
 *                     same. For two builds of almost the same code, such as before and
 *                     after a planted mistake.
 *
 *   It exits with 1 if build b has a problem that a doesn't have, or if the pages
 *   are different.
 *
 * What isn't a bug
 *
 *   If a boundary fails while a prerender is aborted, a part of its fallback can be
 *   missing, or stay on its own fallback. React doesn't continue that part, because the
 *   client renders the boundary again anyway.
 *
 * What it can't check
 *
 *   - What someone sees while the page arrives, how it looks, and view transitions.
 *   - Server Components. compare-flight.js has them.
 */

const v8 = require('v8');
const vm = require('vm');
const {findBuilds} = require('./builds');
const {createRandom} = require('./src/compare-runs');
const {forEachNode} = require('./src/random-server-app');
const {MODES} = require('./src/run-server');
const {
  createCase,
  describeCase,
  findDifference,
  getKind,
  hasKind,
  loadBuild,
  runCase,
  shortenHTML,
} = require('./src/server-cases');

const SEEDS_PER_MEMORY_CHECK = 100;
const MAX_REDUCTIONS = 400;

const ONLY = process.env.ONLY ? process.env.ONLY.split(',') : null;

v8.setFlagsFromString('--expose-gc');
const collectGarbage = vm.runInNewContext('gc');

// -----------------------------------------------------------------------------
// Making an app smaller
// -----------------------------------------------------------------------------

// All cases that have a bit less than this one. They're made one at a time.
function* getSmallerCases(testCase) {
  if (testCase.trees.length > 1) {
    for (let i = 0; i < testCase.trees.length; i++) {
      const next = cloneCase(testCase);
      next.trees.splice(i, 1);
      next.plans.splice(i, 1);
      yield next;
    }
  }
  const getLists = tree => {
    const lists = [tree.children];
    forEachNode(tree.children, node => {
      lists.push(node.children);
      if (node.fallback) {
        lists.push(node.fallback);
      }
    });
    return lists;
  };
  for (let t = 0; t < testCase.trees.length; t++) {
    const lists = getLists(testCase.trees[t]);
    for (let l = 0; l < lists.length; l++) {
      for (let i = 0; i < lists[l].length; i++) {
        const node = lists[l][i];
        const next = cloneCase(testCase);
        getLists(next.trees[t])[l].splice(i, 1);
        yield next;
        if (node.children.length > 0) {
          const withChildren = cloneCase(testCase);
          getLists(withChildren.trees[t])[l].splice(i, 1, ...node.children);
          yield withChildren;
        }
        for (const [name, value] of [
          ['isLarge', false],
          ['props', undefined],
          ['revealOrder', undefined],
          ['tail', undefined],
          ['isIterable', false],
        ]) {
          if (node[name]) {
            const simpler = cloneCase(testCase);
            getLists(simpler.trees[t])[l][i][name] = value;
            yield simpler;
          }
        }
      }
    }
    const plan = testCase.plans[t];
    for (const [name, value] of [
      ['isSlow', false],
      ['startsLate', false],
      ['earlyRequests', 0],
      ['abortStep', -1],
      ['secondAbortStep', -1],
      ['resumesInPrerender', false],
      ['usesNodeStream', false],
      ['losesData', false],
      ['cancels', false],
      ['highWaterMark', 16384],
      ['steps', []],
    ]) {
      if (
        plan[name] !== value &&
        !(name === 'steps' && plan.steps.length === 0) &&
        !(name === 'abortStep' && plan.mode === 'resume')
      ) {
        const next = cloneCase(testCase);
        next.plans[t][name] = value;
        yield next;
      }
    }
    for (const name in plan.options) {
      if (plan.options[name]) {
        const next = cloneCase(testCase);
        next.plans[t].options[name] = undefined;
        yield next;
      }
    }
    if (testCase.trees[t].isDocument) {
      const next = cloneCase(testCase);
      next.trees[t].isDocument = false;
      yield next;
    }
  }
}

function cloneCase(testCase) {
  // Props can have functions, which can't be copied. They're never changed.
  const cloneNode = node => ({
    ...node,
    children: node.children.map(cloneNode),
    fallback: node.fallback && node.fallback.map(cloneNode),
  });
  return {
    ...testCase,
    trees: testCase.trees.map(tree => ({
      ...tree,
      children: tree.children.map(cloneNode),
    })),
    plans: testCase.plans.map(plan => ({
      ...plan,
      options: {...plan.options},
      requests: [...plan.requests],
      steps: [...plan.steps],
    })),
  };
}

// The data of components that are gone isn't there anymore either.
function removeUnusedRequests(testCase) {
  testCase.trees.forEach((tree, i) => {
    const ids = new Set();
    forEachNode(tree.children, node => ids.add(node.id));
    tree.requests = tree.requests.filter(id => ids.has(id));
    testCase.plans[i].requests = testCase.plans[i].requests.filter(id =>
      ids.has(id)
    );
    testCase.plans[i].earlyRequests = Math.min(
      testCase.plans[i].earlyRequests,
      tree.requests.length
    );
  });
  return testCase;
}

async function reduce(testCase, hasProblem) {
  let smallest = testCase;
  let attempts = 0;
  for (let isSmaller = true; isSmaller; ) {
    isSmaller = false;
    for (const next of getSmallerCases(smallest)) {
      if (++attempts > MAX_REDUCTIONS) {
        return smallest;
      }
      removeUnusedRequests(next);
      if (await hasProblem(next)) {
        smallest = next;
        isSmaller = true;
        break;
      }
    }
  }
  return smallest;
}

// -----------------------------------------------------------------------------
// The command
// -----------------------------------------------------------------------------

function exitWithUsage(message) {
  console.error(message);
  console.error(
    '\nUsage: yarn compare-server <build a> <build b> [first seed] [last seed]\n' +
      'See the top of the file for what these are.'
  );
  process.exit(2);
}

function parseArguments() {
  const [folderA, folderB, first = '1', last = '200'] = process.argv.slice(2);
  if (folderA === undefined || folderB === undefined) {
    exitWithUsage('It needs the folders of two builds.');
  }
  if (ONLY !== null && !ONLY.every(mode => MODES.includes(mode))) {
    exitWithUsage(`ONLY can have ${[...new Set(MODES)].join(', ')}.`);
  }
  const firstSeed = Number(first);
  const lastSeed = Number(last);
  if (!(firstSeed >= 1 && lastSeed >= firstSeed)) {
    exitWithUsage('The seeds have to be numbers, from 1, the lowest first.');
  }
  return {
    folders: findBuilds([folderA, folderB]).map(build => build.root),
    firstSeed,
    lastSeed,
  };
}

function addCounts(total, counts) {
  for (const name in counts) {
    total[name] = (total[name] || 0) + counts[name];
  }
}

function countKinds(total, testCase) {
  for (const tree of testCase.trees) {
    forEachNode(tree.children, node => {
      total[node.kind] = (total[node.kind] || 0) + 1;
    });
  }
}

async function findMemoryProblems(version) {
  for (let i = 0; i < 3; i++) {
    await new Promise(resolve => setImmediate(resolve));
    collectGarbage();
  }
  const left = version.finished.filter(({ref}) => ref.deref() !== undefined);
  version.finished = [];
  return left;
}

function printTexts({name, textA, textB}) {
  let start = 0;
  while (start < textA.length && textA[start] === textB[start]) {
    start++;
  }
  const from = Math.max(0, start - 80);
  console.log(`  a: ...${JSON.stringify(textA.slice(from, start + 160))}`);
  console.log(`  b: ...${JSON.stringify(textB.slice(from, start + 160))}`);
}

async function main() {
  const {folders, firstSeed, lastSeed} = parseArguments();
  const isSameBuild = folders[0] === folders[1];
  const a = isSameBuild ? null : await loadBuild('a', folders[0]);
  const b = await loadBuild('b', folders[1]);
  const maxShown = Number(process.env.SHOW || 2);
  console.log(`a: ${folders[0]}`);
  console.log(`b: ${folders[1]}`);
  console.log(`seeds: ${firstSeed} to ${lastSeed}\n`);

  const problems = new Map();
  const totals = {};
  const kinds = {};
  const modes = {};
  let differences = 0;

  const addProblem = (kind, where, seed) => {
    if (!problems.has(kind)) {
      problems.set(kind, {a: [], b: []});
    }
    const seeds = problems.get(kind)[where];
    if (!seeds.includes(seed)) {
      seeds.push(seed);
    }
    return seeds.length;
  };

  for (let seed = firstSeed; seed <= lastSeed; seed++) {
    const testCase = {...createCase(createRandom(seed), seed + 7), seed};
    countKinds(kinds, testCase);
    const resultsA = a === null ? null : await runCase(a, testCase);
    const resultsB = await runCase(b, testCase);
    totals.seeds = (totals.seeds || 0) + 1;
    for (const [version, results] of [
      [a, resultsA],
      [b, resultsB],
    ]) {
      if (version === null) {
        continue;
      }
      const seen = new Set();
      for (const {run, problems: found} of results) {
        if (run.html !== null && found.length === 0) {
          version.finished.push({
            seed,
            ref: new WeakRef(run.app),
            // An app can keep the signal for much longer than a request.
            signals: run.signals,
          });
        }
        for (const problem of found) {
          const kind = getKind(problem);
          if (seen.has(kind)) {
            continue;
          }
          seen.add(kind);
          const count = addProblem(kind, version.name, seed);
          const isInBoth =
            version.name === 'a' &&
            resultsB.some(other =>
              other.problems.some(text => getKind(text) === kind)
            );
          // Others in the same seed are often a result of the first one.
          if (count <= maxShown && !isInBoth && seen.size === 1) {
            await printProblem(version, testCase, kind, problem);
          }
        }
      }
    }
    resultsB.forEach(({run, counts}, i) => {
      modes[run.mode] = (modes[run.mode] || 0) + 1;
      addCounts(totals, counts);
      addCounts(totals, run.counts);
      totals.failed = (totals.failed || 0) + (run.didFail ? 1 : 0);
      totals.canceled = (totals.canceled || 0) + (run.wasCanceled ? 1 : 0);
      totals.aborted =
        (totals.aborted || 0) + (run.log.includes('abort') ? 1 : 0);
      totals.bytes = (totals.bytes || 0) + run.partialHTML.length;
      if (process.env.VERBOSE === '1') {
        console.log(`Seed ${seed}\n${describeCase(testCase)}`);
        console.log(`${run.log.join('\n')}\n${run.partialHTML}\n`);
      }
      if (
        resultsA !== null &&
        process.env.SAME !== '0' &&
        // Otherwise it's different because a has a bug.
        resultsA[i].problems.length === 0 &&
        // Hooks fail after a nested render in React today.
        !hasKind(testCase.trees[i], 'nestedRender')
      ) {
        const difference = findDifference(
          resultsA[i],
          resultsB[i],
          testCase.trees[i]
        );
        if (difference !== null) {
          differences++;
          if (differences <= maxShown) {
            console.log(
              `Seed ${seed} (${run.mode}): different ${difference.name}`
            );
            printTexts(difference);
          }
          addProblem(`different ${difference.name}`, 'b', seed);
        }
      }
    });
    if (seed % SEEDS_PER_MEMORY_CHECK === 0) {
      for (const version of [a, b]) {
        if (version !== null) {
          for (const left of await findMemoryProblems(version)) {
            // Some of the last one is still in use here.
            if (left.seed !== seed) {
              addProblem('it stays in memory', version.name, left.seed);
            }
          }
        }
      }
    }
  }

  printSummary(problems, {totals, kinds, modes});
}

async function printProblem(version, testCase, kind, problem) {
  console.log(`Seed ${testCase.seed} with build ${version.name}: ${problem}`);
  if (process.env.REDUCE === '0') {
    return;
  }
  const smallest = await reduce(testCase, async next =>
    (await runCase(version, next)).some(result =>
      result.problems.some(other => getKind(other) === kind)
    )
  );
  console.log(describeCase(smallest));
  for (const {run, problems} of await runCase(version, smallest)) {
    console.log(`  ${problems.join('\n  ')}`);
    console.log(`  ${run.log.join(', ')}`);
    console.log(`  ${shortenHTML(run.partialHTML)}\n`);
  }
}

function printSummary(problems, {totals, kinds, modes}) {
  const print = counts =>
    Object.entries(counts)
      .sort((x, y) => y[1] - x[1])
      .map(([name, count]) => `${name} ${count}`)
      .join(', ');
  console.log(`\nrendered: ${print(modes)}`);
  console.log(`in b: ${print(totals)}`);
  console.log(`components: ${print(kinds)}`);
  if (problems.size === 0) {
    console.log('\nNo problems.');
    return;
  }
  console.log('\nProblems, with how many seeds had them in a and in b:');
  for (const [kind, {a, b}] of problems) {
    const seeds = [...new Set([...b, ...a])].slice(0, 8).join(', ');
    console.log(`  ${a.length}, ${b.length}: ${kind} (${seeds})`);
    if (b.some(seed => !a.includes(seed))) {
      process.exitCode = 1;
    }
  }
}

main();

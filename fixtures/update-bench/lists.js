'use strict';

// Checks what adding and removing many elements costs, and whether deep trees
// work. The times should grow with the number of rows, not faster.
// See the README for how to run it.

const {
  findBuilds,
  bundleWithBuild,
  withNewPage,
  getMedian,
  saveRuns,
} = require('./builds');

const RUNS = 7;
const DEPTHS = [1000, 1800, 3000];

// Calls one of the functions of src/lists-app.js.
function callInPage(page, name, ...args) {
  return page.evaluate(([fn, fnArgs]) => window[fn](...fnArgs), [name, args]);
}

async function measureRuns(page, name, ...args) {
  const durations = [];
  for (let i = 0; i < RUNS; i++) {
    durations.push(await callInPage(page, name, ...args));
  }
  return durations;
}

async function checkBuild(build) {
  const script = (await bundleWithBuild(build, 'src/lists-app.js')).text;
  const print = (label, result) =>
    console.log(`  ${label.padEnd(64)}${result}`);
  const durations = {};
  const printMedian = (label, runs) => {
    durations[label] = runs;
    print(label, `${getMedian(runs).toFixed(1)} ms`);
  };

  console.log(build.name);
  await withNewPage(script, async page => {
    for (const rows of [4000, 8000, 16000]) {
      printMedian(
        `Fill an empty list with ${rows} rows`,
        await measureRuns(page, 'measureFill', rows)
      );
    }
    for (const pairs of [1000, 2000, 4000]) {
      printMedian(
        `Replace siblings and add nested children in ${pairs} pairs`,
        await measureRuns(page, 'measureNestedInsertions', pairs)
      );
      printMedian(
        `Update ${pairs} pairs with one snapshot`,
        await measureRuns(page, 'measureMixedSnapshots', pairs)
      );
    }
    for (const cells of [1000, 2000, 4000]) {
      printMedian(
        `Reveal ${cells} empty cells before a stable tail`,
        await measureRuns(page, 'measureRevealingCells', cells, false)
      );
      printMedian(
        `Reveal ${cells} empty cells through their own state`,
        await measureRuns(page, 'measureRevealingCells', cells, true)
      );
      printMedian(
        `Reveal two elements per cell through ${cells} local updates`,
        await measureRuns(page, 'measureRevealingCells', cells, true, true)
      );
      printMedian(
        `Move ${cells} keyed elements past empty cells`,
        await measureRuns(page, 'measureMovesPastEmptyCells', cells)
      );
    }
    for (const rows of [4000, 8000, 16000]) {
      printMedian(
        `Move the selection 200 times in ${rows} rows`,
        await measureRuns(page, 'measureSelection', rows)
      );
    }
    for (const mode of ['end', 'holes', 'alternate']) {
      for (const rows of [8000, 16000]) {
        printMedian(
          `Remove half of ${rows} rows (${mode})`,
          await measureRuns(page, 'measureRemoval', rows, rows / 2, mode)
        );
      }
    }
    for (const name of await page.evaluate(() => window.lastChildNames)) {
      print(
        `Elements created for 1000 rows of 2, and ${name}`,
        await callInPage(page, 'countCreatedElements', 1000, name)
      );
    }
    print(
      'Constructors called for 1000 custom elements',
      await callInPage(page, 'countConstructors', 1000)
    );
    print(
      'Most of 50000 elements created without yielding',
      await callInPage(page, 'countCreatedWithoutYielding', 10000)
    );
  });

  const treeNames = await withNewPage(script, page =>
    page.evaluate(() => window.deepTreeNames)
  );
  for (const name of treeNames) {
    for (const depth of DEPTHS) {
      // How deep the stack can be depends on what ran before.
      const result = await withNewPage(script, page =>
        callInPage(page, 'updateDeepTree', depth, name).then(
          isUpdated => (isUpdated ? 'works' : 'not updated'),
          error => error.message.split('\n')[0].replace('page.evaluate: ', '')
        )
      );
      print(`Update a tree of ${depth} nested ${name}`, result);
    }
  }
  return durations;
}

async function main() {
  const builds = findBuilds(process.argv.slice(2));
  if (builds.length === 0) {
    console.error('Usage: yarn lists <build> [more builds]');
    process.exit(2);
  }
  const results = [];
  for (const build of builds) {
    results.push(await checkBuild(build));
  }
  for (const label of Object.keys(results[0])) {
    saveRuns(
      label,
      builds,
      results.map(durations => durations[label])
    );
  }
}

main();

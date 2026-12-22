'use strict';

// Checks what adding and removing many elements costs, and whether deep trees
// work. The times should grow with the number of rows, not faster.
// See the README for how to run it.

const {
  findBuilds,
  bundleWithBuild,
  withNewPage,
  getMedian,
} = require('./builds');

const RUNS = 7;
const DEPTHS = [1000, 1800, 3000];

// Calls one of the functions of src/lists-app.js.
function callInPage(page, name, ...args) {
  return page.evaluate(([fn, fnArgs]) => window[fn](...fnArgs), [name, args]);
}

async function measureMedian(page, name, ...args) {
  const durations = [];
  for (let i = 0; i < RUNS; i++) {
    durations.push(await callInPage(page, name, ...args));
  }
  return `${getMedian(durations).toFixed(1)} ms`;
}

async function checkBuild(build) {
  const script = (await bundleWithBuild(build, 'src/lists-app.js')).text;
  const print = (label, result) =>
    console.log(`  ${label.padEnd(64)}${result}`);

  console.log(build.name);
  await withNewPage(script, async page => {
    for (const rows of [4000, 8000, 16000]) {
      print(
        `Fill an empty list with ${rows} rows`,
        await measureMedian(page, 'measureFill', rows)
      );
    }
    for (const pairs of [1000, 2000, 4000]) {
      print(
        `Replace siblings and add nested children in ${pairs} pairs`,
        await measureMedian(page, 'measureNestedInsertions', pairs)
      );
      print(
        `Update ${pairs} pairs with one snapshot`,
        await measureMedian(page, 'measureMixedSnapshots', pairs)
      );
    }
    for (const cells of [1000, 2000, 4000]) {
      print(
        `Reveal ${cells} empty cells before a stable tail`,
        await measureMedian(page, 'measureRevealingCells', cells, false)
      );
      print(
        `Reveal ${cells} empty cells through their own state`,
        await measureMedian(page, 'measureRevealingCells', cells, true)
      );
      print(
        `Move ${cells} keyed elements past empty cells`,
        await measureMedian(page, 'measureMovesPastEmptyCells', cells)
      );
    }
    for (const mode of ['end', 'holes', 'alternate']) {
      for (const rows of [8000, 16000]) {
        print(
          `Remove half of ${rows} rows (${mode})`,
          await measureMedian(page, 'measureRemoval', rows, rows / 2, mode)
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
}

async function main() {
  const builds = findBuilds(process.argv.slice(2));
  if (builds.length === 0) {
    console.error('Usage: yarn lists <build> [more builds]');
    process.exit(2);
  }
  for (const build of builds) {
    await checkBuild(build);
  }
}

main();

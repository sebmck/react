'use strict';

// Checks what adding, removing and updating many elements costs, and whether deep
// trees work. Each time is measured for one, two and four times as many rows, because
// a benchmark with one size can't show that something gets slow with more of them.
// See the README for how to run it.

const {
  bundleAll,
  findBuilds,
  withBrowserPool,
  withContextPage,
  getMedian,
  saveRuns,
} = require('./builds');

const RUNS = Number(process.env.RUNS || 5);
// Four times as many rows should take about four times as long. It can be more, for
// example because the memory doesn't fit in the caches of the processor anymore. If
// each row looks at all others, it's 16.
const MAX_GROWTH = 8;
const DEPTHS = [1000, 1800, 3000];

// Calls one of the functions of src/lists-app.js.
function callInPage(page, name, ...args) {
  return page.evaluate(([fn, fnArgs]) => window[fn](...fnArgs), [name, args]);
}

async function measureRuns(page, name, ...args) {
  return page.evaluate(
    async ([fn, fnArgs, count]) => {
      const durations = [];
      for (let i = 0; i < count; i++) {
        durations.push(window[fn](...fnArgs));
        if (window.nextMacrotask) {
          await window.nextMacrotask();
        }
      }
      return durations;
    },
    [name, args, RUNS]
  );
}

async function checkBuild(browser, build, script) {
  const lines = [];
  const print = (label, result) => lines.push(`  ${label.padEnd(80)}${result}`);
  const durations = {};
  const tooSlow = [];

  const measureGrowth = async (page, getLabel, sizes, name, ...args) => {
    // The first time is slower, because the browser hasn't optimized the code yet.
    await callInPage(page, name, sizes[0], ...args);
    const medians = [];
    for (const size of sizes) {
      const runs = await measureRuns(page, name, size, ...args);
      durations[getLabel(size)] = runs;
      medians.push(getMedian(runs));
    }
    const growth = medians[medians.length - 1] / medians[0];
    const label = getLabel(sizes.join('/'));
    print(
      label,
      medians.map(ms => ms.toFixed(1)).join(' / ') +
        ` ms, ${growth.toFixed(1)}x for 4x as many`
    );
    if (growth > MAX_GROWTH) {
      tooSlow.push(label);
    }
  };

  let treeNames;
  await withContextPage(browser, script, async page => {
    await measureGrowth(
      page,
      rows => `Fill an empty list with ${rows} rows`,
      [4000, 8000, 16000],
      'measureFill'
    );
    await measureGrowth(
      page,
      pairs => `Replace siblings and add nested children in ${pairs} pairs`,
      [1000, 2000, 4000],
      'measureNestedInsertions'
    );
    await measureGrowth(
      page,
      pairs => `Update ${pairs} pairs with one snapshot`,
      [1000, 2000, 4000],
      'measureMixedSnapshots'
    );
    await measureGrowth(
      page,
      cells => `Reveal ${cells} empty cells before a stable tail`,
      [1000, 2000, 4000],
      'measureRevealingCells',
      false
    );
    await measureGrowth(
      page,
      cells => `Reveal ${cells} empty cells through their own state`,
      [1000, 2000, 4000],
      'measureRevealingCells',
      true
    );
    await measureGrowth(
      page,
      cells => `Reveal two elements per cell through ${cells} local updates`,
      [1000, 2000, 4000],
      'measureRevealingCells',
      true,
      true
    );
    await measureGrowth(
      page,
      cells => `Move ${cells} keyed elements past empty cells`,
      [1000, 2000, 4000],
      'measureMovesPastEmptyCells'
    );
    await measureGrowth(
      page,
      rows => `Move the selection 200 times in ${rows} rows`,
      [4000, 8000, 16000],
      'measureSelection'
    );
    for (const mode of ['end', 'holes', 'alternate']) {
      await measureGrowth(
        page,
        rows => `Remove half of ${rows} rows (${mode})`,
        [4000, 8000, 16000],
        'measureRemoval',
        mode
      );
    }
    for (const name of await page.evaluate(() => window.growingUpdateNames)) {
      await measureGrowth(
        page,
        rows => `${name}: ${rows}`,
        [2000, 4000, 8000],
        'measureGrowingUpdate',
        name
      );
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
    treeNames = await page.evaluate(() => window.deepTreeNames);
  });

  // Run all 9 deterministic deep-tree stack checks concurrently in isolated contexts!
  const treeChecks = [];
  for (const name of treeNames) {
    for (const depth of DEPTHS) {
      treeChecks.push({name, depth});
    }
  }
  const treeResults = await Promise.all(
    treeChecks.map(({name, depth}) =>
      withContextPage(browser, script, page =>
        callInPage(page, 'updateDeepTree', depth, name).then(
          isUpdated => (isUpdated ? 'works' : 'not updated'),
          error => error.message.split('\n')[0].replace('page.evaluate: ', '')
        )
      )
    )
  );
  treeChecks.forEach(({name, depth}, i) => {
    print(`Update a tree of ${depth} nested ${name}`, treeResults[i]);
  });

  console.log(build.name);
  lines.forEach(l => console.log(l));
  if (tooSlow.length > 0) {
    console.log(`  These grow faster than the number of elements:`);
    tooSlow.forEach(label => console.log(`    ${label}`));
  }
  return {durations, tooSlow};
}

async function main() {
  const builds = findBuilds(process.argv.slice(2));
  if (builds.length === 0) {
    console.error('Usage: yarn lists <build> [more builds]');
    process.exit(2);
  }
  const scripts = (await bundleAll(builds, 'src/lists-app.js')).map(
    f => f.text
  );
  const results = [];
  await withBrowserPool(1, async ([browser]) => {
    for (let i = 0; i < builds.length; i++) {
      results.push(await checkBuild(browser, builds[i], scripts[i]));
    }
  });
  for (const label of Object.keys(results[0].durations)) {
    saveRuns(
      label,
      builds,
      results.map(({durations}) => durations[label])
    );
  }
  // The first build is what the others are compared to.
  if (
    results.slice(builds.length > 1 ? 1 : 0).some(r => r.tooSlow.length > 0)
  ) {
    process.exitCode = 1;
  }
}

main();

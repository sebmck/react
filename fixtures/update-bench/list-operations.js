'use strict';

// Measures creating, updating, swapping, removing and clearing the rows of a
// list. The rows are visible, so this also shows how long the page takes to be
// laid out, which is often most of the time. The clock of the browser only has
// steps of 0.1 ms, so the shortest times aren't exact.
// See the README for how to run it.

const {
  findBuilds,
  bundleWithBuild,
  withNewPage,
  getMedian,
  saveRuns,
} = require('./builds');

const ROUNDS = Number(process.env.ROUNDS || 3);
const WARM_UP_RUNS = 3;
const RUNS_PER_ROUND = 7;

function measureRound(script, operation) {
  return withNewPage(script, async page => {
    const session = await page.context().newCDPSession(page);
    await page.evaluate(() => window.mountList());
    const runs = [];
    for (let i = 0; i < WARM_UP_RUNS + RUNS_PER_ROUND; i++) {
      await page.evaluate(name => window.prepareOperation(name), operation);
      // Otherwise the garbage of the preparation could be collected while the
      // operation runs.
      await session.send('HeapProfiler.collectGarbage');
      const durations = await page.evaluate(
        name => window.measureOperation(name),
        operation
      );
      if (i >= WARM_UP_RUNS) {
        runs.push(durations);
      }
    }
    return {
      script: getMedian(runs.map(run => run.script)),
      layout: getMedian(runs.map(run => run.layout)),
      output: await page.evaluate(() => window.getOutput()),
    };
  });
}

async function measureOperation(builds, scripts, operation) {
  const rounds = builds.map(() => []);
  for (let round = 0; round < ROUNDS; round++) {
    // Every other round starts with the last build, in case the machine gets
    // slower or faster over time.
    const order = builds.map((_, i) => i);
    if (round % 2 === 1) {
      order.reverse();
    }
    for (const i of order) {
      rounds[i].push(await measureRound(scripts[i], operation));
    }
  }
  const getDurations = key => rounds.map(results => results.map(r => r[key]));
  const script = getDurations('script');
  const layout = getDurations('layout');
  saveRuns(`${operation}, until React is done`, builds, script);
  saveRuns(`${operation}, until the page is laid out`, builds, layout);
  const outputs = new Set(rounds.flat().map(round => round.output));
  return {
    script: script.map(getMedian),
    layout: layout.map(getMedian),
    isSameOutput: outputs.size === 1,
  };
}

function printTable(title, builds, rows) {
  const width = Math.max(10, ...builds.map(build => build.name.length + 2));
  const names = builds.map(build => build.name.padStart(width)).join('');
  console.log(`${title.padEnd(40)}${names}`);
  for (const [operation, medians] of rows) {
    const times = medians.map(ms => ms.toFixed(2).padStart(width)).join('');
    const speedups = medians
      .slice(1)
      .map(ms => `${(medians[0] / ms).toFixed(2)}x`.padStart(8))
      .join('');
    console.log(operation.padEnd(40) + times + speedups);
  }
}

async function main() {
  const args = process.argv.slice(2);
  const separator = args.indexOf('--only');
  const folders = separator === -1 ? args : args.slice(0, separator);
  const onlyOperations = separator === -1 ? null : args.slice(separator + 1);
  if (folders.length === 0) {
    console.error(
      'Usage: yarn list-operations <build> [more builds] [--only <operations>]'
    );
    process.exit(2);
  }

  const builds = findBuilds(folders);
  const scripts = [];
  for (const build of builds) {
    scripts.push(
      (await bundleWithBuild(build, 'src/list-operations-app.js')).text
    );
  }
  const allOperations = await withNewPage(scripts[0], page =>
    page.evaluate(() => window.operations)
  );
  const unknownOperation = onlyOperations?.find(
    operation => !allOperations.includes(operation)
  );
  if (unknownOperation !== undefined) {
    console.error(
      `There's no operation "${unknownOperation}". These exist:\n` +
        allOperations.join('\n')
    );
    process.exit(2);
  }

  const results = [];
  for (const operation of onlyOperations || allOperations) {
    results.push([
      operation,
      await measureOperation(builds, scripts, operation),
    ]);
  }
  printTable(
    'ms until React is done',
    builds,
    results.map(([operation, {script}]) => [operation, script])
  );
  console.log();
  printTable(
    'ms until the page is laid out',
    builds,
    results.map(([operation, {layout}]) => [operation, layout])
  );
  for (const [operation, {isSameOutput}] of results) {
    if (!isSameOutput) {
      console.log(`\nThe builds rendered different output: ${operation}`);
      process.exitCode = 1;
    }
  }
}

main();

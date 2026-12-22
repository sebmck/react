'use strict';

// Measures creating, updating, swapping, removing and clearing the rows of a
// list. The rows are visible, so this also shows how long the page takes to be
// laid out, which is often most of the time. The clock of the browser only has
// steps of 0.1 ms, so the shortest times aren't exact.
// See the README for how to run it.

const {
  bundleAll,
  findBuilds,
  withBrowserPool,
  withContextPage,
  getMedian,
  saveRuns,
} = require('./builds');

const ROUNDS = Number(process.env.ROUNDS || 3);
const WARM_UP_RUNS = 3;
const RUNS_PER_ROUND = Number(process.env.RUNS || 5);

// Each (operation, round, build) runs in a fresh isolated BrowserContext inside
// the reused browser so row IDs / titles reset cleanly and warmups are symmetric.
async function measureOperation(browser, scripts, builds, operation) {
  const rounds = builds.map(() => []);
  let isSameOutput = true;
  for (let round = 0; round < ROUNDS; round++) {
    const order = builds.map((_, i) => i);
    if (round % 2 === 1) {
      order.reverse();
    }
    const roundOutputs = new Set();
    for (const i of order) {
      const {runs, output} = await withContextPage(browser, scripts[i], page =>
        page.evaluate(
          ([op, w, m]) => window.runOperationRound(op, w, m),
          [operation, WARM_UP_RUNS, RUNS_PER_ROUND]
        )
      );
      rounds[i].push({
        script: getMedian(runs.map(r => r.script)),
        layout: getMedian(runs.map(r => r.layout)),
      });
      roundOutputs.add(output);
    }
    if (roundOutputs.size !== 1) {
      isSameOutput = false;
    }
  }
  const getDurations = key => rounds.map(results => results.map(r => r[key]));
  const script = getDurations('script');
  const layout = getDurations('layout');
  saveRuns(`${operation}, until React is done`, builds, script);
  saveRuns(`${operation}, until the page is laid out`, builds, layout);
  return {
    script: script.map(getMedian),
    layout: layout.map(getMedian),
    isSameOutput,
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
  const scripts = (await bundleAll(builds, 'src/list-operations-app.js')).map(
    f => f.text
  );

  let unknownOpError = null;
  await withBrowserPool(1, async ([browser]) => {
    const allOperations = await withContextPage(browser, scripts[0], page =>
      page.evaluate(() => window.operations)
    );
    const unknownOperation = onlyOperations?.find(
      operation => !allOperations.includes(operation)
    );
    if (unknownOperation !== undefined) {
      unknownOpError =
        `There's no operation "${unknownOperation}". These exist:\n` +
        allOperations.join('\n');
      return;
    }

    const results = [];
    for (const operation of onlyOperations || allOperations) {
      results.push([
        operation,
        await measureOperation(browser, scripts, builds, operation),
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
  });

  if (unknownOpError !== null) {
    console.error(unknownOpError);
    process.exit(2);
  }
}

main();

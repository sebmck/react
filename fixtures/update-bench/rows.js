'use strict';

// Measures one update of 4,000 rows, for each kind of row in src/row-kinds.js.
// See the README for how to run it.

const {
  findBuilds,
  bundleWithBuild,
  withNewPage,
  getMedian,
  saveRuns,
} = require('./builds');
const {printProfiles} = require('./profile');

const UPDATES_PER_ROUND = 60;
const ROUNDS = Number(process.env.ROUNDS || 5);

// Something else on the machine can only make an update slower, so this uses a
// fast one, but not the fastest.
function getLowerQuartile(durations) {
  const sorted = [...durations].sort((a, b) => a - b);
  return sorted[sorted.length >> 2];
}

function measureRound(script, kind) {
  return withNewPage(script, async page => {
    await page.evaluate(name => window.mountRows(name), kind);
    const durations = await page.evaluate(
      ([name, count]) => window.measureUpdates(name, count),
      [kind, UPDATES_PER_ROUND]
    );
    const output = await page.evaluate(() => window.getOutput());
    return {duration: getLowerQuartile(durations), output};
  });
}

async function measureKind(builds, scripts, kind) {
  const durations = builds.map(() => []);
  const outputs = new Set();
  for (let round = 0; round < ROUNDS; round++) {
    // Every other round starts with the last build, in case the machine gets
    // slower or faster over time.
    const order = builds.map((_, i) => i);
    if (round % 2 === 1) {
      order.reverse();
    }
    for (const i of order) {
      const {duration, output} = await measureRound(scripts[i], kind);
      durations[i].push(duration);
      outputs.add(output);
    }
  }
  saveRuns(kind, builds, durations);
  return {medians: durations.map(getMedian), isSameOutput: outputs.size === 1};
}

async function main() {
  const args = process.argv.slice(2);
  const separator = args.indexOf('--only');
  const folders = separator === -1 ? args : args.slice(0, separator);
  const onlyKinds = separator === -1 ? null : args.slice(separator + 1);
  if (folders.length === 0) {
    console.error('Usage: yarn rows <build> [more builds] [--only <kinds>]');
    process.exit(2);
  }

  const builds = findBuilds(folders);
  const scripts = [];
  for (const build of builds) {
    scripts.push((await bundleWithBuild(build, 'src/rows-app.js')).text);
  }
  const allKinds = await withNewPage(scripts[0], page =>
    page.evaluate(() => window.kinds)
  );
  const unknownKind = onlyKinds?.find(kind => !allKinds.includes(kind));
  if (unknownKind !== undefined) {
    console.error(
      `There's no kind "${unknownKind}". These exist:\n${allKinds.join('\n')}`
    );
    process.exit(2);
  }

  if (process.env.PROFILE === '1') {
    for (const kind of onlyKinds || allKinds) {
      await printProfiles(
        builds,
        scripts,
        kind,
        page => page.evaluate(name => window.mountRows(name), kind),
        (page, count) =>
          page.evaluate(args => window.measureUpdates(...args), [kind, count])
      );
    }
    return;
  }

  const names = builds.map(build => build.name.padStart(10)).join('');
  console.log(`${'ms per update'.padEnd(40)}${names}`);
  for (const kind of onlyKinds || allKinds) {
    const {medians, isSameOutput} = await measureKind(builds, scripts, kind);
    const times = medians.map(ms => ms.toFixed(2).padStart(10)).join('');
    const speedups = medians
      .slice(1)
      .map(ms => `${(medians[0] / ms).toFixed(2)}x`.padStart(8))
      .join('');
    console.log(kind.padEnd(40) + times + speedups);
    if (!isSameOutput) {
      console.log('  The builds rendered different output.');
      process.exitCode = 1;
    }
  }
}

main();

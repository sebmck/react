'use strict';

// Measures one update of 4,000 rows, for each kind of row in src/row-kinds.js.
// See the README for how to run it.

const {
  UNCLEAR,
  addCopy,
  describeSpeedup,
  findBuilds,
  bundleWithBuild,
  withBrowser,
  withNewPage,
  getMedian,
  getTypicalDuration,
  saveRuns,
} = require('./builds');
const {printProfiles} = require('./profile');

const UPDATES_PER_ROUND = 60;
const ROUNDS = Number(process.env.ROUNDS || 5);

function measureRound(script, kind) {
  return withNewPage(script, async page => {
    await page.evaluate(name => window.mountRows(name), kind);
    const durations = await page.evaluate(
      ([name, count]) => window.measureUpdates(name, count),
      [kind, UPDATES_PER_ROUND]
    );
    const output = await page.evaluate(() => window.getOutput());
    return {duration: getTypicalDuration(durations), output};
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
  return {durations, isSameOutput: outputs.size === 1};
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

  let builds = findBuilds(folders);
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

  builds = addCopy(builds);
  scripts.push(scripts[0]);
  const names = builds.map(build => build.name.padStart(12)).join('');
  console.log(`${'ms per update'.padEnd(40)}${names}`);
  for (const kind of onlyKinds || allKinds) {
    const {durations, isSameOutput} = await measureKind(builds, scripts, kind);
    const times = durations
      .map(runs => getMedian(runs).toFixed(2).padStart(12))
      .join('');
    const speedups = durations
      .slice(1)
      .map((_, i) => describeSpeedup(durations, i + 1))
      .join('');
    console.log(kind.padEnd(40) + times + speedups);
    if (!isSameOutput) {
      console.log('  The builds rendered different output.');
      process.exitCode = 1;
    }
  }
  console.log(UNCLEAR);
}

withBrowser(main);

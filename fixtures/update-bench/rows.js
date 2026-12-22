'use strict';

// Measures one update of 4,000 rows, for each kind of row in src/row-kinds.js.
// See the README for how to run it.

const fs = require('fs');
const path = require('path');
const {
  findBuilds,
  bundleWithBuild,
  withNewPage,
  getMedian,
  saveRuns,
} = require('./builds');

const UPDATES_PER_ROUND = 60;
const ROUNDS = Number(process.env.ROUNDS || 5);
const PROFILED_UPDATES = 200;
const PROFILE_FOLDER = path.join(__dirname, 'profiles');
const FUNCTIONS_SHOWN = 15;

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

// Prints which functions took the most time, without what they called.
function printSlowestFunctions(profile) {
  const names = new Map();
  for (const node of profile.nodes) {
    names.set(node.id, node.callFrame.functionName || '(anonymous)');
  }
  const times = new Map();
  profile.samples.forEach((id, i) => {
    const name = names.get(id);
    if (name !== '(idle)' && name !== '(program)' && name !== '(root)') {
      times.set(name, (times.get(name) || 0) + profile.timeDeltas[i]);
    }
  });
  const slowest = [...times].sort((a, b) => b[1] - a[1]);
  for (const [name, microseconds] of slowest.slice(0, FUNCTIONS_SHOWN)) {
    const perUpdate = microseconds / 1000 / PROFILED_UPDATES;
    console.log(`  ${perUpdate.toFixed(3)} ms  ${name}`);
  }
}

async function profileKind(build, script, kind) {
  const profile = await withNewPage(script, async page => {
    await page.evaluate(name => window.mountRows(name), kind);
    const session = await page.context().newCDPSession(page);
    await session.send('Profiler.enable');
    await session.send('Profiler.start');
    await page.evaluate(
      ([name, count]) => window.measureUpdates(name, count),
      [kind, PROFILED_UPDATES]
    );
    return (await session.send('Profiler.stop')).profile;
  });
  const fileName = `${build.name}-${kind.replace(/[^a-z]+/gi, '-')}.cpuprofile`;
  fs.mkdirSync(PROFILE_FOLDER, {recursive: true});
  fs.writeFileSync(
    path.join(PROFILE_FOLDER, fileName),
    JSON.stringify(profile)
  );
  console.log(`${kind}, ${build.name}: profiles/${fileName}`);
  printSlowestFunctions(profile);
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
      for (let i = 0; i < builds.length; i++) {
        await profileKind(builds[i], scripts[i], kind);
      }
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

'use strict';

// Measures updates that render a lot of components again that return the same, and
// where that time goes. The apps are in src/skips-app.js. See the README for how to
// run it.

const {
  findBuilds,
  bundleWithBuild,
  withNewPage,
  getMedian,
} = require('./builds');

const ROUNDS = Number(process.env.ROUNDS || 5);
const UPDATES_PER_ROUND = 100;
const PROFILED_UPDATES = 300;

const CREATES_ELEMENTS = /jsx|createElement|ReactElement/;
const IS_COMMIT = /^(commit|flush(Mutation|Layout|Passive|Spawned))/;
const CALLS_COMPONENTS =
  /renderWithHooks|finishRenderingHooks|renderFunctionComponent|renderWork|renderEarly|^use[A-Z]|update(WorkInProgressHook|Reducer|Memo|Callback)|[cC]ontext|createWorkInProgress|createFiber|FiberNode/;

// Puts each sample in one group, by the function that was running and its callers.
function getTimePerGroup(profile, componentNames) {
  const nodes = new Map(profile.nodes.map(node => [node.id, node]));
  const parents = new Map();
  for (const node of profile.nodes) {
    for (const child of node.children || []) {
      parents.set(child, node.id);
    }
  }
  const getName = id =>
    nodes.get(id).callFrame.functionName.replace(/^exports\./, '');
  const getGroup = id => {
    const name = getName(id);
    if (name === '(garbage collector)') {
      return 'garbage';
    }
    if (/^\((idle|program|root)\)$/.test(name)) {
      return null;
    }
    let isRender = false;
    for (let node = id; node !== undefined; node = parents.get(node)) {
      const caller = getName(node);
      if (componentNames.includes(caller)) {
        return CREATES_ELEMENTS.test(name)
          ? 'elements'
          : CALLS_COMPONENTS.test(name)
            ? 'around calls'
            : 'components';
      }
      if (IS_COMMIT.test(caller)) {
        return 'commit';
      }
      isRender = isRender || caller.startsWith('renderRoot');
    }
    if (!isRender) {
      return 'other';
    }
    return CALLS_COMPONENTS.test(name) ? 'around calls' : 'compare';
  };
  const times = {
    components: 0,
    elements: 0,
    'around calls': 0,
    compare: 0,
    commit: 0,
    garbage: 0,
    other: 0,
  };
  const functions = new Map();
  profile.samples.forEach((id, i) => {
    const group = getGroup(id);
    if (group !== null) {
      const ms = profile.timeDeltas[i] / 1000 / PROFILED_UPDATES;
      times[group] += ms;
      const name = `${group}: ${getName(id)}`;
      functions.set(name, (functions.get(name) || 0) + ms);
    }
  });
  return {times, functions};
}

function profileUpdates(script, kind, isMemoized) {
  return withNewPage(script, async page => {
    await page.evaluate(args => window.mountApp(...args), [kind, isMemoized]);
    const names = await page.evaluate(() => window.componentNames);
    const session = await page.context().newCDPSession(page);
    await session.send('Profiler.enable');
    await session.send('Profiler.setSamplingInterval', {interval: 100});
    await session.send('Profiler.start');
    await page.evaluate(
      count => window.measureUpdates(count),
      PROFILED_UPDATES
    );
    const {profile} = await session.send('Profiler.stop');
    return getTimePerGroup(profile, names);
  });
}

function measureUpdates(script, kind, isMemoized) {
  return withNewPage(script, async page => {
    await page.evaluate(args => window.mountApp(...args), [kind, isMemoized]);
    const durations = await page.evaluate(
      count => window.measureUpdates(count),
      UPDATES_PER_ROUND
    );
    const output = await page.evaluate(() => window.getOutput());
    // Something else on the machine can only make an update slower.
    durations.sort((a, b) => a - b);
    return {duration: durations[durations.length >> 2], output};
  });
}

function printProfile(label, {times, functions}) {
  const groups = Object.entries(times)
    .map(([group, ms]) => `${group} ${ms.toFixed(3)}`)
    .join('  ');
  console.log(`${label}: ${groups}`);
  if (process.env.FUNCTIONS === '1') {
    const slowest = [...functions].sort((a, b) => b[1] - a[1]);
    for (const [name, ms] of slowest.slice(0, 22)) {
      console.log(`    ${ms.toFixed(3)}  ${name}`);
    }
  }
}

async function compareBuilds(builds, scripts, kind, isMemoized) {
  const durations = builds.map(() => []);
  const outputs = new Set();
  for (let round = 0; round < ROUNDS; round++) {
    for (let j = 0; j < builds.length; j++) {
      // Every other round starts with the last build, in case the machine gets
      // slower or faster over time.
      const i = round % 2 === 0 ? j : builds.length - 1 - j;
      const result = await measureUpdates(scripts[i], kind, isMemoized);
      durations[i].push(result.duration);
      outputs.add(result.output);
    }
  }
  return {medians: durations.map(getMedian), isSameOutput: outputs.size === 1};
}

async function main() {
  const folders = process.argv.slice(2);
  if (folders.length === 0) {
    console.error('Usage: node skips.js <build> [more builds]');
    process.exit(2);
  }
  const builds = findBuilds(folders);
  const scripts = [];
  for (const build of builds) {
    scripts.push((await bundleWithBuild(build, 'src/skips-app.js')).text);
  }
  const kinds = await withNewPage(scripts[0], page =>
    page.evaluate(() => window.kinds)
  );
  for (const kind of kinds) {
    for (const isMemoized of [false, true]) {
      const label = `${kind}, ${isMemoized ? 'by hand' : 'as written'}`;
      if (process.env.PROFILE === '1') {
        for (let i = 0; i < builds.length; i++) {
          printProfile(
            `${label}, ${builds[i].name}`,
            await profileUpdates(scripts[i], kind, isMemoized)
          );
        }
        continue;
      }
      const {medians, isSameOutput} = await compareBuilds(
        builds,
        scripts,
        kind,
        isMemoized
      );
      const times = medians.map(
        (ms, i) => `${builds[i].name} ${ms.toFixed(2)}`
      );
      console.log(`${label}: ${times.join('  ')}`);
      if (!isSameOutput) {
        console.log('  The builds rendered different output.');
        process.exitCode = 1;
      }
    }
  }
}

main();

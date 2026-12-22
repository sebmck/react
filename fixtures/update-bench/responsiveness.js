'use strict';

// Measures how long someone waits for a click or a letter while React is busy. See the
// README for how to run it.

const {
  findBuilds,
  bundleWithBuild,
  withBrowser,
  withNewPage,
  saveRuns,
} = require('./builds');

const isReal = process.env.REAL === '1';
const ROUNDS = Number(process.env.ROUNDS || (isReal ? 3 : 1));
// How often each scenario runs in a round.
const TIMES = Number(process.env.TIMES || (isReal ? 12 : 200));

const SCENARIOS = {
  open: 'Open a page in a transition',
  update: 'Update a page in a transition',
  hydrate: 'Hydrate a page with Suspense',
  'hydrate-whole': 'Hydrate a page without Suspense',
  pieces: 'Data arrives in 40 pieces',
  socket: 'Small updates from a socket',
  restarts: 'Open a page that starts over with each letter',
  long: 'Open a page that takes 7 seconds',
  'animation-sync': 'The same, with flushSync in each frame',
  'animation-above': 'The same, but each frame undoes the work',
  'animation-slow': 'The same, but each frame undoes nearly all of it',
  'animation-back': 'The same, but it goes back and forth',
  'animation-state': 'The same, with setState in each frame',
  'animation-other': 'The same, with an animation of 10 ms in each frame',
  'compete-other': 'The same, and another transition after 3 seconds',
  'compete-late': 'The same, and another transition after 6 seconds',
  'compete-replace': 'The same, and another page instead after 6 seconds',
  'compete-many': 'The same, and another transition each second',
  'compete-always': 'The same, and more transitions than it can keep up with',
};

// These take seconds.
const isLong = name => /^(long|restarts|animation|compete)/.test(name);

function getTargets(name) {
  return name.startsWith('hydrate')
    ? ['counter', 'late-counter', 'field']
    : ['counter', 'field'];
}

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

async function measureRealInput(page, name) {
  await page.evaluate(it => window.prepareScenario(it), name);
  let isFinished = false;
  let totalTime = 0;
  const running = (async () => {
    const times = isLong(name) ? 1 : TIMES;
    for (let i = 0; i < times; i++) {
      totalTime += await page.evaluate(it => window.runScenario(it), name);
    }
    isFinished = true;
  })();
  while (!isFinished) {
    await wait(20 + Math.random() * 250);
    // The counter or the field. Both are always in the same place, and asking the page for
    // it would have to wait for React.
    if (Math.random() < 0.5) {
      await page.mouse.click(60, 20);
    } else {
      await page.mouse.click(190, 20);
      await page.keyboard.press('a');
    }
  }
  await running;
  await wait(100);
  const {interactions, activity, milestones} = await page.evaluate(() => ({
    milestones: window.milestones,
    interactions: window.interactions,
    activity: window.activity,
  }));
  return {interactions, activity, milestones, totalTime};
}

async function measure(build, script, name, round) {
  if (isReal) {
    const input = await bundleWithBuild(build, 'src/responsiveness-input.js');
    return withNewPage(input.text + script, page =>
      measureRealInput(page, name)
    );
  }
  const browser = await bundleWithBuild(build, 'src/simulated-browser.js');
  const options = {paintsAfterInput: process.env.OTHER_BROWSER !== '1'};
  return withNewPage(
    `window.simulationOptions = ${JSON.stringify(options)};${browser.text}${script}`,
    async page => {
      page.on('pageerror', error => {
        console.error(error);
        process.exit(1);
      });
      page.on('console', message => console.error(message.text()));
      return page.evaluate(
        args => window.simulatedBrowser.simulate(...args),
        [
          name,
          isLong(name) ? Math.ceil(TIMES / 20) : TIMES,
          getTargets(name),
          1000 + round,
        ]
      );
    }
  );
}

function getPercentile(sorted, fraction) {
  return sorted[
    Math.min(sorted.length - 1, Math.floor(sorted.length * fraction))
  ];
}

// What was running when the input arrived has to finish first, for example a component.
// Whatever ran after that could have waited.
function getAvoidableDelay({time, start, activity}) {
  const running = activity.find(it => it[1] <= time && it[2] > time);
  return start - (running === undefined ? time : Math.min(running[2], start));
}

const PHASES = [
  ['until React runs', it => it.start - it.time],
  ['  avoidable', it => getAvoidableDelay(it)],
  ["React's own time", it => it.end - it.start],
  ['until the paint', it => it.painted - it.end],
  ['all of it', it => it.painted - it.time],
];

// What took the most time between an input and its paint.
function findCause(interaction, activity) {
  const totals = new Map();
  let rest = interaction.painted - interaction.time;
  for (const [label, start, end] of activity) {
    const overlap =
      Math.min(end, interaction.painted) - Math.max(start, interaction.time);
    if (overlap > 0) {
      totals.set(label, (totals.get(label) ?? 0) + overlap);
      rest -= overlap;
    }
  }
  totals.set('the rest of React and the browser', rest);
  return [...totals].sort((a, b) => b[1] - a[1]);
}

function printResult(build, results) {
  const interactions = results.flatMap(result =>
    result.interactions.map(it => ({...it, activity: result.activity}))
  );
  const totalTime = results.reduce((sum, result) => sum + result.totalTime, 0);
  console.log(
    `  ${build.name}: ${interactions.length} inputs, ${(totalTime / 1000).toFixed(2)} s of work`
  );
  const milestones = new Map();
  for (const [label, value] of results.flatMap(result => result.milestones)) {
    milestones.set(label, [...(milestones.get(label) ?? []), value]);
  }
  for (const [label, values] of milestones) {
    const sorted = values.sort((a, b) => a - b);
    console.log(
      `    ${label}: ${[0, 0.5, 1].map(it => getPercentile(sorted, it).toFixed(0)).join(' / ')}`
    );
  }
  for (const [label, getDuration] of PHASES) {
    const sorted = interactions
      .map(it => getDuration(it))
      .sort((a, b) => a - b);
    console.log(
      `    ${label.padEnd(20)}` +
        [0.5, 0.98, 1]
          .map(it => `${getPercentile(sorted, it).toFixed(1)} ms`.padStart(12))
          .join('')
    );
  }
  const delayed = interactions.filter(({activity, end, frame}) =>
    activity.some(it => it[1] >= end && it[2] <= frame)
  );
  console.log(
    `    React went on before the paint after ${delayed.length} of them`
  );
  const getTotal = PHASES[PHASES.length - 1][1];
  const slowest = [...interactions]
    .sort((a, b) => getTotal(b) - getTotal(a))
    .slice(0, Math.ceil(interactions.length * 0.02));
  const causes = new Map();
  for (const interaction of slowest) {
    for (const [label, ms] of findCause(interaction, interaction.activity)) {
      causes.set(label, (causes.get(label) ?? 0) + ms / slowest.length);
    }
  }
  console.log(
    '    the slowest 2% wait for: ' +
      [...causes]
        .sort((a, b) => b[1] - a[1])
        .filter(([, ms]) => ms >= 0.5)
        .map(([label, ms]) => `${label} ${ms.toFixed(1)} ms`)
        .join(', ')
  );
  return interactions.map(getTotal);
}

async function main() {
  const args = process.argv.slice(2);
  const only = args.indexOf('--only');
  const names =
    only === -1 ? Object.keys(SCENARIOS) : args.splice(only).slice(1);
  const builds = findBuilds(args);
  if (builds.length === 0 || names.some(name => !(name in SCENARIOS))) {
    console.error(
      'Usage: yarn responsiveness <build> [more builds] [--only ' +
        `${Object.keys(SCENARIOS).join(' ')}]`
    );
    process.exit(2);
  }
  const scripts = [];
  for (const build of builds) {
    scripts.push(
      (await bundleWithBuild(build, 'src/responsiveness-app.js')).text
    );
  }
  console.log(
    `${''.padEnd(24)}${'median'.padStart(12)}${'98%'.padStart(12)}${'worst'.padStart(12)}`
  );
  for (const name of names) {
    const results = builds.map(() => []);
    for (let round = 0; round < ROUNDS; round++) {
      const order = builds.map((_, i) => i);
      if (round % 2 === 1) {
        order.reverse();
      }
      for (const i of order) {
        results[i].push(await measure(builds[i], scripts[i], name, round));
      }
    }
    console.log(SCENARIOS[name]);
    const totals = builds.map((build, i) => printResult(build, results[i]));
    saveRuns(name, builds, totals);
  }
}

withBrowser(main);

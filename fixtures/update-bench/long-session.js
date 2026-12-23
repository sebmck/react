'use strict';

// Uses the realistic app at random for a long time, with two versions of React. After every
// step, both pages have to be the same. And every few minutes, it looks at what's left in memory.
// A leak or a slow drift only shows after a long time.
//
//   node long-session.js <build a> <build b>
//
//   MINUTES_OF_USE=60   How long. The default is 10. On a busy server, that's
//                       about 700 steps a minute.
//   SEED=1              Where the random steps start.
//   JSON=<file>         Also writes down everything that was measured.
//
// Both use what an app gets in production: the ES modules, bundled and minified. It exits with
// 1 if a page was different, or if something keeps growing with the last build, but not with
// the first one.

const fs = require('fs');
const {bundleWithBuild, findBuilds, launchBrowser} = require('./builds');

const MINUTES = Number(process.env.MINUTES_OF_USE || 10);
const STEPS_AT_ONCE = 500;
// How many times it looks at the memory.
const SAMPLES = 24;
const METRICS = {
  JSHeapUsedSize: 'memory, MB',
  Nodes: 'nodes of the page',
  JSEventListeners: 'event listeners',
};
// How much more there may be at the end than after the first quarter. In the beginning, the
// browser still compiles, and that stays.
const MAX_GROWTH = {JSHeapUsedSize: 0.05, Nodes: 0.02, JSEventListeners: 0.02};

async function openPage(browser, build) {
  const {text} = await bundleWithBuild(build, 'src/long-session-app.js', {
    minify: true,
  });
  const context = await browser.newContext();
  const page = await context.newPage();
  page.on('pageerror', error => build.errors.push(String(error)));
  await page.setContent('<body><div id="root"></div></body>');
  await page.addScriptTag({content: text});
  const session = await context.newCDPSession(page);
  await session.send('Performance.enable');
  return {build, page, session};
}

async function measure({page, session}) {
  await page.evaluate(() => window.rest());
  for (let i = 0; i < 2; i++) {
    await session.send('HeapProfiler.collectGarbage');
  }
  const {metrics} = await session.send('Performance.getMetrics');
  return Object.fromEntries(
    metrics
      .filter(({name}) => name in METRICS)
      .map(({name, value}) => [name, value])
  );
}

const getGrowth = values =>
  values[values.length - 1] / values[values.length >> 2] - 1;

const format = (name, value) =>
  name === 'JSHeapUsedSize' ? (value / 1e6).toFixed(2) : String(value);

async function main() {
  const builds = findBuilds(process.argv.slice(2));
  if (builds.length !== 2) {
    console.error('Usage: node long-session.js <build a> <build b>');
    process.exit(2);
  }
  builds.forEach(build => (build.errors = []));
  const browser = await launchBrowser('chromium');
  const problems = [];
  let count = 0;
  const samples = [[], []];
  const kinds = new Map();
  try {
    const pages = await Promise.all(
      builds.map(build => openPage(browser, build))
    );
    const start = Date.now();
    let seed = Number(process.env.SEED || 1);
    while (problems.length === 0) {
      const [a, b] = await Promise.all(
        pages.map(({page}) =>
          page.evaluate(
            ([first, length]) => window.runSteps(first, length),
            [seed, STEPS_AT_ONCE]
          )
        )
      );
      const index = a.findIndex(
        ([name, html], i) => name !== b[i][0] || html !== b[i][1]
      );
      if (index !== -1) {
        problems.push(
          `Step ${seed + index}: different page after "${a[index][0]}"`
        );
      }
      a.forEach(([name]) => kinds.set(name, (kinds.get(name) ?? 0) + 1));
      count += index === -1 ? STEPS_AT_ONCE : index + 1;
      seed += STEPS_AT_ONCE;
      const minutes = (Date.now() - start) / 60000;
      if (
        minutes >= (samples[0].length / (SAMPLES - 1)) * MINUTES &&
        problems.length === 0
      ) {
        for (const [i, page] of pages.entries()) {
          samples[i].push({step: count, ...(await measure(page))});
        }
      }
      if (minutes >= MINUTES) {
        break;
      }
    }
  } finally {
    await browser.close();
  }

  for (const {name, errors} of builds) {
    problems.push(...errors.slice(0, 3).map(error => `${name}: ${error}`));
  }
  console.log(`chromium ${browser.version()}\n`);
  for (const [name, label] of Object.entries(METRICS)) {
    const [a, b] = samples.map(ofBuild => ofBuild.map(it => it[name]));
    console.log(label);
    [a, b].forEach((values, i) => {
      const growth = getGrowth(values);
      console.log(
        `  ${builds[i].name.padEnd(28)}` +
          values.map(value => format(name, value)).join(' ') +
          `  (${(growth * 100).toFixed(1)}% since the first quarter)`
      );
    });
    if (
      getGrowth(b) > MAX_GROWTH[name] &&
      getGrowth(b) > 1.5 * Math.max(0, getGrowth(a))
    ) {
      problems.push(`${label}: it keeps growing with ${builds[1].name}`);
    }
  }
  console.log(
    `\n${[...kinds]
      .sort((a, b) => b[1] - a[1])
      .map(([name, times]) => `${name} ${times}`)
      .join(', ')}`
  );
  console.log(`\nsteps: ${count}\nproblems: ${problems.length}`);
  problems.forEach(problem => console.log(`  ${problem}`));
  if (process.env.JSON) {
    fs.writeFileSync(
      process.env.JSON,
      JSON.stringify({steps: count, problems, samples}, null, 2)
    );
  }
  process.exitCode = problems.length > 0 ? 1 : 0;
}

main().catch(error => {
  console.error(error);
  process.exit(1);
});

'use strict';

// Measures how much memory React needs, from a list of 10,000 rows to an app that
// someone used for a while. See the README for how to run it.

const {
  bundleAll,
  findBuilds,
  bundleWithBuild,
  getWorkerCount,
  runPool,
  withBrowserPool,
  withContextPage,
  getMedian,
  saveRuns,
} = require('./builds');
const fs = require('fs');
const path = require('path');

const ROUNDS = Number(process.env.ROUNDS || 5);

// How many bytes are allocated between two samples, on average.
const SAMPLING_INTERVAL = 128;

const METRICS = {
  // The elements themselves are in the browser's memory, everything else is in the
  // JavaScript heap. That's React's objects, but also the app's own, like its data,
  // and a small object for each element that JavaScript has seen.
  javascript: {title: 'MB of JavaScript objects', unit: 1e6},
  browser: {title: 'MB of elements in the browser', unit: 1e6},
  nodes: {title: 'elements and texts that exist', unit: 1},
  // Everything that was created, also what isn't needed anymore. The more this is,
  // the more often the browser has to collect garbage. While something opens, it's also
  // the most that can be in use at one time.
  allocated: {title: 'KB allocated each time', unit: 1e3},
  renders: {title: 'components rendered each time', unit: 1},
};

// Returns how many bytes a callback allocates, also if they're collected right away.
// The browser takes a sample every few objects, so it's off by up to a few percent.
async function measureAllocations(session, callback) {
  await session.send('HeapProfiler.startSampling', {
    samplingInterval: SAMPLING_INTERVAL,
    includeObjectsCollectedByMajorGC: true,
    includeObjectsCollectedByMinorGC: true,
  });
  await callback();
  const {profile} = await session.send('HeapProfiler.stopSampling');
  const sum = ({selfSize, children}) =>
    children.reduce((size, child) => size + sum(child), selfSize);
  return sum(profile.head);
}

// Returns what's in use, without what can be collected.
async function measureMemory(page, session) {
  // Two cycles of major GC + CDP collectGarbage + short event-loop turn let Blink Oilpan
  // finish multi-cycle detached DOM sweeping without sleeping 4 * 50 ms = 200 ms per step.
  for (let i = 0; i < 2; i++) {
    await page.evaluate(
      () =>
        new Promise(resolve => {
          if (window.gc) {
            window.gc({type: 'major', execution: 'sync'});
          }
          setTimeout(resolve, 5);
        })
    );
    await session.send('HeapProfiler.collectGarbage');
  }
  const {metrics} = await session.send('Performance.getMetrics');
  const usage = await session.send('Runtime.getHeapUsage');
  return {
    javascript: usage.usedSize,
    browser: usage.embedderHeapUsedSize,
    nodes: metrics.find(({name}) => name === 'Nodes').value,
  };
}

// Calls back with an isolated page that has the app, and that nothing was measured in before.
function withApp(browser, script, html, callback) {
  return withContextPage(browser, script, async page => {
    const errors = [];
    page.on('pageerror', error => errors.push(error));
    if (html !== undefined) {
      await page.evaluate(text => (window.serverHTML = text), html);
    }
    const result = await callback(page);
    if (errors.length > 0) {
      throw errors[0];
    }
    return result;
  });
}

// Returns the result of each step, by the name of the metric.
function measureRound(browser, script, name, steps, html) {
  return withApp(browser, script, html, async page => {
    const session = await page.context().newCDPSession(page);
    await session.send('Performance.enable');
    const empty = await measureMemory(page, session);
    const results = {};
    for (const [index, step] of steps.entries()) {
      const rendersBefore = await page.evaluate(() => memory.getRenderCount());
      const allocated = await measureAllocations(session, () =>
        page.evaluate(args => memory.runStep(...args), [name, index])
      );
      const renders =
        (await page.evaluate(() => memory.getRenderCount())) - rendersBefore;
      const {
        javascript,
        browser: browserBytes,
        nodes,
      } = await measureMemory(page, session);
      results[step.name] = {
        javascript: javascript - empty.javascript,
        browser: browserBytes - empty.browser,
        nodes: nodes - empty.nodes,
        allocated: allocated / step.times,
        ...(renders > 0 && {renders: renders / step.times}),
      };
    }
    return {results, output: await page.evaluate(() => memory.getOutput())};
  });
}

function formatMedianAndRange(values, unit) {
  const [median, min, max] = [
    getMedian(values),
    Math.min(...values),
    Math.max(...values),
  ].map(value => (value / unit).toFixed(unit === 1e6 ? 2 : 0));
  return `${median} (${min} to ${max})`.padStart(26);
}

// The rows of one metric, for all scenarios and steps that have it.
function printTable(metric, builds, rows) {
  const {title, unit} = METRICS[metric];
  const lines = rows.filter(({runs}) => runs[0][0][metric] !== undefined);
  if (lines.length === 0) {
    return;
  }
  const names = builds.map(build => build.name.padStart(26)).join('');
  console.log(title.padEnd(64) + names);
  for (const {label, runs} of lines) {
    const values = runs.map(results => results.map(result => result[metric]));
    saveRuns(`${title}: ${label}`, builds, values);
    const cells = values.map(numbers => formatMedianAndRange(numbers, unit));
    console.log(label.padEnd(64) + cells.join(''));
  }
  console.log();
}

// All builds hydrate the same HTML, from the first build that can render it.
async function renderHTML(builds, page) {
  const build = builds.find(({root}) =>
    fs.existsSync(
      path.join(root, 'react-dom/cjs/react-dom-server.node.production.js')
    )
  );
  if (build === undefined) {
    return null;
  }
  const {text} = await bundleWithBuild(build, 'src/realistic-server.js', {
    platform: 'node',
    format: 'cjs',
  });
  const module = {exports: {}};
  new Function('module', 'exports', 'require', text)(
    module,
    module.exports,
    require
  );
  return module.exports.renderPage(page);
}

async function main() {
  const args = process.argv.slice(2);
  const onlyIndex = args.indexOf('--only');
  const only = onlyIndex === -1 ? null : args.splice(onlyIndex).slice(1);
  const builds = findBuilds(args);
  if (builds.length === 0) {
    console.error('Usage: yarn memory <build> [more builds] [--only <names>]');
    process.exit(2);
  }
  const scripts = (
    await bundleAll(builds, 'src/memory-app.js', {globalName: 'memory'})
  ).map(file => file.text);

  let allScenarios;
  await withBrowserPool(1, async ([browser]) => {
    allScenarios = await withApp(browser, scripts[0], undefined, page =>
      page.evaluate(() =>
        Object.entries(memory.scenarios).map(([name, {steps, needsHTML}]) => ({
          name,
          needsHTML,
          steps: steps.map(({name: step, times = 1}) => ({name: step, times})),
        }))
      )
    );
  });

  const scenarios = allScenarios.filter(
    ({name}) => only === null || only.some(part => name.includes(part))
  );
  if (scenarios.length === 0) {
    const names = allScenarios.map(({name}) => name).join(', ');
    console.error(`There's no such scenario. These exist: ${names}`);
    process.exit(2);
  }

  // Prepare active scenarios & render server HTML upfront.
  const activeScenarios = [];
  for (const scenario of scenarios) {
    let html;
    if (scenario.needsHTML !== undefined) {
      html = await renderHTML(builds, scenario.needsHTML);
      if (html === null) {
        console.log(
          `Skipped "${scenario.name}", because no build has react-dom/server. ` +
            'Make one with SERVER=1.\n'
        );
        continue;
      }
    }
    activeScenarios.push({
      scenario,
      html,
      rounds: builds.map(() => new Array(ROUNDS)),
    });
  }

  // Memory usage in bytes is independent of CPU contention, so run rounds & builds in parallel.
  // Cap workers at 4 so paused-render scenarios stay well below React's 5s transition expiry.
  const tasks = [];
  for (let s = 0; s < activeScenarios.length; s++) {
    for (let round = 0; round < ROUNDS; round++) {
      for (let i = 0; i < builds.length; i++) {
        const buildIndex = (i + round) % builds.length;
        tasks.push({s, round, buildIndex});
      }
    }
  }
  if (tasks.length > 0) {
    const workerCount = getWorkerCount(tasks.length, {
      deterministic: true,
      max: 4,
    });
    await withBrowserPool(workerCount, async browsers => {
      await runPool(
        browsers,
        tasks,
        async (browser, {s, round, buildIndex}) => {
          const {scenario, html, rounds} = activeScenarios[s];
          rounds[buildIndex][round] = await measureRound(
            browser,
            scripts[buildIndex],
            scenario.name,
            scenario.steps,
            html
          );
        }
      );
    });
  }

  // One for each step, with the results of each build.
  const rows = [];
  for (const {scenario, rounds} of activeScenarios) {
    const [expected, ...others] = rounds.flat().map(({output}) => output);
    const different = others.find(output => output !== expected);
    if (different !== undefined) {
      const start = [...expected].findIndex((c, i) => c !== different[i]) - 40;
      const [first, second] = [expected, different].map(output =>
        output.slice(Math.max(0, start), start + 120)
      );
      console.log(
        `Different output in "${scenario.name}":\n${first}\n${second}\n`
      );
      process.exitCode = 1;
    }
    for (const {name: step} of scenario.steps) {
      rows.push({
        // The list was here before the others, and graphs know its labels.
        label: scenario.name === 'list' ? step : `${scenario.name}, ${step}`,
        runs: rounds.map(results => results.map(run => run.results[step])),
      });
    }
  }
  for (const metric of Object.keys(METRICS)) {
    printTable(metric, builds, rows);
  }
}

main();

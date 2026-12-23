'use strict';

// Finds what needs more work than in another build, without knowing where to look.
//
//   yarn find-slow <build of React today> <build> [seeds, 1-400]
//
// Random apps do the same steps with both builds, and what React does in each is counted.
// Every fourth random app renders the whole document, unless it hydrates. Those are shown
// as document(...). The steps with many more operations are made smaller until only what
// causes them is left. Those are grouped by step and by the function with most of the
// extra operations. There's no time in it, so it says the same on each computer.
//
//   SERVER=folder  The build for the HTML of pages that hydrate. Without this it's the
//               first of the two that has react-dom/server.
//   CORES=8     How many processes to use.
//   SHOW=30     How many causes to show.
//   JSON=file   Also save them, with the apps.
//   CHECK=file  Count the instructions for causes that JSON saved, to see how much of it
//               is real. This needs what process-counters.py says.
//   MAX_SLOWER=3  Exit with 1 if a step needs over 3% more operations, for comparing with
//               the batch before. Without this it shows those with over 25%.
//   COMPARE_APPS=100  How many apps of compare-apps.js to run too. Those come from a seed,
//               so they can't be made smaller.
//   CASES=1     Compare the apps in src/slow-cases.js, with the functions that do more
//               work than today. CASES=3. only takes those with that in their name.
//               With CHECK=1 it counts instructions instead.
//   APP='{...}' Only run this app, and show the work of each function.

const fs = require('fs');
const os = require('os');
const path = require('path');
const {PassThrough} = require('stream');
const {fork} = require('child_process');
const {JSDOM} = require('jsdom');
const {chromium} = require('playwright');
const {bundleWithBuild, findBuilds, getMedian} = require('./builds');
const {JS_FLAGS, findRendererProcess, startCounters} = require('./counters');
const compareApps = require('./compare-apps');
const {installGlobals} = require('./src/compare-runs');
const {loadCountedVersion} = require('./src/count-calls');
const {checkLoadedFiles} = require('./src/loaded-files');
const {
  createApp,
  createComponents,
  describeNode,
  describeStep,
  getSmallerApps,
} = require('./src/slow-apps');
const slowCases = require('./src/slow-cases');
const {loadServer} = require('./src/render-page');
const {PAGE, installClock, startApp} = require('./src/run-slow-app');

// Less than this is only code that's split up differently.
const MAX_SLOWER = process.env.MAX_SLOWER;
const MIN_RATIO = 1 + Number(MAX_SLOWER ?? 25) / 100;
const MIN_OPERATIONS = 100;
const MAX_COUNT_TIME = 4 * 60 * 1000;
const MAX_RUNS_TO_MAKE_SMALLER = 400;

// What the server sends for an app, with all of its data.
function renderToHTML(server, {tree}) {
  const {React, ReactDOMServer} = server;
  const {Node} = createComponents(server, null, () => true);
  return new Promise((resolve, reject) => {
    const {pipe} = ReactDOMServer.renderToPipeableStream(
      React.createElement(Node, {node: tree, value: 0}),
      {
        onAllReady() {
          const output = new PassThrough({encoding: 'utf8'});
          let html = '';
          output.on('data', text => (html += text));
          output.on('end', () => resolve(html));
          pipe(output);
        },
        onShellError: reject,
        onError() {},
        progressiveChunkSize: Infinity,
      }
    );
  });
}

async function runApp(version, app, html) {
  const {window} = new JSDOM(PAGE);
  const restore = installGlobals({
    window,
    self: window,
    document: window.document,
    navigator: window.navigator,
    FormData: window.FormData,
    HTMLFormElement: window.HTMLFormElement,
    // The app replaces these.
    setTimeout,
    clearTimeout,
    reportError: null,
  });
  const results = [];
  try {
    const clock = installClock(() => instance.Scheduler.unstable_now());
    const instance = version.createReact();
    const doStep = startApp(instance, app, {
      window,
      clock,
      scheduleTask: setImmediate,
      html,
      onRecoverableError(error) {
        throw error;
      },
    });
    for (const step of app.steps) {
      version.reset();
      await doStep(step);
      results.push({...version.take(), html: window.document.body.innerHTML});
    }
  } finally {
    restore();
    window.close();
  }
  return results;
}

function compareStep(today, ours, index) {
  const extra = Object.entries(ours.counts)
    .map(([name, count]) => ({
      name,
      operations: count.operations - (today.counts[name]?.operations ?? 0),
      calls: count.calls - (today.counts[name]?.calls ?? 0),
    }))
    .filter(({operations}) => operations > 0)
    .sort((a, b) => b.operations - a.operations);
  return {
    index,
    isSame: today.html === ours.html,
    calls: [today.calls, ours.calls],
    operations: [today.operations, ours.operations],
    ratio: ours.operations / Math.max(1, today.operations),
    difference: ours.operations - today.operations,
    top: extra.length > 0 ? extra[0].name : 'none',
    extra: extra.slice(0, 8),
  };
}

const isSlow = ({ratio, difference}) =>
  ratio >= MIN_RATIO && difference >= MIN_OPERATIONS;

const isHydrated = ({steps}) => steps[0].do === 'hydrate';

async function compareApp({today, ours, server}, app) {
  const html = isHydrated(app) ? await renderToHTML(server, app) : undefined;
  const before = await runApp(today, app, html);
  const after = await runApp(ours, app, html);
  return before.map((step, i) => compareStep(step, after[i], i));
}

// Does the same with an app of compare-apps.js.
async function compareSeed({today, ours}, seed) {
  const run = async version => {
    const results = [];
    await compareApps.runApp(version, seed, {
      features: compareApps.parseFeatures('all'),
      onStart({steps}) {
        version.reset();
        // It adds a step to these when React has done everything for it.
        steps.push = ({description, html}) => {
          results.push({...version.take(), html, description});
          return results.length;
        };
      },
    });
    return results;
  };
  const before = await run(today);
  const after = await run(ours);
  return before.map((step, i) => ({
    // One of them can have stopped with an error.
    ...compareStep(step, after[i] ?? {...step, html: null}, i),
    description: step.description,
  }));
}

async function makeSmaller(versions, app, first) {
  let current = {app, result: first};
  let runs = 0;
  let hasChanged = true;
  while (hasChanged) {
    hasChanged = false;
    for (const smaller of getSmallerApps(current.app)) {
      if (++runs > MAX_RUNS_TO_MAKE_SMALLER) {
        break;
      }
      const result = (await compareApp(versions, smaller)).at(-1);
      if (
        result.isSame &&
        isSlow(result) &&
        result.top === first.top &&
        result.ratio - 1 >= (first.ratio - 1) * 0.9
      ) {
        current = {app: smaller, result};
        hasChanged = true;
        break;
      }
    }
  }
  // Whether it's only like this the first time.
  const {tree, steps} = current.app;
  const again = [...steps, ...Array(10).fill(steps.at(-1))];
  const later = (await compareApp(versions, {tree, steps: again})).at(-1);
  return {...current, later};
}

// Builds without it still have the file that loads it.
const hasServer = folder =>
  fs.existsSync(
    path.join(folder, 'react-dom/cjs/react-dom-server.node.production.js')
  );

// Both hydrate the same HTML, so only one of them needs the server.
function loadServerOf(folders) {
  const folder = [process.env.SERVER, ...folders].find(
    name => name !== undefined && hasServer(name)
  );
  if (folder === undefined) {
    throw new Error('One of the builds needs SERVER=1, for the HTML.');
  }
  return loadServer(path.resolve(folder));
}

async function loadVersions(folders) {
  const [today, ours, server] = await Promise.all([
    loadCountedVersion('today', path.resolve(folders[0])),
    loadCountedVersion('ours', path.resolve(folders[1])),
    loadServerOf(folders),
  ]);
  return {today, ours, server};
}

async function runWorker(folders) {
  const versions = await loadVersions(folders);
  process.on('message', async ({app, seed, first}) => {
    if (seed !== undefined) {
      process.send(await compareSeed(versions, seed));
    } else if (first === undefined) {
      process.send(await compareApp(versions, app));
    } else {
      process.send(await makeSmaller(versions, app, first));
    }
  });
  process.send('ready');
}

function waitForMessage(worker) {
  return new Promise((resolve, reject) => {
    const fail = code => reject(new Error(`A process stopped with ${code}`));
    worker.once('exit', fail);
    worker.once('message', message => {
      worker.off('exit', fail);
      resolve(message);
    });
  });
}

async function runInWorkers(workers, jobs) {
  const results = Array(jobs.length);
  let next = 0;
  await Promise.all(
    workers.map(async worker => {
      while (next < jobs.length) {
        const index = next++;
        worker.send(jobs[index]);
        results[index] = await waitForMessage(worker);
      }
    })
  );
  return results;
}

// Takes the worst steps for each kind of step and function, because most of the
// others have the same cause.
function groupSlowSteps(apps, results) {
  const groups = new Map();
  const kinds = new Map();
  let different = 0;
  results.forEach((steps, i) => {
    const {tree, steps: appSteps, seed} = apps[i];
    for (const result of steps) {
      // Everything after it can be different too.
      if (!result.isSame) {
        different++;
        break;
      }
      const isSeed = seed !== undefined;
      const name = isSeed
        ? 'compare-apps.js'
        : describeStep(appSteps[result.index]);
      if (!kinds.has(name)) {
        kinds.set(name, {name, count: 0, calls: [0, 0], operations: [0, 0]});
      }
      const kind = kinds.get(name);
      kind.count++;
      for (const j of [0, 1]) {
        kind.calls[j] += result.calls[j];
        kind.operations[j] += result.operations[j];
      }
      if (isSlow(result)) {
        // Which event it is rarely matters.
        const isEvent = !isSeed && appSteps[result.index].do === 'event';
        const key = `${isEvent ? 'event' : name}, ${result.top}`;
        if (!groups.has(key)) {
          groups.set(key, {key, cases: []});
        }
        groups.get(key).cases.push({
          app: isSeed
            ? null
            : {tree, steps: appSteps.slice(0, result.index + 1)},
          seed,
          first: result,
        });
      }
    }
  });
  return {groups: [...groups.values()], kinds: [...kinds.values()], different};
}

// Counts what the processor does for the last step of an app, in Chromium. A new one for
// each, so that nothing is compiled before.
async function countInstructions(counters, script, app, html) {
  const browser = await chromium.launch({args: [`--js-flags=${JS_FLAGS}`]});
  try {
    const page = await browser.newPage();
    await page.setContent(PAGE);
    await page.addScriptTag({content: script});
    await page.evaluate(args => window.start(...args), [app, html]);
    const id = await findRendererProcess(browser);
    const measure = async times => {
      const before = await counters.read(id);
      await page.evaluate(count => window.repeat(count), times);
      return ((await counters.read(id)) - before) / times;
    };
    const first = await measure(10);
    await measure(1500);
    return {first, later: await measure(500)};
  } finally {
    await browser.close();
  }
}

async function checkInstructions(folders, cases) {
  const bundles = [];
  for (const folder of folders) {
    const build = findBuilds([folder])[0];
    const bundle = await bundleWithBuild(build, 'src/slow-app-in-browser.js', {
      plugins: [
        {
          name: 'mock-scheduler',
          setup(bundler) {
            bundler.onResolve({filter: /^scheduler$/}, () => ({
              path: path.resolve(folder, 'scheduler/unstable_mock.js'),
            }));
          },
        },
      ],
    });
    bundles.push({name: build.name, folder, files: bundle.files, bundle});
  }
  checkLoadedFiles(bundles);
  const scripts = bundles.map(({bundle}) => bundle.text);
  const server = await loadServerOf(folders);
  const count = async app => {
    const counters = startCounters();
    const html = isHydrated(app) ? await renderToHTML(server, app) : undefined;
    const results = [];
    for (const script of scripts) {
      const runs = [];
      for (let i = 0; i < 3; i++) {
        runs.push(await countInstructions(counters, script, app, html));
      }
      results.push({
        first: getMedian(runs.map(({first}) => first)),
        later: getMedian(runs.map(({later}) => later)),
      });
    }
    counters.stop();
    return results;
  };
  // What the script itself needs for each step.
  const [nothing] = await count({
    tree: {id: 'root', kind: 'state', children: []},
    steps: [{do: 'mount'}, {do: 'nothing'}],
  });
  const format = (results, name) => {
    const [today, ours] = results.map(result => result[name] - nothing[name]);
    const change = Math.round((ours / today - 1) * 100);
    return (
      `${Math.round(today / 1000)}k -> ${Math.round(ours / 1000)}k`.padEnd(18) +
      `${change > 0 ? '+' : ''}${change}%`.padEnd(8)
    );
  };
  console.log('Instructions of a step, the first 10 times and after 1,500:');
  let hasStopped = false;
  const waiting = [...cases];
  const work = async () => {
    while (waiting.length > 0) {
      const {name, app} = waiting.shift();
      // With several at once, the counters of a process sometimes never answer.
      const results = await Promise.race([
        count(app),
        new Promise(resolve => setTimeout(resolve, MAX_COUNT_TIME, null)),
      ]);
      if (results === null) {
        console.log(`${name}: not counted, try it alone with CORES=1`);
        hasStopped = true;
        continue;
      }
      console.log(
        format(results, 'first') +
          format(results, 'later') +
          `${name}: ${describeNode(app.tree)}`
      );
    }
  };
  await Promise.all(Array.from({length: getCores()}, work));
  if (hasStopped) {
    process.exit(1);
  }
}

const getCores = () =>
  Number(process.env.CORES ?? Math.max(1, os.cpus().length >> 1));

const formatExtra = extra =>
  extra
    .slice(0, 6)
    .map(({name, operations}) => `${name} +${operations}`)
    .join(', ');

const formatRatio = ([today, ours]) =>
  ((ours / Math.max(1, today)).toFixed(1) + 'x').padStart(7);

async function main() {
  const [today, ours, seeds = '1-400'] = process.argv.slice(2);
  const {APP, CASES, CHECK} = process.env;
  const versions = CHECK ? null : await loadVersions([today, ours]);
  if (versions !== null) {
    checkLoadedFiles([versions.today, versions.ours]);
  }
  if (APP !== undefined) {
    const app = JSON.parse(APP);
    const results = await compareApp(versions, app);
    results.forEach((result, i) =>
      console.log(describeStep(app.steps[i]), result)
    );
    return;
  }
  const cases = slowCases.filter(
    ({name}) => CASES === '1' || name.includes(CASES)
  );
  if (CHECK) {
    await checkInstructions(
      [today, ours],
      CASES
        ? cases
        : JSON.parse(fs.readFileSync(CHECK, 'utf8')).map(({key, app}) => ({
            name: key,
            app,
          }))
    );
    return;
  }
  if (CASES) {
    for (const {name, app} of cases) {
      const {operations, extra} = (await compareApp(versions, app)).at(-1);
      console.log(
        `${formatRatio(operations)}  ${name}, ` +
          `${operations.join(' -> ')} operations`
      );
      console.log(`${' '.repeat(9)}${formatExtra(extra)}`);
    }
    return;
  }
  const [from, to = from] = seeds.split('-').map(Number);
  const start = Date.now();
  const workers = await Promise.all(
    Array.from({length: getCores()}, async () => {
      const worker = fork(__filename, [today, ours], {
        env: {...process.env, FIND_SLOW_WORKER: '1'},
      });
      await waitForMessage(worker);
      return worker;
    })
  );
  const apps = [
    ...slowCases.map(({app}) => app),
    ...Array.from({length: to - from + 1}, (_, i) => createApp(from + i)),
    ...Array.from(
      {length: Number(process.env.COMPARE_APPS ?? 100)},
      (_, i) => ({
        seed: i + 1,
      })
    ),
  ];
  const results = await runInWorkers(
    workers,
    apps.map(app => (app.seed === undefined ? {app} : app))
  );
  const {groups, kinds, different} = groupSlowSteps(apps, results);
  const middle = Date.now();

  const all = groups.flatMap(({key, cases}) => {
    const getWorst = name =>
      cases.reduce((a, b) => (b.first[name] > a.first[name] ? b : a));
    return [...new Set([getWorst('ratio'), getWorst('difference')])].map(
      worst => ({...worst, key, count: cases.length})
    );
  });
  const jobs = all.filter(({app}) => app !== null);
  const smaller = await runInWorkers(
    workers,
    jobs.map(({app, first}) => ({app, first}))
  );
  workers.forEach(worker => worker.disconnect());

  const seen = new Set();
  const causes = smaller
    .map((result, i) => ({...result, key: jobs[i].key, count: jobs[i].count}))
    .filter(({key, app}) => {
      const name = `${key} ${describeNode(app.tree)}`;
      return !seen.has(name) && seen.add(name);
    })
    .sort((a, b) => b.result.ratio - a.result.ratio);

  const toSeconds = time => Math.round(time / 1000);
  console.log(
    `${apps.length} apps, ${different} of them until the pages were different, ` +
      `${groups.length} groups of slow steps. ${toSeconds(middle - start)} s to ` +
      `find them, ${toSeconds(Date.now() - middle)} s to make them smaller.`
  );
  console.log('\nAll steps (operations, calls):');
  kinds
    .sort(
      (a, b) =>
        b.operations[1] / b.operations[0] - a.operations[1] / a.operations[0]
    )
    .forEach(({name, count, calls, operations}) =>
      console.log(
        `${formatRatio(operations)}${formatRatio(calls)}  ${name}, ` +
          operations.map(total => Math.round(total / count)).join(' -> ') +
          ` operations, ${count} steps`
      )
    );
  console.log(
    '\nThe slowest, made smaller (operations, calls, operations 10 steps later):'
  );
  causes
    .slice(0, Number(process.env.SHOW ?? 60))
    .forEach(({app, result, later, key, count}) => {
      const indent = ' '.repeat(23);
      console.log(
        formatRatio(result.operations) +
          formatRatio(result.calls) +
          formatRatio(later.operations) +
          `  ${key}, ${result.operations.join(' -> ')} operations, ${count} times`
      );
      console.log(
        `${indent}${describeNode(app.tree)}: ` +
          app.steps.map(describeStep).join(', ')
      );
      console.log(indent + formatExtra(result.extra));
    });
  const otherSteps = all.filter(({app}) => app === null);
  if (otherSteps.length > 0) {
    console.log('\nThe slowest of compare-apps.js:');
    otherSteps
      .sort((a, b) => b.first.ratio - a.first.ratio)
      .slice(0, 20)
      .forEach(({seed, first, count}) => {
        console.log(
          `${formatRatio(first.operations)}${formatRatio(first.calls)}  ` +
            `seed ${seed}, step ${first.index}, ${first.description}, ` +
            `${first.operations.join(' -> ')} operations, ${count} times`
        );
        console.log(' '.repeat(16) + formatExtra(first.extra));
      });
  }
  if (process.env.JSON !== undefined) {
    fs.writeFileSync(process.env.JSON, JSON.stringify(causes));
  }
  if (MAX_SLOWER !== undefined) {
    // A small step can have less than MIN_OPERATIONS more each time.
    const slower = kinds.filter(
      ({operations}) => operations[1] > operations[0] * MIN_RATIO
    );
    const isFine = slower.length === 0 && groups.length === 0;
    console.log(
      isFine
        ? `\nNo step got more than ${MAX_SLOWER}% slower.`
        : `\nSlower: ${groups.length} groups of steps, and all steps together ` +
            `of these: ${slower.map(({name}) => name).join(', ') || 'none'}.`
    );
    process.exitCode = isFine ? 0 : 1;
  }
}

const run =
  process.env.FIND_SLOW_WORKER === '1'
    ? runWorker(process.argv.slice(2))
    : main();
run.catch(error => {
  console.error(error);
  process.exit(1);
});

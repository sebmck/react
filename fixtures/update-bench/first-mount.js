'use strict';

// Counts the instructions of the first mount in a page, and lists the functions that it
// needs. See the README for how to run it.

const path = require('path');
const fs = require('fs');
const {chromium} = require('playwright');
const {findBuilds, bundleWithBuild, getMedian, saveRuns} = require('./builds');
const {startCounters, findRendererProcess, JS_FLAGS} = require('./counters');

const ROUNDS = Number(process.env.ROUNDS || 7);
const MAX_MORE = Number(process.env.MAX_MORE || Infinity);
const PAGES = ['small', 'fields'];

async function loadServer(build) {
  if (!fs.existsSync(path.join(build.root, 'react-dom/cjs'))) {
    return null;
  }
  const hasServer = fs
    .readdirSync(path.join(build.root, 'react-dom/cjs'))
    .some(name => name.includes('server.node.production'));
  if (!hasServer) {
    return null;
  }
  const {text} = await bundleWithBuild(build, 'src/first-mount-server.js', {
    platform: 'node',
    format: 'cjs',
  });
  const module = {exports: {}};
  new Function('module', 'exports', 'require', text)(
    module,
    module.exports,
    require
  );
  return module.exports;
}

async function withPage(script, html, callback) {
  const browser = await chromium.launch({args: [`--js-flags=${JS_FLAGS}`]});
  try {
    const page = await browser.newPage();
    await page.setContent(`<body><div id="root">${html || ''}</div></body>`);
    return await callback(page, browser, () =>
      page.addScriptTag({content: script})
    );
  } finally {
    await browser.close();
  }
}

const openPage = (page, name, html) =>
  page.evaluate(
    ([pageName, isFromServer]) => window.openPage(pageName, isFromServer),
    [name, html !== null]
  );

// In million instructions, without loading the script.
function countMount(counters, script, name, html) {
  return withPage(script, html, async (page, browser, load) => {
    await load();
    await page.waitForTimeout(50);
    const processId = await findRendererProcess(browser);
    const before = await counters.read(processId);
    const output = await openPage(page, name, html);
    const after = await counters.read(processId);
    return {count: (after - before) / 1e6, output};
  });
}

// The size of each function that's called, by its name.
function getCalledFunctions(script, name, html) {
  return withPage(script, html, async (page, browser, load) => {
    const session = await page.context().newCDPSession(page);
    await session.send('Profiler.enable');
    await session.send('Profiler.startPreciseCoverage', {callCount: true});
    await load();
    await session.send('Profiler.takePreciseCoverage');
    await openPage(page, name, html);
    const {result} = await session.send('Profiler.takePreciseCoverage');
    const sizes = new Map();
    for (const {functions} of result) {
      for (const {functionName, ranges} of functions) {
        const [{count, startOffset, endOffset}] = ranges;
        if (count > 0 && functionName !== '') {
          // The same name can be in several files. A bundler numbers those.
          const key = functionName.replace(/\d+$/, '');
          sizes.set(key, (sizes.get(key) || 0) + endOffset - startOffset);
        }
      }
    }
    return sizes;
  });
}

function printOnlyIn(sizes, others, title) {
  const names = [...sizes.keys()]
    .filter(name => !others.has(name))
    .sort((a, b) => sizes.get(b) - sizes.get(a));
  console.log(
    `  ${title}: ${names.map(name => `${name} ${sizes.get(name)}`).join(', ')}`
  );
}

async function main() {
  const builds = findBuilds(process.argv.slice(2));
  if (builds.length === 0) {
    console.error('Usage: yarn first-mount <build> [more builds]');
    process.exit(2);
  }
  const scripts = [];
  for (const build of builds) {
    scripts.push((await bundleWithBuild(build, 'src/first-mount-app.js')).text);
  }
  let server = null;
  for (const build of builds) {
    server = server || (await loadServer(build));
  }
  const cases = [];
  for (const name of PAGES) {
    cases.push({name, label: `${name}, on the client`, html: null});
    if (server !== null) {
      cases.push({
        name,
        label: `${name}, from a server`,
        html: server.renderPage(name),
      });
    }
  }
  const measured = [...builds, {...builds[0], name: `${builds[0].name} again`}];
  scripts.push(scripts[0]);
  const counters = startCounters();
  let isSlower = false;
  console.log(
    'million instructions'.padEnd(26) +
      measured.map(({name}) => name.padStart(24)).join('')
  );
  for (const {name, label, html} of cases) {
    const runs = measured.map(() => []);
    for (let round = 0; round < ROUNDS; round++) {
      const outputs = new Set();
      for (let i = 0; i < measured.length; i++) {
        const at = (i + round) % measured.length;
        const {count, output} = await countMount(
          counters,
          scripts[at],
          name,
          html
        );
        runs[at].push(count);
        outputs.add(output);
      }
      if (outputs.size !== 1) {
        throw new Error(`${label}: ${[...outputs].join('\n')}`);
      }
    }
    saveRuns(`first mount: ${label}`, measured, runs);
    const first = getMedian(runs[0]);
    console.log(
      label.padEnd(26) +
        runs
          .map(all => {
            const more = (getMedian(all) / first - 1) * 100;
            return `${getMedian(all).toFixed(2)} (${more.toFixed(1)}%)`;
          })
          .map(text => text.padStart(24))
          .join('')
    );
    for (let i = 1; i < builds.length; i++) {
      isSlower = isSlower || getMedian(runs[i]) > first * (1 + MAX_MORE / 100);
      if (process.env.FUNCTIONS) {
        const before = await getCalledFunctions(scripts[0], name, html);
        const after = await getCalledFunctions(scripts[i], name, html);
        printOnlyIn(before, after, `Only ${builds[0].name}`);
        printOnlyIn(after, before, `Only ${builds[i].name}`);
      }
    }
  }
  counters.stop();
  process.exit(isSlower ? 1 : 0);
}

main().catch(error => {
  console.error(error);
  process.exit(1);
});

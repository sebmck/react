'use strict';

// Counts the instructions of mounting and updating with React DevTools in the page, but
// without their window. Like instructions.js, it only works on a Mac.
//
//   node devtools-updates.js <build>,<backend.js> [more of these]
//
// A backend is what react-devtools-core has in dist/backend.js. Each build needs the one
// that works with it. Without one, it's counted without DevTools.
//
//   ROWS=200     Each row has 5 components and 10 elements.
//   ROUNDS=3     New browsers for each build.
//   DEV=1        For development builds.

const fs = require('fs');
const {chromium} = require('playwright');
const {findBuilds, bundleWithBuild, getMedian} = require('./builds');
const {
  JS_FLAGS,
  startCounters,
  findRendererProcess,
} = require('./src/count-instructions');

const ROWS = Number(process.env.ROWS || 200);
const ROUNDS = Number(process.env.ROUNDS || 3);
const MODE = process.env.DEV === '1' ? 'development' : 'production';

// How often each of these runs, first to warm up and then to count.
const COUNTS = {
  'mount and unmount': 15,
  'update all rows': 60,
  'update one row': 300,
};

const INSTALL = `
  window.ReactDevToolsBackend.initialize({
    appendComponentStack: false,
    breakOnConsoleErrors: false,
    showInlineWarningsAndErrors: true,
    hideConsoleLogsInStrictMode: false,
  });
  // These builds aren't minified, and it would complain about that.
  window.__REACT_DEVTOOLS_GLOBAL_HOOK__.checkDCE = () => {};
  window.ReactDevToolsBackend.connectWithCustomMessagingProtocol({
    onSubscribe() {},
    onUnsubscribe() {},
    onMessage() {},
  });
`;

async function countRound(counters, script, name) {
  const browser = await chromium.launch({args: [`--js-flags=${JS_FLAGS}`]});
  try {
    const page = await browser.newPage();
    await page.setContent('<body></body>');
    await page.addScriptTag({content: script});
    const run = () =>
      page.evaluate(args => window.run(...args), [name, ROWS, COUNTS[name]]);
    await run();
    const processId = await findRendererProcess(browser);
    const before = await counters.read(processId);
    await run();
    const after = await counters.read(processId);
    return (after - before) / COUNTS[name] / 1e6;
  } finally {
    await browser.close();
  }
}

async function main() {
  const args = process.argv.slice(2);
  if (args.length === 0) {
    console.error(
      'Usage: node devtools-updates.js <build>,<backend.js> [more of these]'
    );
    process.exit(2);
  }
  const cases = [];
  for (const arg of args) {
    const [folder, backend] = arg.split(',');
    const [build] = findBuilds([folder]);
    const app = await bundleWithBuild(build, 'src/devtools-app.js', {
      define: {'process.env.NODE_ENV': JSON.stringify(MODE)},
    });
    const devTools = backend
      ? `${fs.readFileSync(backend, 'utf8')};${INSTALL}`
      : '';
    cases.push({label: arg, script: `${devTools}\n${app.text}`});
  }
  const counters = startCounters();
  console.log(`${ROWS} rows, ${MODE}, million instructions`);
  for (const name of Object.keys(COUNTS)) {
    console.log(name);
    const runs = cases.map(() => []);
    for (let round = 0; round < ROUNDS; round++) {
      for (let i = 0; i < cases.length; i++) {
        runs[i].push(await countRound(counters, cases[i].script, name));
      }
    }
    const medians = runs.map(getMedian);
    for (let i = 0; i < cases.length; i++) {
      const spread = (Math.max(...runs[i]) / Math.min(...runs[i]) - 1) * 100;
      const change = (medians[i] / medians[0] - 1) * 100;
      console.log(
        `  ${medians[i].toFixed(2).padStart(8)}  ` +
          `${change.toFixed(1).padStart(6)}%  ` +
          `±${spread.toFixed(1)}%  ${cases[i].label}`
      );
    }
  }
  counters.stop();
}

main();

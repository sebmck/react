'use strict';

// Finds the functions of React that run when a page opens and in its first updates, and
// writes their names to scripts/rollup/startFunctions.json. Browsers compile those before
// they're called, see scripts/rollup/plugins/start-functions-plugin.js.
//
//   node start-functions.js <build>           Writes the list.
//   node start-functions.js <build> --check   Exits with 1 if more than 5% of the functions
//                                             that run aren't in it. For CI.
//
// The build needs react-dom/server (SERVER=1). Make the list again after large changes. A
// name that's missing only means that this function is compiled when it's called, and one
// that doesn't exist anymore does nothing. So this isn't worth stopping a build for.
//
// A function that's compiled but never runs costs memory, and time on another thread. So
// this only does what nearly everyone does first: open a page, also one from the server,
// click, and go to another page and back.

const fs = require('fs');
const path = require('path');
const {parse} = require('@babel/parser');
const {
  findBuilds,
  bundleWithBuild,
  launchBrowser,
  resolveInBuild,
} = require('./builds');

const LIST = path.join(__dirname, '../../scripts/rollup/startFunctions.json');
const MAX_MISSING = 0.05;

async function renderRealisticPage(build) {
  const {text} = await bundleWithBuild(build, 'src/realistic-server.js', {
    platform: 'node',
    format: 'cjs',
  });
  const module = {exports: {}};
  // eslint-disable-next-line no-new-func
  new Function('module', 'exports', 'require', text)(
    module,
    module.exports,
    require
  );
  return module.exports.renderPage('tasks');
}

// The names of all functions in the ES modules that start-functions-plugin.js changes. A
// build that already used a list has them in variables.
function getFunctionsOfReact(build) {
  const names = new Set();
  for (const entry of ['react', 'react/jsx-runtime', 'react-dom/client']) {
    const file = resolveInBuild(build, entry, [
      'module',
      'production',
      'default',
    ]);
    const code = fs.readFileSync(file, 'utf8');
    for (const node of parse(code, {sourceType: 'module'}).program.body) {
      if (node.type === 'FunctionDeclaration') {
        names.add(node.id.name);
      } else if (node.type === 'VariableDeclaration') {
        for (const {id, init} of node.declarations) {
          if (/Function/.test(init?.type)) {
            names.add(id.name);
          }
        }
      }
    }
  }
  return names;
}

// Runs the steps in a new page, and adds the names of all functions that ran.
async function addCalledFunctions(called, browser, script, html, steps) {
  const page = await browser.newPage({viewport: {width: 1400, height: 900}});
  await page.setContent(`<body><div id="root">${html}</div></body>`);
  const session = await page.context().newCDPSession(page);
  await session.send('Profiler.enable');
  await session.send('Profiler.startPreciseCoverage', {callCount: true});
  await page.addScriptTag({content: script});
  for (const step of steps) {
    await page.evaluate(name => window.start[name](), step);
  }
  const {result} = await session.send('Profiler.takePreciseCoverage');
  for (const {functions} of result) {
    for (const {functionName, ranges} of functions) {
      if (ranges[0].count > 0) {
        called.add(functionName);
      }
    }
  }
  await page.close();
}

async function main() {
  const isCheck = process.argv.includes('--check');
  const [build] = findBuilds(
    process.argv.slice(2).filter(argument => argument !== '--check')
  );
  if (build === undefined) {
    console.error('Usage: node start-functions.js <build> [--check]');
    process.exit(2);
  }
  const {text} = await bundleWithBuild(build, 'src/start-app.js');
  const html = await renderRealisticPage(build);
  const called = new Set();
  const browser = await launchBrowser();
  try {
    const run = (page, ...steps) =>
      addCalledFunctions(called, browser, text, page, steps);
    await run('', 'openSmall', 'clickSmall');
    await run('', 'open', 'click', 'navigate', 'goBack');
    await run(html, 'hydrate', 'click');
  } finally {
    await browser.close();
  }
  const names = [...getFunctionsOfReact(build)]
    .filter(name => called.has(name))
    .sort();
  const before = require(LIST);
  const missing = names.filter(name => !before.includes(name));
  const unused = before.filter(name => !names.includes(name));
  console.log(
    `${names.length} functions. ` +
      `New: ${missing.join(', ') || 'none'}. ` +
      `Not needed anymore: ${unused.join(', ') || 'none'}.`
  );
  if (!isCheck) {
    fs.writeFileSync(LIST, JSON.stringify(names, null, 2) + '\n');
  } else if (missing.length > names.length * MAX_MISSING) {
    console.error('The list is outdated. Run this without --check.');
    process.exit(1);
  }
}

main();

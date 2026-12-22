'use strict';

// Compares development builds with each other and with production builds, for
// mounting, updating and hydrating an ordinary app.
//
//   node development.js <build> [more builds]
//
//   ROWS=1000    Each row has 5 components and 10 elements.
//   STRICT=0     Without StrictMode.
//   ROUNDS=3     New browsers for each build.
//   DEVTOOLS=1   With a debugger attached, like when DevTools is open.
//   PROFILE=1    Print the slowest functions instead. Also attaches one.

const fs = require('fs');
const path = require('path');
const {
  findBuilds,
  bundleWithBuild,
  withBrowser,
  withNewPage,
  getMedian,
} = require('./builds');
const {runInPlainBrowser} = require('./src/plain-browser');

const ROWS = Number(process.env.ROWS || 1000);
const ROUNDS = Number(process.env.ROUNDS || 3);
const RUNS = Number(process.env.RUNS || 5);
const IS_STRICT = process.env.STRICT !== '0';

function isDevelopmentBuild(build) {
  const folder = path.join(build.root, 'react-dom/cjs');
  return fs.readdirSync(folder).some(name => /client\.development/.test(name));
}

// Playwright attaches a debugger, so this doesn't use it.
function measureWithoutDebugger(script) {
  return runInPlainBrowser({
    '/': '<!doctype html><body><script src="/script.js"></script></body>',
    '/script.js': `${script}
      let result;
      try {
        result = window.measure(${ROWS}, ${IS_STRICT}, ${RUNS});
      } catch (error) {
        result = {error: String(error && error.stack)};
      }
      fetch('/', {method: 'POST', body: JSON.stringify(result)});`,
  });
}

function measureWithDebugger(script) {
  return withNewPage(script, page =>
    page.evaluate(args => window.measure(...args), [ROWS, IS_STRICT, RUNS])
  );
}

async function measure(script) {
  const {results, errors, output} = await (process.env.DEVTOOLS === '1'
    ? measureWithDebugger(script)
    : measureWithoutDebugger(script));
  if (errors.length > 0) {
    throw new Error(errors.join('\n'));
  }
  return {results, output};
}

async function profile(build, script) {
  const result = await withNewPage(script, async page => {
    const session = await page.context().newCDPSession(page);
    await session.send('Profiler.enable');
    await session.send('Profiler.setSamplingInterval', {interval: 200});
    await session.send('Profiler.start');
    await page.evaluate(
      args => window.measure(...args),
      [ROWS, IS_STRICT, RUNS]
    );
    return (await session.send('Profiler.stop')).profile;
  });
  const names = new Map(
    result.nodes.map(node => [
      node.id,
      `${node.callFrame.functionName || '(anonymous)'}:${node.callFrame.lineNumber}`,
    ])
  );
  const times = new Map();
  let total = 0;
  result.samples.forEach((id, i) => {
    const name = names.get(id);
    if (!/^\((idle|program|root)\)/.test(name)) {
      times.set(name, (times.get(name) || 0) + result.timeDeltas[i]);
      total += result.timeDeltas[i];
    }
  });
  console.log(`${build.name}: ${(total / 1000).toFixed(0)} ms`);
  for (const [name, us] of [...times]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 45)) {
    console.log(
      `  ${(us / 1000).toFixed(1).padStart(7)} ms ${((us / total) * 100)
        .toFixed(1)
        .padStart(5)}%  ${name}`
    );
  }
  const folder = path.join(__dirname, 'profiles');
  fs.mkdirSync(folder, {recursive: true});
  fs.writeFileSync(
    path.join(folder, `development-${build.name}.cpuprofile`),
    JSON.stringify(result)
  );
}

async function main() {
  const builds = findBuilds(process.argv.slice(2));
  const scripts = [];
  for (const build of builds) {
    const mode = isDevelopmentBuild(build) ? 'development' : 'production';
    const {text} = await bundleWithBuild(build, 'src/development-app.js', {
      define: {'process.env.NODE_ENV': `"${mode}"`},
      jsxDev: mode === 'development',
    });
    scripts.push(text);
  }
  if (process.env.PROFILE === '1') {
    for (let i = 0; i < builds.length; i++) {
      await profile(builds[i], scripts[i]);
    }
    return;
  }
  const all = builds.map(() => ({}));
  const outputs = new Set();
  for (let round = 0; round < ROUNDS; round++) {
    const order = builds.map((_, i) => i);
    if (round % 2 === 1) {
      order.reverse();
    }
    for (const i of order) {
      const {results, output} = await measure(scripts[i]);
      outputs.add(output);
      for (const name in results) {
        // The first run in a page is still being compiled.
        (all[i][name] ||= []).push(...results[name].slice(1));
      }
    }
  }
  console.log(
    `ms, ${ROWS} rows, StrictMode ${IS_STRICT ? 'on' : 'off'}`.padEnd(32) +
      builds.map(build => build.name.padStart(14)).join('')
  );
  for (const name in all[0]) {
    console.log(
      name.padEnd(32) +
        all
          .map(results => getMedian(results[name]).toFixed(2).padStart(14))
          .join('')
    );
  }
  if (outputs.size !== 1) {
    console.log('The output was different.');
    process.exitCode = 1;
  }
}

withBrowser(main);

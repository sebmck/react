'use strict';

// Measures what people do in an app, and how long they wait for it. All of it happens
// in the realistic app of src/realistic-app.js.
//
//   node scenarios.js <build> [more builds] [--only open dialog]
//
//   CPU=6        Make the processor that many times slower, like a slow phone's.
//   BUNDLER=webpack  Or esbuild. It's rolldown otherwise, like in a new app with Vite.
//   SPLIT_DOM_CLIENT=1  Bundle the renderer separately and preload its modules.
//   INLINE=1     Put the script into the page as text. Then the browser compiles all of
//                it while the page waits. With a URL it does most of that on another thread.
//   ROUNDS=9     How often to run each scenario with each build. Always in a new
//                browser.
//   JSON=<file>  Also write down every run, and the version of the browser.
//   BROWSER=chrome CHROME=<file>   Use Google's chrome-headless-shell, not Chromium.
//   BROWSER=firefox  Or webkit. Their garbage collector can run at any time, and WebKit's
//                    clock only has whole milliseconds.
//
// Each scenario has two times. `done` is when the change is in the document, which is
// React and the app. `painted` is when the browser has also done its part of it: the
// styles, the layout and what to paint. The browser has no frame rate limit here. With
// a screen, it takes up to another 16.7 ms until someone sees it.
//
// Development builds have their own scenarios, and builds with SERVER=1 also those of a
// server. Opening a page from the server needs the first build to have SERVER=1.

const {execFileSync} = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const {findBuilds, bundleWithBuild, getMedian, saveRuns} = require('./builds');
const {bundleApp} = require('./bundle-app');
const {runInPlainBrowser} = require('./src/plain-browser');

const CPU = Number(process.env.CPU || 1);
const IS_INLINE = process.env.INLINE === '1';
const ROUNDS = Number(process.env.ROUNDS || 7);

const PAGE_SCENARIOS = [
  'load',
  'open',
  'hydrate',
  'first-click',
  'early-click',
  'form',
  'filter',
  'dialog',
  'checkbox',
  'sort',
  'theme',
  'store',
  'navigate',
  'navigate-transition',
  'type-while-opening',
  'data',
  'feed',
  'live',
  'drag',
];
const DEVELOPMENT_SCENARIOS = [
  'development-open',
  'development-update',
  'development-refresh',
];
const NEEDS_HTML = ['hydrate', 'first-click', 'early-click'];

const BROWSER_FLAGS = [
  '--disable-frame-rate-limit',
  '--disable-gpu-vsync',
  '--js-flags=--expose-gc',
];

const STYLES = `
  body { font: 14px/1.4 sans-serif; margin: 0 }
  .layout { display: flex }
  aside { width: 180px }
  main { flex: 1; min-width: 0 }
  header, .actions, .meta, .labels { display: flex; gap: 8px }
  .cards, .board, .widgets { display: grid; grid-template-columns: 1fr 1fr 1fr }
  .card, .draggable, .post { border: 1px solid #ccc; padding: 12px }
  .dark { background: #222; color: #eee }
  .dialog-background { position: fixed; inset: 0; background: #0008 }
  [role=menu] { position: absolute; top: 40px; right: 0 }
  td { padding: 4px 8px; border-bottom: 1px solid #ccc }
`;

// Runs in the page. The script of the app is there, but the browser hasn't seen it
// yet, like for someone who opens the app for the first time.
async function runInPage(name, isInline, isModule, chunks) {
  try {
    const code = await (await fetch('/app.js')).text();
    // As for the entry, warm only the HTTP cache before the clock starts.
    // Module preloads can start compilation, so attach them inside the timer.
    const links = [];
    if (chunks.length > 0) {
      await Promise.all(
        chunks.map(async url => (await fetch(url)).arrayBuffer())
      );
      chunks.forEach(url => {
        const link = document.createElement('link');
        link.rel = 'modulepreload';
        link.href = url;
        links.push(link);
      });
    }
    await new Promise(resolve => setTimeout(resolve, 200));
    window.gc?.({type: 'minor', execution: 'sync'});
    const script = document.createElement('script');
    if (isModule) {
      script.type = 'module';
    }
    // There's no event for the end of a script that isn't from a URL, and a module
    // doesn't run right away.
    const hasLoaded = new Promise((resolve, reject) => {
      window.finishScript = resolve;
      script.onload = resolve;
      script.onerror = () => reject(new Error("The script didn't load."));
    });
    if (isInline) {
      script.textContent = `${code}\n;window.finishScript();`;
    } else {
      // The browser has it already, so this doesn't wait for the network.
      script.src = '/app.js';
    }
    if (name === 'early-click') {
      // React only handles clicks once it's there, so the first ones are lost.
      const button = document.querySelector('.card footer [aria-expanded]');
      const click = () => {
        if (button.getAttribute('aria-expanded') === 'false') {
          button.click();
        }
      };
      click();
      setInterval(click, 10);
    }
    const start = performance.now();
    document.head.append(...links, script);
    await hasLoaded;
    const loaded = performance.now() - start;
    let result;
    if (name === 'load') {
      if (typeof window.createRoot !== 'function') {
        throw new Error("React didn't load.");
      }
      const time = {done: loaded, painted: null};
      result = {results: {'Load React': time}, html: '', renders: {}};
    } else {
      result = await window.runScenario(name, start);
    }
    // Shows whether the processor was as slow as it should be, and as busy each time.
    const loopStart = performance.now();
    let sum = 0;
    for (let i = 0; i < 1e7; i++) {
      sum += i % 7;
    }
    result.loop = sum && performance.now() - loopStart;
    await fetch('/', {method: 'POST', body: JSON.stringify(result)});
  } catch (error) {
    const body = JSON.stringify({error: `${name}: ${error && error.stack}`});
    await fetch('/', {method: 'POST', body});
  }
}

async function runPageScenario(name, scripts, serverHTML) {
  const content = NEEDS_HTML.includes(name) ? serverHTML : '';
  const script = name === 'load' ? scripts.react : scripts.app;
  const chunks = script.chunks ?? {};
  // Give the largest dependency a head start.
  const paths = Object.keys(chunks).sort(
    (a, b) => chunks[b].length - chunks[a].length
  );
  return runInPlainBrowser(
    {
      '/': `<!doctype html><html><head><style>${STYLES}</style></head><body>
        <div id="root">${content}</div>
        <script>(${runInPage})(${JSON.stringify(name)}, ${IS_INLINE}, ${script.isModule}, ${JSON.stringify(paths)})</script></body></html>`,
      ...chunks,
      '/app.js': script.text,
    },
    {slowdown: CPU, flags: BROWSER_FLAGS}
  );
}

function runOnServer(file) {
  const env = {...process.env, NODE_ENV: 'production'};
  const {results, html} = JSON.parse(
    execFileSync(process.execPath, [file], {env, encoding: 'utf8'})
  );
  const times = Object.entries(results).map(([name, ms]) => [
    name,
    {done: ms, painted: null},
  ]);
  return {results: Object.fromEntries(times), html, renders: {}};
}

function hasFile(build, pattern) {
  const folder = path.join(build.root, 'react-dom/cjs');
  // What's written by hand doesn't have it.
  return (
    fs.existsSync(folder) &&
    fs.readdirSync(folder).some(name => pattern.test(name))
  );
}

async function bundleScripts(build, isDevelopment) {
  if (isDevelopment) {
    const {text} = await bundleWithBuild(
      build,
      'src/scenarios-development-app.js',
      {define: {'process.env.NODE_ENV': '"development"'}, jsxDev: true}
    );
    return {app: {text, isModule: false}};
  }
  const splitDOMClient = process.env.SPLIT_DOM_CLIENT === '1';
  if (splitDOMClient && IS_INLINE) {
    throw new Error('SPLIT_DOM_CLIENT requires external scripts.');
  }
  return {
    app: await bundleApp(build, 'src/scenarios-app.js', {splitDOMClient}),
    // What an app gets that only uses createRoot, like in size.js.
    react: await bundleApp(build, 'src/size-app.js', {splitDOMClient}),
  };
}

// Some steps happen many times in one run. Their median is the result of the run.
function getTimes(result) {
  const steps = [result].flat();
  return {
    done: getMedian(steps.map(step => step.done)),
    painted:
      steps[0].painted === null
        ? null
        : getMedian(steps.map(step => step.painted)),
  };
}

function formatTime(runs) {
  const digits = getMedian(runs) < 10 ? 2 : 1;
  const [median, min, max] = [
    getMedian(runs),
    Math.min(...runs),
    Math.max(...runs),
  ].map(ms => ms.toFixed(digits));
  return `${median} (${min} to ${max})`.padStart(26);
}

function printTimes(name, times) {
  console.log(name.padEnd(68) + times.map(formatTime).join(''));
}

function printResults(builds, runs) {
  for (const label of Object.keys(runs[0][0].results)) {
    for (const kind of ['done', 'painted']) {
      const times = runs.map(ofBuild =>
        ofBuild.map(({results}) => getTimes(results[label])[kind])
      );
      if (times[0][0] === null) {
        continue;
      }
      const name =
        `${label}, ${kind}` + (CPU === 1 ? '' : `, CPU ${CPU}x slower`);
      saveRuns(name, builds, times);
      printTimes(name, times);
    }
  }
}

// Without the scripts of a server, which can be another version. And without what useId
// returns, because that depends on how often a render started over.
function getContent(html) {
  return html
    .replace(/<script>.*?<\/script>/gs, '')
    .replace(/_r_[0-9a-z]+_/g, '');
}

// Every build has to show the same in the end. How often components render is allowed
// to be different, but it explains a lot.
function compareRuns(name, builds, runs) {
  if (new Set(runs.flat().map(({html}) => getContent(html))).size !== 1) {
    console.log(`  ${name}: the pages were different.`);
    process.exitCode = 1;
  }
  const renders = runs.map(ofBuild =>
    getMedian(
      ofBuild.map(run =>
        Object.values(run.renders).reduce((sum, count) => sum + count, 0)
      )
    )
  );
  if (new Set(renders).size !== 1) {
    console.log(
      `  ${name}: components rendered ` +
        builds.map((build, i) => `${renders[i]} (${build.name})`).join(', ')
    );
  }
}

async function main() {
  const args = process.argv.slice(2);
  const separator = args.indexOf('--only');
  const folders = separator === -1 ? args : args.slice(0, separator);
  const only = separator === -1 ? null : args.slice(separator + 1);
  const builds = findBuilds(folders);
  if (builds.length === 0) {
    console.error(
      'Usage: yarn scenarios <build> [more builds] [--only <names>]'
    );
    process.exit(2);
  }
  const isDevelopment = !hasFile(builds[0], /client\.production/);
  const [hasHTML, ...others] = builds.map(build =>
    hasFile(build, /server\.node\.production/)
  );
  const canRenderOnServer = hasHTML && others.every(Boolean);
  const names = [
    ...(isDevelopment ? DEVELOPMENT_SCENARIOS : PAGE_SCENARIOS),
    ...(canRenderOnServer && CPU === 1 ? ['server'] : []),
  ].filter(name =>
    only === null ? hasHTML || !NEEDS_HTML.includes(name) : only.includes(name)
  );

  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'react-scenarios-'));
  try {
    const scripts = [];
    for (const [i, build] of builds.entries()) {
      scripts.push(await bundleScripts(build, isDevelopment));
      if (canRenderOnServer) {
        const {text} = await bundleWithBuild(build, 'src/scenarios-server.js', {
          platform: 'node',
          format: 'cjs',
        });
        scripts[i].server = path.join(folder, `${i}.js`);
        fs.writeFileSync(scripts[i].server, text);
      }
    }
    const serverHTML = names.some(name => NEEDS_HTML.includes(name))
      ? await renderPage(builds[0], folder)
      : '';

    console.log(
      `ms, median and range of ${ROUNDS} runs`.padEnd(68) +
        builds.map(({name}) => name.padStart(26)).join('')
    );
    const loops = builds.map(() => []);
    for (const name of names) {
      const runs = builds.map(() => []);
      for (let round = 0; round < ROUNDS; round++) {
        for (let turn = 0; turn < builds.length; turn++) {
          // A different build goes first in each round.
          const i = (turn + round) % builds.length;
          runs[i].push(
            name === 'server'
              ? runOnServer(scripts[i].server)
              : await runPageScenario(name, scripts[i], serverHTML)
          );
        }
      }
      printResults(builds, runs);
      compareRuns(name, builds, runs);
      const {browser} = runs[0][0];
      if (browser !== undefined) {
        saveRuns('browser', builds, Array(builds.length).fill([browser]));
      }
      runs.forEach((ofBuild, i) =>
        loops[i].push(...ofBuild.map(({loop}) => loop).filter(Boolean))
      );
    }
    if (loops[0].length > 0) {
      printTimes('The same loop in every run, without React', loops);
    }
  } finally {
    fs.rmSync(folder, {recursive: true, force: true});
  }
}

// All builds hydrate the same HTML.
async function renderPage(build, folder) {
  const {text} = await bundleWithBuild(build, 'src/realistic-server.js', {
    platform: 'node',
    format: 'cjs',
  });
  const file = path.join(folder, 'page.js');
  fs.writeFileSync(file, text);
  return require(file).renderPage('tasks');
}

main();

'use strict';

/**
 * Runs the random apps of searches/older-apps.js in real browsers, with elements that lose
 * something if they're moved or created again: scrolled ones, frames, sounds, animations,
 * dialogs, popovers, custom elements, fields that someone types in, and what's dragged, with
 * a real mouse and keyboard. After each step, it compares that, the focus and the selection,
 * and which elements were added and removed.
 *
 *   node compare-older-apps-in-browser.js <build a> <build b>
 *   node compare-older-apps-in-browser.js --mistakes
 *
 *   BROWSERS=chromium,firefox,webkit   Which browsers. The default is all of them.
 *   SEED=812, COUNT=500                The first app, and how many. The default is 200.
 *   DEV=1                              Development builds.
 *   SHOW=10                            Print the first 10 differences, instead of 2.
 *   CORES=8                            How many apps run at the same time.
 *
 * Browsers do some things later. So at the end, it runs each app that was different again, with
 * nothing next to it. If it's the same then, or different although build a never differs from
 * itself, it reports it, and otherwise it lists it as not the same twice. It also runs an app
 * again that took too long or whose page crashed, and if that happens again, it isn't compared.
 *
 * It doesn't notice another order of what browsers do later, like loading a frame. The page
 * never pauses a render, because `yarn search older-apps` does that. What the widgets don't
 * have: an open <select>, text from an input method, scrolling the page itself, pointer
 * capture, shadow roots and fullscreen.
 *
 * About 1 of 50 apps differs from React today for a known reason, the order of two roots. The top
 * of searches/older-apps.js has it.
 *
 * `--mistakes` checks that each browser still notices a build that moves nodes that could stay,
 * and one that creates nodes again that moved.
 */

const {execFileSync} = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const esbuild = require('esbuild');
const {checkChannels, findBuilds, launchBrowser} = require('./builds');
const {
  findDifference,
  loadVersion,
  printDifferences,
} = require('./src/compare-runs');
const {checkLoadedFiles} = require('./src/loaded-files');

const IS_DEVELOPMENT = process.env.DEV === '1';
const MISTAKES = path.join(
  __dirname,
  'searches/mistakes/older-apps-in-browser'
);
// A page that never ends would stop everything.
const MAX_MILLISECONDS = 60000;

async function bundleApps() {
  const result = await esbuild.build({
    entryPoints: [path.join(__dirname, 'src/older-apps-in-browser.js')],
    bundle: true,
    write: false,
    format: 'iife',
    globalName: 'olderApps',
    logLevel: 'error',
    banner: {js: 'window.process = {env: {}, argv: []};'},
    plugins: [
      {
        name: 'browser',
        setup(bundler) {
          bundler.onResolve({filter: /^jsdom$/}, () => ({
            path: path.join(__dirname, 'src/jsdom-in-browser.js'),
          }));
          // Only Node needs these.
          bundler.onResolve(
            {filter: /^(crypto|fs|path|esbuild|jest-diff)$/},
            args => ({
              path: args.path,
              namespace: 'empty',
            })
          );
          bundler.onLoad({filter: /.*/, namespace: 'empty'}, () => ({
            contents: '',
          }));
        },
      },
    ],
  });
  return result.outputFiles[0].text;
}

async function runInPage(browser, script, version, seed) {
  const context = await browser.newContext();
  let timer;
  try {
    const page = await context.newPage();
    // The app asks for these, so that the browser does everything that comes with them.
    await page.exposeFunction('typeText', text => page.keyboard.type(text));
    await page.exposeFunction('useMouse', async (type, x, y, toX, toY) => {
      if (type === 'click') {
        await page.mouse.click(x, y);
        return;
      }
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(toX, toY, {steps: 3});
      await page.mouse.up();
    });
    await page.setContent('<!doctype html><body></body>');
    await page.addScriptTag({content: script});
    return await Promise.race([
      page.evaluate(
        ([code, appSeed, isDevelopment]) =>
          window.olderApps.runInPage(code, appSeed, isDevelopment),
        [version.code, seed, IS_DEVELOPMENT]
      ),
      new Promise((_, reject) => {
        timer = setTimeout(
          () => reject(new Error(`Seed ${seed} never ends in ${version.name}`)),
          MAX_MILLISECONDS
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
    await context.close();
  }
}

async function compareInBrowser(name, script, versions, firstSeed, count) {
  const browser = await launchBrowser(name);
  if (browser === null) {
    throw new Error(`${name} isn't installed`);
  }
  const differences = [];
  const wrong = [];
  const suspects = [];
  const notCompared = [];
  const unstable = [];
  let steps = 0;
  let nextSeed = firstSeed;
  // Returns null if one of them didn't finish.
  const compare = async (seed, builds = versions) => {
    const runs = [];
    for (const version of builds) {
      try {
        runs.push(await runInPage(browser, script, version, seed));
      } catch (error) {
        console.error(
          `  ${name}, seed ${seed}: ${error.message.split('\n')[0]}`
        );
        return null;
      }
    }
    return {runs, difference: findDifference(...runs)};
  };
  // Whether build a is always the same, or null if it didn't finish.
  const isAlwaysSame = async seed => {
    for (let i = 0; i < 3; i++) {
      const result = await compare(seed, [versions[0], versions[0]]);
      if (result === null) {
        return null;
      }
      if (result.difference !== null) {
        return false;
      }
    }
    return true;
  };
  const addRuns = (seed, runs) => {
    steps += runs[0].steps.length;
    runs.forEach((run, i) =>
      run.wrong.forEach(({message}) =>
        wrong.push(`Seed ${seed}, build ${versions[i].name}: ${message}`)
      )
    );
  };
  const runNext = async () => {
    while (nextSeed < firstSeed + count) {
      const seed = nextSeed++;
      const result = await compare(seed);
      if (result === null) {
        suspects.push({seed});
        continue;
      }
      const {runs, difference} = result;
      addRuns(seed, runs);
      if (difference !== null) {
        suspects.push({seed, difference});
      }
    }
  };
  const pages = Number(process.env.CORES || os.availableParallelism());
  await Promise.all(Array.from({length: pages}, runNext));
  suspects.sort((a, b) => a.seed - b.seed);
  for (const suspect of suspects) {
    const {seed} = suspect;
    let first = suspect.difference;
    if (first === undefined) {
      // It took too long next to the others, so this is the first time.
      const result = await compare(seed);
      if (result === null) {
        notCompared.push(seed);
        continue;
      }
      addRuns(seed, result.runs);
      first = result.difference;
      if (first === null) {
        continue;
      }
    }
    const again = await compare(seed);
    let isReal = again === null ? null : again.difference !== null;
    if (isReal && JSON.stringify(again.difference) !== JSON.stringify(first)) {
      // It's another one. If a build differs from itself too, that's only the browser.
      isReal = await isAlwaysSame(seed);
    }
    if (isReal === null) {
      notCompared.push(seed);
    } else if (isReal) {
      differences.push({...first, seed});
    } else {
      unstable.push(seed);
    }
  }
  const version = browser.version();
  await browser.close();
  return {differences, wrong, notCompared, unstable, steps, version};
}

const loadBuild = async (name, folder) => {
  const [{root}] = findBuilds([folder], {allowFastBuilds: true});
  return loadVersion(name, root, IS_DEVELOPMENT);
};
const getBrowsers = () =>
  (process.env.BROWSERS || 'chromium,firefox,webkit').split(',');

async function compareBuilds(folders) {
  checkChannels(folders);
  const versions = [
    await loadBuild('a', folders[0]),
    await loadBuild('b', folders[1]),
  ];
  checkLoadedFiles(versions);
  const script = await bundleApps();
  const shown = Number(process.env.SHOW || 2);
  const firstSeed = Number(process.env.SEED || 1);
  const count = Number(process.env.COUNT || (process.env.SEED ? 1 : 200));
  for (const name of getBrowsers()) {
    const {differences, wrong, notCompared, unstable, steps, version} =
      await compareInBrowser(name, script, versions, firstSeed, count);
    console.log(
      `${name} ${version}: ${count} apps with ${steps} steps, ` +
        `${differences.length} different, ${wrong.length} wrong, ` +
        `${unstable.length} not the same twice, ${notCompared.length} not compared`
    );
    if (unstable.length > 0) {
      console.log(`  Not the same twice: ${unstable.join(', ')}`);
    }
    if (notCompared.length > 0) {
      process.exitCode = 1;
      console.log(`  Not compared: ${notCompared.join(', ')}`);
    }
    if (differences.length > 0 || wrong.length > 0) {
      process.exitCode = 1;
      console.log(`  Seeds: ${differences.map(({seed}) => seed).join(', ')}`);
    }
    printDifferences(differences, shown);
    wrong.slice(0, shown).forEach(message => console.log(`  ${message}`));
  }
}

async function checkMistakes() {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'mistakes-'));
  const build = (name, patch) => {
    execFileSync(
      process.execPath,
      [path.join(__dirname, 'build.js'), path.join(folder, name), 'HEAD'],
      {
        stdio: ['ignore', 'ignore', 'inherit'],
        env: {...process.env, FAST: '1', PATCHES: patch},
      }
    );
    return loadBuild(name, path.join(folder, name));
  };
  try {
    const script = await bundleApps();
    const right = await build('right', '');
    for (const file of fs.readdirSync(MISTAKES)) {
      const mistake = path.basename(file, '.patch');
      const wrong = await build(mistake, path.join(MISTAKES, file));
      for (const name of getBrowsers()) {
        const count = 60;
        const {differences, notCompared} = await compareInBrowser(
          name,
          script,
          [right, wrong],
          1,
          count
        );
        const found = differences.length;
        process.exitCode ||= found === 0 ? 1 : 0;
        console.log(
          `${name} ${found === 0 ? "didn't find" : 'found'} ${mistake} ` +
            `(${found} of ${count - notCompared.length} apps)`
        );
      }
    }
  } finally {
    fs.rmSync(folder, {recursive: true, force: true});
  }
}

const args = process.argv.slice(2);
if (args[0] === '--mistakes') {
  checkMistakes();
} else if (args.length === 2) {
  compareBuilds(args);
} else {
  console.error(
    'Usage: node compare-older-apps-in-browser.js <build a> <build b>'
  );
  process.exit(2);
}

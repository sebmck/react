'use strict';

/**
 * Runs the random apps of compare-apps.js in a real browser instead of jsdom.
 *
 *   BROWSER=firefox node compare-apps-in-browser.js <build a> <build b> \
 *     [first seed] [last seed] [features]
 *
 *   BROWSER=chromium|firefox|webkit  Which browser. The default is Chromium.
 *   PAGES=4                          How many apps run at the same time.
 *   SHOW=10, INTERRUPT_TWICE=1       See compare-apps.js, like the features.
 *
 * Each app has its own page. A difference that's there with compare-apps.js too has
 * nothing to do with the browser, so run a seed with both.
 */

const path = require('path');
const esbuild = require('esbuild');
const {
  findDifference,
  loadVersion,
  parseFeatures,
  printDifference,
} = require('./compare-apps');
const {findBuilds, launchBrowser} = require('./builds');
const {checkLoadedFiles} = require('./src/loaded-files');

const PAGES = Number(process.env.PAGES || 4);

// What only Node needs. The page gets the builds as text.
const NOT_IN_BROWSER =
  /^(fs|path|esbuild|jest-diff|\.\/builds|\.\/src\/devtools-backend|\.\/(src\/)?loaded-files)$/;

async function bundleApps() {
  const result = await esbuild.build({
    entryPoints: [path.join(__dirname, 'compare-apps.js')],
    bundle: true,
    write: false,
    format: 'iife',
    globalName: 'compareApps',
    logLevel: 'error',
    banner: {js: 'window.process = {env: {}, argv: []};'},
    plugins: [
      {
        name: 'browser',
        setup(bundler) {
          bundler.onResolve({filter: /^jsdom$/}, () => ({
            path: path.join(__dirname, 'src/jsdom-in-browser.js'),
          }));
          bundler.onResolve({filter: NOT_IN_BROWSER}, args => ({
            path: args.path,
            namespace: 'empty',
          }));
          bundler.onLoad({filter: /.*/, namespace: 'empty'}, () => ({
            contents: '',
          }));
        },
      },
    ],
  });
  return result.outputFiles[0].text;
}

async function runAppInPage(browser, script, version, seed, options) {
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    await page.addScriptTag({content: script});
    return await page.evaluate(
      ([code, appSeed, appOptions]) =>
        window.compareApps.runApp(
          {createReact: new Function(code)},
          appSeed,
          appOptions
        ),
      [version.code, seed, options]
    );
  } finally {
    await context.close();
  }
}

async function main() {
  const [folderA, folderB, first = '1', last = '70', features = 'none'] =
    process.argv.slice(2);
  if (folderB === undefined) {
    console.error(
      'Usage: node compare-apps-in-browser.js <build a> <build b> ' +
        '[first seed] [last seed] [features]'
    );
    process.exit(2);
  }
  const versions = [];
  for (const {root} of findBuilds([folderA, folderB], {
    allowFastBuilds: true,
  })) {
    versions.push(await loadVersion('ab'[versions.length], root));
  }
  checkLoadedFiles(versions);
  const options = {
    features: parseFeatures(features),
    interruptTwice: process.env.INTERRUPT_TWICE === '1',
  };
  const script = await bundleApps();
  const browser = await launchBrowser();
  if (browser === null) {
    console.error(`${process.env.BROWSER} isn't installed.`);
    process.exit(2);
  }

  const differences = [];
  let steps = 0;
  let count = 0;
  let nextSeed = Number(first);
  const runNext = async () => {
    while (nextSeed <= Number(last)) {
      const seed = nextSeed++;
      const [runA, runB] = [
        await runAppInPage(browser, script, versions[0], seed, options),
        await runAppInPage(browser, script, versions[1], seed, options),
      ];
      steps += runA.steps.length;
      count++;
      const difference = findDifference(runA, runB);
      if (difference !== null) {
        differences.push({seed, ...difference});
      }
    }
  };
  await Promise.all(Array.from({length: PAGES}, runNext));
  await browser.close();

  differences.sort((a, b) => a.seed - b.seed);
  console.log(
    `${browser.browserType().name()} ${browser.version()}: ` +
      `${count} apps with ${steps} steps, ` +
      `${differences.length} different`
  );
  if (differences.length > 0) {
    console.log(`seeds: ${differences.map(({seed}) => seed).join(', ')}`);
    process.exitCode = 1;
  }
  differences.slice(0, Number(process.env.SHOW || 3)).forEach(printDifference);
}

main();

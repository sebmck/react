'use strict';

/**
 * Checks that old states don't stay in memory while an app is used.
 *
 *   node check-old-states.js <build of React today> <build>
 *
 *   MODES=development,production      Both are the default, so the builds need the files for
 *                                     both. Make them with COMPLETE=1.
 *   BROWSER=chromium,firefox,webkit   Which browsers to use. The default is Chromium only.
 *
 * It updates a list many times, and counts how many of the states are still in memory: after
 * the updates, after two other ones, and after the list is gone. It exits with 1 if the build
 * keeps more of them than React today, or if a case doesn't work. React today keeps 2. If it
 * keeps many, the browser didn't collect them, and nobody can tell anything.
 *
 * What it can't see: states that are kept until something else happens than these updates, and
 * how much each of them weighs. src/old-states-app.js says what one case leaves out.
 */

const {findBuilds, bundleWithBuild, launchBrowser} = require('./builds');

const UPDATES = [50, 200];
// A few more can be in use for a moment.
const ALLOWED = 5;

// Browsers don't always free everything the first time.
async function countStates(page) {
  let count = Infinity;
  for (let i = 0; i < 6; i++) {
    await page.waitForTimeout(30);
    await page.requestGC();
    count = Math.min(count, await page.evaluate(() => window.countStates()));
  }
  return count;
}

async function runCase(browser, script, name, updates) {
  const page = await browser.newPage();
  try {
    const errors = [];
    page.on('pageerror', error => errors.push(error));
    await page.setContent('<body><div id="root"></div></body>');
    await page.addScriptTag({content: script});
    await page.evaluate(it => window.start(it), name);
    await page.evaluate(it => window.addRows(it), updates);
    const rows = await page.evaluate(
      () => document.querySelectorAll('p').length
    );
    if (errors.length > 0 || rows !== updates + 1) {
      throw errors[0] ?? new Error(`${name} has ${rows} rows.`);
    }
    const counts = [await countStates(page)];
    await page.evaluate(() => window.updateOther());
    counts.push(await countStates(page));
    await page.evaluate(() => window.unmount());
    if (
      (await page.evaluate(() => document.querySelector('#root *'))) !== null
    ) {
      throw new Error(`${name} is still there after unmounting it.`);
    }
    counts.push(await countStates(page));
    return counts;
  } finally {
    await page.close();
  }
}

async function main() {
  const builds = findBuilds(process.argv.slice(2), {allowFastBuilds: true});
  if (builds.length !== 2) {
    console.error('Usage: node check-old-states.js <React today> <build>');
    process.exit(2);
  }
  let hasFailed = false;
  for (const browserName of (process.env.BROWSER || 'chromium').split(',')) {
    const browser = await launchBrowser(browserName);
    if (browser === null) {
      console.error(`${browserName} isn't installed.`);
      process.exit(2);
    }
    for (const mode of (process.env.MODES || 'development,production').split(
      ','
    )) {
      const scripts = [];
      for (const build of builds) {
        const {text} = await bundleWithBuild(build, 'src/old-states-app.js', {
          define: {'process.env.NODE_ENV': JSON.stringify(mode)},
          jsxDev: mode === 'development',
        });
        scripts.push(text);
      }
      console.log(
        `\n${browserName} ${browser.version()}, ${mode}. States that are still there after ` +
          'the updates, after two others, and once the list is gone:'
      );
      const page = await browser.newPage();
      await page.addScriptTag({content: scripts[0]});
      const names = await page.evaluate(() => window.caseNames);
      await page.close();
      for (const name of names) {
        for (const updates of UPDATES) {
          let today;
          let ours;
          try {
            today = await runCase(browser, scripts[0], name, updates);
            ours = await runCase(browser, scripts[1], name, updates);
          } catch (error) {
            // The others can still say something.
            hasFailed = true;
            const version = today === undefined ? 'React today' : 'The build';
            console.log(
              `FAILED ${name}, ${updates} updates. ${version}: ${error.message}`
            );
            continue;
          }
          const canTell = today.every(count => count <= ALLOWED);
          const isRight =
            canTell && ours.every((count, i) => count <= today[i] + ALLOWED);
          hasFailed ||= !isRight;
          console.log(
            `${canTell ? (isRight ? 'right' : 'WRONG') : "can't tell"}  ${`${name}, ${updates} updates `.padEnd(56)}` +
              `React today: ${today.join(', ').padEnd(16)}build: ${ours.join(', ')}`
          );
        }
      }
    }
    await browser.close();
  }
  process.exit(hasFailed ? 1 : 0);
}

main();

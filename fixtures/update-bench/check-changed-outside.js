'use strict';

/**
 * Checks in real browsers that React keeps working if something else changed the page,
 * like a translator or an extension.
 *
 *   node check-changed-outside.js <build> [more builds]
 *
 *   BROWSER=chromium,firefox,webkit  Which browsers to use. All of them by default.
 *   SEEDS=500                        How many random apps to run.
 *
 * The browsers' own translators can't run here. The changes are the ones that they make,
 * see packages/react-dom/src/__tests__/utils/ChangedOutside.js. It exits with 1 if the
 * last build fails anything.
 */

const playwright = require('playwright');
const {findBuilds, bundleWithBuild} = require('./builds');

async function checkBuild(browser, script, seeds) {
  const page = await browser.newPage();
  const uncaught = [];
  page.on('pageerror', error => uncaught.push(String(error)));
  await page.setContent('<body></body>');
  await page.addScriptTag({content: script});
  let passed = true;
  const names = await page.evaluate(() => [
    window.caseNames,
    window.translatorNames,
  ]);
  for (const name of names[0]) {
    const results = [];
    for (const translator of names[1]) {
      const result = await page.evaluate(
        ([it, by]) => window.runCase(it, by),
        [name, translator]
      );
      passed = passed && result === 'yes';
      results.push(`${translator}: ${result}`);
    }
    console.log(`    ${name.padEnd(24)}${results.join('   ')}`);
  }
  const translating = await page.evaluate(() =>
    window.runWhileTranslating().catch(error => String(error))
  );
  // It starts with one translation, and then there's one for each update.
  const isTranslated =
    translating.translations === 11 && />\[?10\]?</.test(translating.html);
  console.log(`    translated again        ${isTranslated ? 'yes' : 'no'}`);
  const hydration = await page.evaluate(() => window.runHydration());
  console.log(`    hydrated                ${JSON.stringify(hydration)}`);
  const random = await page.evaluate(
    last => window.runRandomApps(1, last),
    seeds
  );
  console.log(
    `    random apps             ${random.failed} of ${random.count} failed`
  );
  for (const kind in random.failures) {
    const {count, example} = random.failures[kind];
    console.log(`      ${count} ${kind}, ${example.slice(0, 300)}`);
  }
  if (uncaught.length > 0) {
    console.log(`    uncaught                ${uncaught[0]}`);
  }
  await page.close();
  return (
    passed &&
    isTranslated &&
    hydration.kept &&
    hydration.errors === 0 &&
    hydration.text === 'There are 5 big lights' &&
    random.failed === 0 &&
    uncaught.length === 0
  );
}

async function main() {
  const builds = findBuilds(process.argv.slice(2));
  if (builds.length === 0) {
    console.error('Usage: node check-changed-outside.js <build> [more builds]');
    process.exit(2);
  }
  const seeds = Number(process.env.SEEDS || 500);
  let passed = true;
  const names = process.env.BROWSER || 'chromium,firefox,webkit';
  for (const name of names.split(',')) {
    const browser = await playwright[name].launch();
    console.log(`${name} ${browser.version()}`);
    for (const build of builds) {
      const {text} = await bundleWithBuild(build, 'src/changed-outside-app.js');
      console.log(`  ${build.name}`);
      const result = await checkBuild(browser, text, seeds);
      if (build === builds[builds.length - 1]) {
        passed = passed && result;
      }
    }
    await browser.close();
  }
  process.exit(passed ? 0 : 1);
}

main();

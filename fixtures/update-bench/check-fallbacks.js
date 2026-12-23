'use strict';

/**
 * Checks in real browsers that a fallback from the server doesn't start over.
 *
 *   node check-fallbacks.js <build> [more builds]
 *
 *   BROWSER=chromium,firefox,webkit  Which browsers to use. The default is
 *                                    Chromium only.
 *   SERVER=<build>                   A build with react-dom/server. The default is
 *                                    the first one.
 *
 * If the content of a Suspense boundary fails on the server, or waits for a browser
 * on purpose, its fallback is in the HTML. If the content has to wait on the client
 * too, that fallback has to stay: its animation goes on, and its iframe doesn't load
 * again. Its effects and clicks have to work. It exits with 1 if the last build fails.
 */

const vm = require('vm');
const {findBuilds, bundleWithBuild, launchBrowser} = require('./builds');

const KINDS = ['error', 'browser', 'abort'];

const STYLE = `
  @keyframes spin { to { transform: rotate(360deg) } }
  #spinner { width: 40px; height: 40px; background: gray; animation: spin 60s linear infinite }
`;

async function loadServer(build) {
  const file = await bundleWithBuild(build, 'src/fallback-server.js', {
    format: 'cjs',
    platform: 'node',
  });
  const module = {exports: {}};
  vm.runInThisContext(`(function (module, exports, require) {${file.text}\n})`)(
    module,
    module.exports,
    require
  );
  return module.exports.render;
}

// Returns what's wrong.
async function check(page, kind, html, client) {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setContent(
    `<!DOCTYPE html><style>${STYLE}</style><script>window.iframeLoads = 0; window.kind = '${kind}'</script><div id="root">${html}</div>`
  );
  await page.waitForFunction(() => window.iframeLoads === 1);
  await page.addScriptTag({content: client});
  // Long enough to tell if the animation started over.
  await page.waitForTimeout(500);
  const before = await page.evaluate(() => {
    window.spinner = document.getElementById('spinner');
    window.animation = window.spinner.getAnimations()[0];
    const time = window.animation.currentTime;
    window.hydrate();
    return time;
  });
  await page.waitForTimeout(300);
  await page.click('button');
  await page.waitForTimeout(50);
  const after = await page.evaluate(() => {
    const spinners = document.querySelectorAll('#spinner');
    const animation = spinners[0]?.getAnimations()[0];
    return {
      count: spinners.length,
      isSame: spinners[0] === window.spinner && animation === window.animation,
      time: animation?.currentTime ?? 0,
      iframeLoads: window.iframeLoads,
      text: document.querySelector('button')?.textContent,
    };
  });
  await page.evaluate(() => window.showContent());
  await page.waitForTimeout(500);
  const text = await page.evaluate(() => document.body.innerText.trim());

  const problems = [...errors];
  if (after.count !== 1) {
    problems.push(`there were ${after.count} fallbacks`);
  }
  if (!after.isSame) {
    problems.push('the fallback was created again');
  }
  if (after.time < before) {
    problems.push(
      `the animation went from ${Math.round(before)} back to ${Math.round(after.time)} ms`
    );
  }
  if (after.iframeLoads !== 1) {
    problems.push(`the iframe loaded ${after.iframeLoads} times`);
  }
  if (after.text !== '1 clicks, 1 effects') {
    problems.push(`the button had "${after.text}"`);
  }
  if (text.replace(/\s+/g, ' ') !== `${kind} content`) {
    problems.push(`the page had "${text}" at the end`);
  }
  return problems;
}

async function main() {
  const builds = findBuilds(process.argv.slice(2));
  if (builds.length === 0) {
    console.error('Usage: node check-fallbacks.js <build> [more builds]');
    process.exit(2);
  }
  const render = await loadServer(
    process.env.SERVER ? findBuilds([process.env.SERVER])[0] : builds[0]
  );
  let didLastFail = false;
  for (const browserName of (process.env.BROWSER || 'chromium').split(',')) {
    const browser = await launchBrowser(browserName);
    console.log(browserName);
    for (const build of builds) {
      const client = (await bundleWithBuild(build, 'src/fallback-client.js'))
        .text;
      let didFail = false;
      for (const kind of KINDS) {
        const page = await browser.newPage();
        const problems = await check(page, kind, await render(kind), client);
        await page.close();
        console.log(
          `  ${build.name}, ${kind}: ${problems.join(', ') || 'it stays'}`
        );
        didFail ||= problems.length > 0;
      }
      if (build === builds[builds.length - 1]) {
        didLastFail ||= didFail;
      }
    }
    await browser.close();
  }
  process.exit(didLastFail ? 1 : 0);
}

main();

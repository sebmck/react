'use strict';

// Opens React's own fixtures with two builds in a browser, uses them like a
// person would, and compares what's on the page, what was logged and how it
// looks. See the README for how to run it.
//
// Everything is bundled into a temporary folder with esbuild, so it doesn't
// need the bundlers of the fixtures, and doesn't change any file of theirs.

const {fork} = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const esbuild = require('esbuild');
const {chromium} = require('playwright');
const {findBuilds} = require('./builds');
const {
  visitDOMFixture,
  visitOwnerStacks,
  visitServerRendered,
  visitServerRenderedForm,
  visitThrottle,
  visitViewTransitions,
} = require('./src/fixture-visits');

const FIXTURES_FOLDER = path.resolve(__dirname, '..');
const MAX_TRIES = 3;
const MAX_SHOWN_DIFFERENCES = 4;
const MAX_DIFFERENT_COLORS = 20;

// - entry: runs in the browser
// - html: the page, if it isn't rendered on the server
// - server: renders the page, in a fixture with server rendering
// - scriptDelay: how many ms the browser waits for a script, so that the page
//   is there before it's hydrated
// - pages: the paths to open, if it isn't only `/`
const FIXTURES = {
  dom: {
    entry: 'src/index.js',
    html: 'public/index.html',
    pages: () => [
      '/',
      ...fs
        .readdirSync(path.join(FIXTURES_FOLDER, 'dom/src/components/fixtures'))
        // The events on this page overwrite each other, so which of them it shows is
        // random with every build.
        .filter(name => !name.endsWith('.js') && name !== 'media-events')
        .map(name => `/${name}`),
    ],
    visit: visitDOMFixture,
  },
  'owner-stacks': {
    entry: 'src/index.js',
    html: 'public/index.html',
    // This only loads if someone wants to measure the page.
    external: ['web-vitals'],
    visit: visitOwnerStacks,
  },
  throttle: {
    entry: 'src/main.jsx',
    html: 'index.html',
    visit: visitThrottle,
  },
  'view-transition': {
    entry: 'src/index.js',
    server: 'server/render.js',
    // Polyfills for browsers without ScrollTimeline. Chromium has it.
    replaced: /^animation-timelines\//,
    pages: () => ['/?a'],
    visit: visitViewTransitions,
  },
  ssr: {
    entry: 'src/index.js',
    server: 'server/render.js',
    visit: visitServerRenderedForm,
  },
  ssr2: {
    entry: 'src/index.js',
    server: 'server/render.js',
    scriptDelay: 4000,
    visit: visitServerRendered,
  },
  fizz: {
    entry: 'src/index.js',
    server: 'server/render-to-stream.js',
    visit: visitServerRendered,
  },
};

const NEEDS_OWN_BUNDLER =
  'Server Components need the bundler of the fixture. Run it by hand.';
const NOT_COVERED = {
  'dom /media-events': 'It shows something else every time, with any build.',
  flight: NEEDS_OWN_BUNDLER,
  'flight-esm': NEEDS_OWN_BUNDLER,
  'flight-parcel': NEEDS_OWN_BUNDLER,
};

const USAGE = `Usage: yarn check-fixtures <build a> <build b> [names of fixtures]

Fixtures: ${Object.keys(FIXTURES).join(', ')}

view-transition, ssr, ssr2 and fizz also need the server renderer in the builds.
With development builds, the other fixtures also show warnings. For everything,
from the root of the repository:

  yarn build react/index,react/jsx,react-dom/index,react-dom/client,react-dom-server.node,react-dom-server-legacy.node,scheduler \\
    --type=NODE_DEV,NODE_PROD --release-channel=experimental`;

class CannotRunError extends Error {}

function hasFile(build, file) {
  return fs.existsSync(path.join(build.root, file));
}

// The fixtures were made for other bundlers. This changes what esbuild can't do.
function createFixturePlugin(fixture) {
  return {
    name: 'fixture',
    setup(bundler) {
      // The names of the files that create-react-app would have made.
      bundler.onResolve({filter: /\/asset-manifest\.json$/}, () => ({
        path: 'asset-manifest',
        namespace: 'fixture',
      }));
      bundler.onLoad({filter: /^asset-manifest$/, namespace: 'fixture'}, () => {
        const files = {'main.js': '/main.js', 'main.css': '/main.css'};
        return {contents: JSON.stringify({...files, files}), loader: 'json'};
      });
      if (fixture.replaced !== undefined) {
        bundler.onResolve({filter: fixture.replaced}, () => ({
          path: 'replaced',
          namespace: 'fixture',
        }));
        bundler.onLoad({filter: /^replaced$/, namespace: 'fixture'}, () => ({
          contents: 'export default null;',
        }));
      }
      // The DOM fixture imports a folder by its name.
      bundler.onLoad(
        {filter: /dom\/src\/components\/fixtures\/index\.js$/},
        ({path: file}) => {
          const source = fs.readFileSync(file, 'utf8');
          const contents = source.replace(
            'import(`.${fixturePath}`)',
            '(fixturePath === "/home" ? import("./home.js") : ' +
              'import(`./${fixturePath.slice(1)}/index.js`))'
          );
          if (contents === source) {
            throw new Error(
              `The import of a fixture isn't in ${file} anymore.`
            );
          }
          return {contents, loader: 'jsx'};
        }
      );
    },
  };
}

async function bundle(fixture, name, build, mode, options) {
  try {
    await esbuild.build({
      bundle: true,
      jsx: 'automatic',
      loader: {'.js': 'jsx'},
      logLevel: 'silent',
      external: fixture.external,
      nodePaths: process.env.NODE_PATH?.split(path.delimiter),
      alias: {
        react: path.join(build.root, 'react'),
        'react-dom': path.join(build.root, 'react-dom'),
        scheduler: path.join(build.root, 'scheduler'),
      },
      define: {
        'process.env.NODE_ENV': JSON.stringify(mode),
        'process.env.PUBLIC_URL': '""',
        'import.meta.env.PROD': String(mode === 'production'),
      },
      plugins: [createFixturePlugin(fixture)],
      ...options,
    });
    hideVersion(options.outfile);
  } catch (error) {
    const missing = (error.errors || [])
      .map(({text}) => text.match(/^Could not resolve "([^."][^"]*)"/)?.[1])
      .filter(Boolean)
      .map(file => file.match(/^(@[^/]+\/)?[^/]+/)[0]);
    if (missing.length === 0) {
      throw error;
    }
    throw new CannotRunError(
      `${[...new Set(missing)].sort().join(', ')} isn't installed. ` +
        `Run \`yarn install\` in fixtures/${name}.`
    );
  }
}

// Some fixtures show the version of React, which would be a difference.
function hideVersion(file) {
  const source = fs.readFileSync(file, 'utf8');
  fs.writeFileSync(
    file,
    source.replace(/\d+\.\d+\.\d+-experimental-\w*-\w*/g, 'VERSION')
  );
}

// Bundles a fixture with a build, and starts a server for it.
async function startFixture(name, build, mode, folder) {
  const fixture = FIXTURES[name];
  const source = path.join(FIXTURES_FOLDER, name);
  const publicFolder = path.join(folder, 'public');
  fs.mkdirSync(publicFolder, {recursive: true});
  if (fs.existsSync(path.join(source, 'public'))) {
    fs.cpSync(path.join(source, 'public'), publicFolder, {recursive: true});
  }
  await bundle(fixture, name, build, mode, {
    entryPoints: [path.join(source, fixture.entry)],
    outfile: path.join(publicFolder, 'main.js'),
  });

  const options = {folder: publicFolder, scriptDelay: fixture.scriptDelay || 0};
  if (fixture.server !== undefined) {
    options.renderFile = path.join(folder, 'render.js');
    await bundle(fixture, name, build, mode, {
      entryPoints: [path.join(source, fixture.server)],
      outfile: options.renderFile,
      platform: 'node',
    });
  } else {
    const html = fs
      .readFileSync(path.join(source, fixture.html), 'utf8')
      .replaceAll('%PUBLIC_URL%', '')
      .replace(/<script type="module".*?<\/script>/, '')
      .replace('</head>', '<link rel="stylesheet" href="/main.css" /></head>')
      .replace('</body>', '<script src="/main.js"></script></body>');
    fs.writeFileSync(path.join(publicFolder, 'index.html'), html);
  }

  const child = fork(
    path.join(__dirname, 'src/fixture-server.js'),
    [JSON.stringify(options)],
    {
      env: {...process.env, NODE_ENV: mode},
      stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
    }
  );
  const server = {child, log: '', url: ''};
  child.stderr.on('data', data => {
    server.log += data;
  });
  await new Promise((resolve, reject) => {
    child.once('message', ({port}) => {
      server.url = `http://localhost:${port}`;
      resolve();
    });
    child.once('exit', () =>
      reject(new Error(`The server of ${name} stopped:\n${server.log}`))
    );
  });
  return server;
}

// Takes out what's different every time, and the lines of stacks, because the
// functions inside of React don't have to be the same.
function normalize(text) {
  return text
    .replace(/\n +at .*/g, '')
    .replace(/https?:\/\/localhost:\d+/g, 'SERVER')
    .replace(/blob:[^"\s]+/g, 'BLOB')
    .replace(/(A random number: (<!-- -->)?)[\d.]+/g, '$1RANDOM')
    .replace(/\d+(\.\d+)? ?ms\b/g, 'TIME');
}

// This runs in the page before anything else.
function makePagePredictable() {
  let seed = 1;
  Math.random = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  // What uses setInterval only runs when it's told to. Otherwise the page would
  // depend on how fast the machine is.
  const timers = new Map();
  let lastTimer = 0;
  window.setInterval = (callback, ms, ...args) => {
    timers.set(++lastTimer, () => callback(...args));
    return lastTimer;
  };
  window.clearInterval = id => timers.delete(id);
  window.runTimers = () => timers.forEach(callback => callback());
}

function readPage() {
  const body = document.body.cloneNode(true);
  body.querySelectorAll('script').forEach(script => script.remove());
  // These aren't in the HTML.
  const values = [...document.querySelectorAll('input, textarea, select')].map(
    element =>
      element.type === 'checkbox' || element.type === 'radio'
        ? element.checked
        : element.value
  );
  return `${body.innerHTML}\nValues: ${values.join(' | ')}`;
}

async function visitPage(browser, fixture, server, pagePath) {
  const context = await browser.newContext({
    viewport: {width: 1200, height: 900},
    hasTouch: true,
  });
  try {
    const page = await context.newPage();
    const logs = [];
    const snapshots = [];
    const log = text => logs.push(normalize(text));
    const serverLogStart = server.log.length;

    page.on('console', message => {
      const text = message.text();
      const isAboutReact =
        message.type() !== 'timeEnd' &&
        !/React DevTools|Failed to load resource/.test(text);
      if (isAboutReact) {
        log(`${message.type()}: ${text}`);
      }
    });
    page.on('pageerror', error => log(`PAGE ERROR: ${error.message}`));
    page.on('dialog', dialog => dialog.accept());
    // Only what's in the fixture, so that it works the same without a network.
    await page.route('**/*', route =>
      route.request().url().startsWith(server.url)
        ? route.continue()
        : route.abort()
    );
    await page.clock.setFixedTime(new Date('2020-01-02T03:04:05'));
    await page.addInitScript(makePagePredictable);

    async function snapshot(name, {details = '', hasScreenshot = true} = {}) {
      snapshots.push({
        name,
        details: normalize(details),
        html: normalize(await page.evaluate(readPage)),
        screenshot: hasScreenshot
          ? await page.screenshot({animations: 'disabled'})
          : null,
      });
    }

    await page.goto(server.url + pagePath, {waitUntil: 'commit'});
    await fixture.visit({page, log, snapshot});
    const serverLog = server.log.slice(serverLogStart);
    if (serverLog !== '') {
      log(`server: ${serverLog}`);
    }
    return {snapshots, logs};
  } finally {
    await context.close();
  }
}

// Shows the text around the first difference, or everything if DIFF_LINES is there, because the
// scorecard has to know if it's still the same one.
function describeDifference(label, a, b) {
  if (process.env.DIFF_LINES !== undefined) {
    return `${label}:\n      a: ${JSON.stringify(a)}\n      b: ${JSON.stringify(b)}`;
  }
  let start = 0;
  while (start < a.length && a[start] === b[start]) {
    start++;
  }
  const getExcerpt = text =>
    JSON.stringify(text.slice(Math.max(0, start - 60), start + 100));
  return `${label}:\n      a: ${getExcerpt(a)}\n      b: ${getExcerpt(b)}`;
}

// Whether two screenshots are visibly different. The same text can have slightly
// other colors at its edges in another run.
async function isVisiblyDifferent(browser, a, b) {
  if (a.equals(b)) {
    return false;
  }
  const page = await browser.newPage();
  try {
    const count = await page.evaluate(
      async images => {
        const [pixelsA, pixelsB] = await Promise.all(
          images.map(async base64 => {
            const image = new Image();
            image.src = `data:image/png;base64,${base64}`;
            await image.decode();
            const canvas = new OffscreenCanvas(image.width, image.height);
            const context = canvas.getContext('2d');
            context.drawImage(image, 0, 0);
            return context.getImageData(0, 0, image.width, image.height).data;
          })
        );
        // Each is one color of one pixel.
        return pixelsA.filter((value, i) => Math.abs(value - pixelsB[i]) > 64)
          .length;
      },
      [a.toString('base64'), b.toString('base64')]
    );
    return count > MAX_DIFFERENT_COLORS;
  } finally {
    await page.close();
  }
}

async function compareVisits(browser, a, b, saveScreenshots) {
  const differences = [];
  for (let i = 0; i < a.snapshots.length; i++) {
    const snapshotA = a.snapshots[i];
    const snapshotB = b.snapshots[i];
    const {name} = snapshotA;
    if (snapshotA.details !== snapshotB.details) {
      differences.push(
        describeDifference(name, snapshotA.details, snapshotB.details)
      );
    }
    if (snapshotA.html !== snapshotB.html) {
      differences.push(
        describeDifference(`${name}, HTML`, snapshotA.html, snapshotB.html)
      );
    }
    if (
      snapshotA.screenshot !== null &&
      (await isVisiblyDifferent(
        browser,
        snapshotA.screenshot,
        snapshotB.screenshot
      ))
    ) {
      const files = saveScreenshots(name, snapshotA, snapshotB);
      differences.push(`${name}, screenshot:\n      ${files.join('\n      ')}`);
    }
  }
  const logsA = a.logs.join('\n');
  const logsB = b.logs.join('\n');
  if (logsA !== logsB) {
    differences.push(describeDifference('logs', logsA, logsB));
  }
  return differences;
}

async function comparePage(browser, name, servers, pagePath, resultFolder) {
  const label = `${name} ${pagePath}`.replace(/ \/$/, '');
  const saveScreenshots = (snapshotName, ...snapshots) =>
    snapshots.map(({screenshot}, i) => {
      const fileName = `${label} ${snapshotName} ${'ab'[i]}.png`;
      const file = path.join(resultFolder, fileName.replace(/[^\w.]+/g, '-'));
      fs.writeFileSync(file, screenshot);
      return file;
    });

  let visits;
  let differences;
  let previousDifference;
  let tries = 0;
  do {
    tries++;
    previousDifference = differences?.[0];
    visits = await Promise.all(
      servers.map(server =>
        visitPage(browser, FIXTURES[name], server, pagePath)
      )
    );
    differences = await compareVisits(browser, ...visits, saveScreenshots);
    // Some pages have timers, and can be different when the machine is busy.
  } while (differences.length > 0 && tries < MAX_TRIES);

  if (differences.length > 0) {
    console.log(`${label}: different in ${tries} of ${tries} tries`);
    const maxShown =
      process.env.DIFF_LINES === undefined ? MAX_SHOWN_DIFFERENCES : Infinity;
    for (const difference of differences.slice(0, maxShown)) {
      console.log(`    ${difference}`);
    }
    if (differences.length > maxShown) {
      console.log(`    and ${differences.length - maxShown} more`);
    }
    return {isSame: false, tries};
  }
  const count = visits[0].snapshots.length;
  console.log(`${label}: same in ${count} snapshots`);
  if (tries > 1) {
    console.log(`    but only in try ${tries}. Before: ${previousDifference}`);
  }
  // Two builds that fail in the same way are the same, but that doesn't say much.
  const problem = visits[0].logs.find(text =>
    /^(PAGE ERROR|CHECK FAILED|server:)/.test(text)
  );
  if (problem !== undefined) {
    console.log(`    but in both: ${problem.slice(0, 200)}`);
  }
  return {isSame: true, tries};
}

function getMode(fixture, builds) {
  if (fixture.server === undefined) {
    const isDevelopment = builds.every(build =>
      hasFile(build, 'react-dom/cjs/react-dom-client.development.js')
    );
    return isDevelopment ? 'development' : 'production';
  }
  const file = 'react-dom/cjs/react-dom-server.node.production.js';
  for (const build of builds) {
    if (!hasFile(build, file)) {
      throw new CannotRunError(`${build.name} has no ${file}.`);
    }
  }
  return 'production';
}

async function main() {
  const [folderA, folderB, ...onlyNames] = process.argv.slice(2);
  const unknownName = onlyNames.find(name => !(name in FIXTURES));
  if (folderB === undefined || unknownName !== undefined) {
    if (unknownName !== undefined) {
      console.error(`There's no check for the fixture "${unknownName}".\n`);
    }
    console.error(USAGE);
    process.exit(2);
  }

  const builds = findBuilds([folderA, folderB], {allowFastBuilds: true});
  const bundleFolder = fs.mkdtempSync(path.join(os.tmpdir(), 'fixtures-'));
  const resultFolder = fs.mkdtempSync(path.join(os.tmpdir(), 'screenshots-'));
  const browser = await chromium.launch();
  const counts = {same: 0, different: 0, repeated: 0};
  const notRun = onlyNames.length > 0 ? [] : Object.entries(NOT_COVERED);
  try {
    for (const name of onlyNames.length > 0
      ? onlyNames
      : Object.keys(FIXTURES)) {
      const fixture = FIXTURES[name];
      const servers = [];
      try {
        const mode = getMode(fixture, builds);
        for (let i = 0; i < builds.length; i++) {
          const folder = path.join(bundleFolder, `${name}-${i}`);
          servers.push(await startFixture(name, builds[i], mode, folder));
        }
        console.log(`\n${name}, ${mode}`);
        for (const pagePath of fixture.pages?.() || ['/']) {
          const {isSame, tries} = await comparePage(
            browser,
            name,
            servers,
            pagePath,
            resultFolder
          );
          counts[isSame ? 'same' : 'different']++;
          counts.repeated += isSame && tries > 1 ? 1 : 0;
        }
      } catch (error) {
        if (!(error instanceof CannotRunError)) {
          throw error;
        }
        notRun.push([name, error.message]);
      } finally {
        servers.forEach(({child}) => child.kill());
      }
    }
  } finally {
    await browser.close();
    fs.rmSync(bundleFolder, {recursive: true});
    if (fs.readdirSync(resultFolder).length === 0) {
      fs.rmSync(resultFolder, {recursive: true});
    }
  }

  console.log(`\n${counts.same} the same, ${counts.different} different`);
  if (counts.repeated > 0) {
    console.log(`${counts.repeated} needed more than one try`);
  }
  if (notRun.length > 0) {
    console.log("\nCouldn't run:");
    for (const [name, reason] of notRun) {
      console.log(`  ${name}: ${reason}`);
    }
  }
  process.exitCode = counts.different > 0 ? 1 : 0;
}

module.exports = {FIXTURES};

// scorecard-checks.js only wants to know how many there are.
if (require.main === module) {
  main();
}

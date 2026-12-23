'use strict';

// Checks that an app gets one copy of React, no matter how it and its libraries
// import it. With two, hooks and context don't work.
//
//   node check-es-modules.js <build> [folder that has other bundlers in node_modules]
//
// It also builds the app with plugins that give Node's `process` to all files with that
// name in them. Many apps have one for an old library. They shouldn't find it in React.
// The other folder can have `rollup-plugin-polyfill-node` and `vite-plugin-node-polyfills`.
//
// The build needs the development and the production files. Bundlers that aren't
// installed are skipped, and listed at the end. So is Bun, which runs the same files
// as Node.

const fs = require('fs');
const os = require('os');
const path = require('path');
const {execFileSync} = require('child_process');
const {createRequire} = require('module');
const {pathToFileURL} = require('url');
const {chromium} = require('playwright');

const REPOSITORY = path.resolve(__dirname, '../..');
const SOURCE = path.join(__dirname, 'src/es-modules');
const MODES = ['development', 'production'];
const EXPECTED_HTML =
  '<p>app / state context / memo ref</p><b>class context</b>' +
  '<u>lazy state context id</u>';
const EXPECTED_UPDATE = '<p>app / state missing / memo ref</p>';

const [buildFolder, otherFolder] = process.argv.slice(2);

// Returns the folder of a package, or null if it isn't installed.
function findPackage(name) {
  for (const folder of [__dirname, REPOSITORY, otherFolder]) {
    if (folder !== undefined) {
      const location = path.join(folder, 'node_modules', name);
      if (fs.existsSync(path.join(location, 'package.json'))) {
        return fs.realpathSync(location);
      }
    }
  }
  return null;
}

// Loads a package, or returns null if it isn't installed.
async function load(name) {
  const location = findPackage(name);
  if (location === null || name === 'parcel') {
    // Parcel is only used with its command.
    return location;
  }
  const manifest = JSON.parse(
    fs.readFileSync(path.join(location, 'package.json'), 'utf8')
  );
  let file = manifest.exports?.['.'] ?? manifest.main ?? 'index.js';
  while (typeof file === 'object') {
    file = file[0] ?? file.import ?? file.default ?? file.require;
  }
  const loaded = await import(pathToFileURL(path.join(location, file)));
  return loaded.default?.[name] ?? loaded.default ?? loaded;
}

function defineMode(mode) {
  return {'process.env.NODE_ENV': JSON.stringify(mode)};
}

const requireFromRepository = createRequire(path.join(REPOSITORY, '_.js'));

// It only looks at the exports in package.json if an app asks for it. Without that, it gets
// the CommonJS files.
function buildWithParcel(location, folder, file, mode, outFolder) {
  fs.writeFileSync(
    path.join(folder, 'package.json'),
    '{"@parcel/resolver-default": {"packageExports": true}}'
  );
  execFileSync(
    process.execPath,
    [
      path.join(location, 'lib/bin.js'),
      ...['build', path.join(folder, file), '--dist-dir', outFolder],
      ...['--no-cache', '--no-autoinstall'],
    ],
    {cwd: folder, stdio: 'pipe', env: {...process.env, NODE_ENV: mode}}
  );
}

const bundlers = {
  async esbuild(esbuild, folder, mode, outFolder) {
    await esbuild.build({
      entryPoints: [path.join(folder, 'app.jsx')],
      bundle: true,
      splitting: true,
      format: 'esm',
      jsx: 'automatic',
      jsxDev: mode === 'development',
      outdir: outFolder,
      define: defineMode(mode),
      logLevel: 'error',
    });
  },
  async rollup({rollup}, folder, mode, outFolder, plugins = []) {
    const plugin = name => requireFromRepository(`@rollup/plugin-${name}`);
    const bundle = await rollup({
      input: path.join(folder, `app.${mode}.js`),
      onwarn() {},
      plugins: [
        plugin('replace')({preventAssignment: true, ...defineMode(mode)}),
        plugin('node-resolve').default({browser: true}),
        plugin('commonjs')(),
        ...plugins,
      ],
    });
    await bundle.write({dir: outFolder, entryFileNames: 'app.js'});
  },
  // Most apps minify the finished files, and some each module before that.
  async terser({minify}, folder, mode, outFolder) {
    const minifyModule = code => minify(code, {module: true});
    await bundlers.rollup(await load('rollup'), folder, mode, outFolder, [
      {name: 'terser', transform: minifyModule, renderChunk: minifyModule},
    ]);
  },
  async rolldown({rolldown}, folder, mode, outFolder) {
    const bundle = await rolldown({
      input: path.join(folder, `app.${mode}.js`),
      platform: 'browser',
      transform: {define: defineMode(mode)},
      logLevel: 'silent',
    });
    await bundle.write({dir: outFolder, entryFileNames: 'app.js'});
  },
  webpack(webpack, folder, mode, outFolder, plugins = []) {
    return new Promise((resolve, reject) => {
      webpack(
        {
          mode,
          entry: path.join(folder, `app.${mode}.js`),
          output: {path: outFolder, filename: 'app.js', publicPath: '/'},
          devtool: false,
          plugins,
          performance: {hints: false},
        },
        (error, stats) => {
          if (error || stats.hasErrors()) {
            reject(error || stats.toString({all: false, errors: true}));
          } else {
            resolve();
          }
        }
      );
    });
  },
  async vite(vite, folder, mode, outFolder, plugins = []) {
    await vite.build({
      root: folder,
      mode,
      configFile: false,
      logLevel: 'error',
      plugins,
      define: defineMode(mode),
      build: {
        outDir: outFolder,
        rollupOptions: {
          input: path.join(folder, `app.${mode}.js`),
          output: {entryFileNames: 'app.js'},
        },
      },
    });
  },
  parcel(location, folder, mode, outFolder) {
    buildWithParcel(location, folder, `app.${mode}.js`, mode, outFolder);
    fs.renameSync(
      path.join(outFolder, `app.${mode}.js`),
      path.join(outFolder, 'app.js')
    );
  },
};

// These add a polyfill for `process` wherever they find the name. webpack also stops, if
// it finds it in an ES module.
const polyfills = [
  {
    bundler: 'webpack',
    plugin: 'process',
    create: () => ({
      apply(compiler) {
        const {ProvidePlugin} = compiler.webpack;
        new ProvidePlugin({process: 'process/browser'}).apply(compiler);
      },
    }),
  },
  {
    bundler: 'rollup',
    plugin: 'rollup-plugin-polyfill-node',
    // Without this, it only looks at the packages of the current folder.
    create: polyfill => polyfill({include: null}),
  },
  {
    bundler: 'vite',
    plugin: 'rollup-plugin-polyfill-node',
    create: polyfill => ({
      name: 'polyfills',
      config: () => ({
        build: {rollupOptions: {plugins: [polyfill({include: null})]}},
      }),
    }),
  },
  {
    bundler: 'vite',
    plugin: 'vite-plugin-node-polyfills',
    create: ({nodePolyfills}) => nodePolyfills(),
  },
];

function hasPolyfill(outFolder) {
  return fs
    .readdirSync(outFolder, {recursive: true})
    .filter(file => file.endsWith('.js'))
    .some(file =>
      fs.readFileSync(path.join(outFolder, file), 'utf8').includes('nextTick')
    );
}

// Makes a folder with the app, its libraries and a build of React that says which
// of its files run.
async function prepareApp(folder) {
  const modules = path.join(folder, 'node_modules');
  fs.cpSync(path.join(SOURCE, 'libraries'), modules, {recursive: true});
  for (const name of ['react', 'react-dom', 'scheduler']) {
    fs.cpSync(path.join(buildFolder, name), path.join(modules, name), {
      recursive: true,
    });
  }
  fs.cpSync(
    path.dirname(requireFromRepository.resolve('process/package.json')),
    path.join(modules, 'process'),
    {recursive: true}
  );
  for (const name of ['react', 'react-dom']) {
    for (const format of ['cjs', 'esm']) {
      const files = path.join(modules, name, format);
      const names = fs.existsSync(files) ? fs.readdirSync(files) : [];
      for (const file of names) {
        if (
          /^(react|react-dom-client)\.(development|production)\.js$/.test(file)
        ) {
          // An ES module can have its code in another file.
          const code = file.replace('.production.', '.exports.production.');
          fs.appendFileSync(
            path.join(files, names.includes(code) ? code : file),
            `\n(globalThis.loadedReactFiles ||= []).push('${format}/${file}');\n`
          );
        }
      }
    }
  }
  const esbuild = await load('esbuild');
  for (const file of ['app', 'lazy']) {
    const source = fs.readFileSync(path.join(SOURCE, `${file}.jsx`), 'utf8');
    fs.writeFileSync(path.join(folder, `${file}.jsx`), source);
    for (const mode of MODES) {
      const {code} = await esbuild.transform(
        source.replace('./lazy.jsx', `./lazy.${mode}.js`),
        {
          loader: 'jsx',
          jsx: 'automatic',
          jsxDev: mode === 'development',
          define: defineMode(mode),
        }
      );
      fs.writeFileSync(path.join(folder, `${file}.${mode}.js`), code);
    }
  }
}

function getHTML(script) {
  return (
    '<!doctype html><body><div id="root"></div><div id="portal"></div>' +
    `<script type="module" src="${script}"></script>`
  );
}

// Opens the page and returns what's wrong with it.
async function findProblems(browser, url, prepare) {
  const page = await browser.newPage();
  const problems = [];
  page.on('pageerror', error => problems.push(String(error)));
  page.on('console', message => {
    if (message.type() === 'error' && !message.text().includes('404')) {
      problems.push(message.text());
    }
  });
  try {
    await prepare?.(page);
    await page.goto(url);
    await page
      .waitForSelector('#root u', {timeout: 5000})
      .catch(() => problems.push('The page never rendered.'));
    const html = await page.innerHTML('#root');
    const portal = await page.innerHTML('#portal');
    if (html !== EXPECTED_HTML || portal !== '<i>portal</i>') {
      problems.push(`The page is wrong: ${html} ${portal}`);
    }
    const result = await page.evaluate(() => window.getResult?.());
    if (result === undefined) {
      return {problems, loaded: []};
    }
    if (result.updated !== EXPECTED_UPDATE) {
      problems.push(`flushSync didn't work: ${result.updated}`);
    }
    problems.push(...result.problems);
    if (result.loaded.length !== 2) {
      problems.push(
        'It should load one file of react and of react-dom/client.'
      );
    }
    return {problems, loaded: result.loaded};
  } finally {
    await page.close();
  }
}

let failures = 0;
function report(name, {problems, loaded}) {
  const passed = problems.length === 0;
  failures += passed ? 0 : 1;
  console.log(
    `${passed ? 'ok  ' : 'FAIL'} ${name.padEnd(48)}${loaded.join(', ')}`
  );
  for (const problem of new Set(problems)) {
    console.log(`       ${problem.slice(0, 200)}`);
  }
}

function serveFolder(folder) {
  return page =>
    page.route('http://app/**', route => {
      const {pathname} = new URL(route.request().url());
      const file = path.join(folder, pathname);
      if (pathname === '/') {
        route.fulfill({contentType: 'text/html', body: getHTML('/app.js')});
      } else if (fs.existsSync(file)) {
        const body = fs.readFileSync(file);
        route.fulfill({contentType: 'text/javascript', body});
      } else {
        route.fulfill({status: 404, body: ''});
      }
    });
}

// Bun reads the exports in package.json like Node, so it has to get one copy too. Its
// bundler isn't checked here: it makes require('react') read-only, so a library that
// replaces createElement doesn't build, also with React today.
function checkNode(
  folder,
  command = process.execPath,
  version = process.version
) {
  const test =
    'const same = [imported.useState, required.useState, library.React.useState];' +
    'console.log(JSON.stringify({loaded: loadedReactFiles, different: new Set(same).size - 1}));';
  const files = {
    'node-import.mjs':
      "import * as imported from 'react'; import 'react-dom/client';" +
      "import {createRequire} from 'module';" +
      "import * as library from 'es-module-library';" +
      `const required = createRequire(import.meta.url)('react');${test}`,
    // Newer versions of Node can require ES modules.
    'node-require.cjs':
      "const required = require('react'); require('react-dom/client');" +
      "const library = process.features.require_module ? require('es-module-library') : {React: required};" +
      `import('react').then(imported => {${test}});`,
  };
  for (const [file, code] of Object.entries(files)) {
    fs.writeFileSync(path.join(folder, file), code);
    const output = execFileSync(command, ['--no-warnings', file], {
      cwd: folder,
      encoding: 'utf8',
      env: {...process.env, NODE_ENV: 'production'},
    });
    const {loaded, different} = JSON.parse(output);
    report(`${file} ${version}`, {
      loaded,
      problems:
        different > 0 || loaded.length !== 2 ? ['More than one copy.'] : [],
    });
  }
}

// Returns the version of Bun, or null if it isn't installed.
function findBun() {
  try {
    return execFileSync('bun', ['--version'], {encoding: 'utf8'}).trim();
  } catch {
    return null;
  }
}

// It loads some packages with Node, and others with Vite, and those have to get the same
// file. Vitest 3 with Vite 5 asks for ES modules like for a browser.
function checkVitest(folder) {
  const location = findPackage('vitest');
  if (location === null) {
    return false;
  }
  fs.writeFileSync(
    path.join(folder, 'react.test.mjs'),
    "import * as imported from 'react'; import 'react-dom/client';" +
      "import {createRequire} from 'module'; import {writeFileSync} from 'fs';" +
      "const required = createRequire(import.meta.url)('react');" +
      "test('react', () => writeFileSync('vitest.json', JSON.stringify({" +
      'loaded: loadedReactFiles, isSame: imported.useState === required.useState})));'
  );
  for (const mode of MODES) {
    fs.rmSync(path.join(folder, 'vitest.json'), {force: true});
    let result = {loaded: [], isSame: false};
    try {
      execFileSync(
        process.execPath,
        [path.join(location, 'vitest.mjs'), 'run', '--globals', '--root=.'],
        {cwd: folder, stdio: 'pipe', env: {...process.env, NODE_ENV: mode}}
      );
      result = JSON.parse(
        fs.readFileSync(path.join(folder, 'vitest.json'), 'utf8')
      );
    } catch (error) {
      console.log(String(error.stdout ?? error));
    }
    report(`vitest ${mode}`, {
      loaded: result.loaded,
      problems:
        result.isSame && result.loaded.length === 2
          ? []
          : ['More than one copy.'],
    });
  }
  return true;
}

// Parcel can lose a default export that's a module, but only in some apps, so the one above
// isn't enough. In each of these, that happened with a way in which we exported it.
const APPS_FOR_PARCEL = {
  'default import': "import React from 'react'; run(React.useState);",
  'default import of the client':
    "import ReactDOM from 'react-dom/client'; run(ReactDOM.createRoot);",
  'library with both imports':
    "import * as React from 'react'; import {getUseState, All} from 'both-imports';" +
    'run(React.useState && getUseState() && All.useState);',
};

function checkParcel(folder) {
  const location = findPackage('parcel');
  if (location === null) {
    return;
  }
  const library = path.join(folder, 'node_modules/both-imports');
  fs.mkdirSync(library, {recursive: true});
  fs.writeFileSync(path.join(library, 'package.json'), '{"type": "module"}');
  fs.writeFileSync(
    path.join(library, 'index.js'),
    "import * as All from 'react'; import React, {useState} from 'react';" +
      'export {All}; export const getUseState = () => React.useState && useState;'
  );
  for (const [name, code] of Object.entries(APPS_FOR_PARCEL)) {
    const problems = [];
    const outFolder = path.join(folder, 'out/parcel-small');
    fs.writeFileSync(
      path.join(folder, 'small.js'),
      `const run = found => console.log(typeof found);\n${code}`
    );
    try {
      buildWithParcel(location, folder, 'small.js', 'production', outFolder);
      const output = execFileSync(
        process.execPath,
        [path.join(outFolder, 'small.js')],
        {encoding: 'utf8', stdio: 'pipe'}
      );
      if (output.trim() !== 'function') {
        problems.push(`It found ${output.trim()}.`);
      }
    } catch (error) {
      problems.push(/^\w*Error: .*/m.exec(error.stderr)?.[0] ?? String(error));
    }
    report(`parcel, ${name}`, {problems, loaded: []});
  }
}

async function main() {
  if (buildFolder === undefined) {
    console.error('Usage: yarn check-es-modules <build> [other node_modules]');
    process.exit(2);
  }
  const folder = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), 'react-es-modules-'))
  );
  const skipped = [];
  const browser = await chromium.launch();
  try {
    await prepareApp(folder);
    checkNode(folder);
    const bun = findBun();
    if (bun === null) {
      skipped.push('bun');
    } else {
      checkNode(folder, 'bun', `bun ${bun}`);
    }
    if (!checkVitest(folder)) {
      skipped.push('vitest');
    }
    checkParcel(folder);
    for (const [name, bundle] of Object.entries(bundlers)) {
      const bundler = await load(name);
      if (bundler === null) {
        skipped.push(name);
        continue;
      }
      // With the other mode, `parcel build` still takes the files for production.
      for (const mode of name === 'parcel' ? ['production'] : MODES) {
        const outFolder = path.join(folder, 'out', `${name}-${mode}`);
        process.env.NODE_ENV = mode;
        let result;
        try {
          await bundle(bundler, folder, mode, outFolder);
          result = await findProblems(
            browser,
            'http://app/',
            serveFolder(outFolder)
          );
        } catch (error) {
          result = {problems: [String(error)], loaded: []};
        }
        report(`${name} ${mode}`, result);
      }
      if (name === 'vite') {
        process.env.NODE_ENV = 'development';
        fs.writeFileSync(
          path.join(folder, 'index.html'),
          getHTML('/app.development.js')
        );
        const server = await bundler.createServer({
          root: folder,
          configFile: false,
          logLevel: 'silent',
          server: {port: 0, host: '127.0.0.1'},
        });
        await server.listen();
        const [url] = server.resolvedUrls.local;
        // The first visit can reload, when Vite finds another dependency.
        await findProblems(browser, url);
        report('vite server', await findProblems(browser, url));
        await server.close();
      }
    }
    for (const {bundler: name, plugin, create} of polyfills) {
      const bundler = await load(name);
      const polyfill = plugin === 'process' ? plugin : await load(plugin);
      if (bundler === null || polyfill === null) {
        skipped.push(`${name} with ${plugin}`);
        continue;
      }
      const outFolder = path.join(folder, 'out', `${name}-${plugin}`);
      process.env.NODE_ENV = 'production';
      let result;
      try {
        await bundlers[name](bundler, folder, 'production', outFolder, [
          create(polyfill),
        ]);
        result = await findProblems(
          browser,
          'http://app/',
          serveFolder(outFolder)
        );
        // Vite 8 also replaces process.env.NODE_ENV in scheduler, which has no ES module.
        if (name !== 'vite' && hasPolyfill(outFolder)) {
          result.problems.push('The plugin found `process` in React.');
        }
      } catch (error) {
        result = {problems: [String(error)], loaded: []};
      }
      report(`${name} production with ${plugin}`, result);
    }
  } finally {
    await browser.close();
    fs.rmSync(folder, {recursive: true, force: true});
  }
  if (skipped.length > 0) {
    console.log(`Not installed, so skipped: ${skipped.join(', ')}`);
  }
  process.exit(failures > 0 ? 1 : 0);
}

main();

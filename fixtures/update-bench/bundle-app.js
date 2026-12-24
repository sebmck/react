'use strict';

// Bundles an app like people do, because it matters for how fast it starts. React today is
// CommonJS, and its file is a function in the bundle. Vite's bundler puts parentheses around
// that function, so a browser compiles it once. With webpack and esbuild, a browser first
// only checks it, and then compiles it when it's called.

const esbuild = require('esbuild');
const fs = require('fs');
const os = require('os');
const path = require('path');
const {bundleWithBuild} = require('./builds');

const PACKAGES = ['react', 'react-dom', 'scheduler'];
const DEFINE = {'process.env.NODE_ENV': '"production"'};

// Each returns the script, and whether it's a module.
const BUNDLERS = {
  // What Vite 8 uses. It makes modules.
  async rolldown(folder, input, minify, splitDOMClient) {
    const {rolldown} = await import('rolldown');
    const bundle = await rolldown({
      input,
      platform: 'browser',
      transform: {define: DEFINE},
      resolve: {
        symlinks: false,
        // Vite sets these. Without `production`, Rolldown gets another file of React.
        conditionNames: [
          'import',
          'module',
          'browser',
          'production',
          'default',
        ],
      },
    });
    const {output} = await bundle.generate({
      format: 'esm',
      minify,
      codeSplitting: splitDOMClient
        ? {
            groups: [
              {
                name: 'helpers',
                test: /react-dom-client\.helpers\.production\.js$/,
                priority: 1,
              },
              {
                name: 'renderer',
                test: /react-dom-client(?:\.exports)?\.production\.js$/,
              },
            ],
          }
        : undefined,
    });
    await bundle.close();
    if (splitDOMClient) {
      const chunks = {};
      output.forEach(chunk => {
        if (!chunk.isEntry) {
          chunks['/' + chunk.fileName] = chunk.code;
        }
      });
      return {
        text: output.find(chunk => chunk.isEntry).code,
        isModule: true,
        chunks,
      };
    }
    if (output.length !== 1) {
      throw new Error(`Expected one file, but there are ${output.length}.`);
    }
    return {text: output[0].code, isModule: true};
  },
  // Only for this, so it isn't a dependency. The repository has it through others.
  async webpack(folder, input, minify) {
    const webpack = require('webpack');
    await new Promise((resolve, reject) =>
      webpack(
        {
          mode: 'production',
          optimization: {minimize: minify},
          context: folder,
          entry: input,
          output: {path: folder, filename: 'bundle.js'},
          performance: {hints: false},
          resolve: {symlinks: false},
        },
        (error, stats) =>
          error || stats.hasErrors()
            ? reject(error ?? new Error(stats.toString()))
            : resolve()
      )
    );
    const text = fs.readFileSync(path.join(folder, 'bundle.js'), 'utf8');
    return {text, isModule: false};
  },
};

// Bundles a file of this fixture with the React of one build, in BUNDLER or Rolldown.
async function bundleApp(
  build,
  file,
  {minify = true, splitDOMClient = false} = {}
) {
  const bundler = process.env.BUNDLER ?? 'rolldown';
  if (splitDOMClient && bundler !== 'rolldown') {
    throw new Error('SPLIT_DOM_CLIENT requires Rolldown.');
  }
  if (bundler === 'esbuild') {
    const {text} = await bundleWithBuild(build, file, {minify});
    return {text, isModule: false};
  }
  const bundle = BUNDLERS[bundler];
  if (bundle === undefined) {
    throw new Error(`BUNDLER is rolldown, webpack or esbuild, not ${bundler}.`);
  }
  // Like an app that has this React installed.
  const folder = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), 'react-bundle-'))
  );
  try {
    fs.mkdirSync(path.join(folder, 'node_modules'));
    for (const name of PACKAGES) {
      fs.symlinkSync(
        path.join(build.root, name),
        path.join(folder, 'node_modules', name)
      );
    }
    // Only the JSX, so that all bundlers get the same.
    const input = path.join(folder, 'app.js');
    await esbuild.build({
      entryPoints: [path.join(__dirname, file)],
      bundle: true,
      format: 'esm',
      outfile: input,
      external: PACKAGES.flatMap(name => [name, `${name}/*`]),
      jsx: 'automatic',
      loader: {'.js': 'jsx'},
      define: DEFINE,
    });
    return await bundle(folder, input, minify, splitDOMClient);
  } finally {
    fs.rmSync(folder, {recursive: true, force: true});
  }
}

module.exports = {bundleApp};

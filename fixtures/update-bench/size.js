'use strict';

// Prints how large React is in small apps: all the JavaScript of an app that does
// nothing else, minified and gzipped, from two bundlers.
//
// With PACKAGES, it also bundles the apps of library-apps.js, which are made with
// libraries that many people use. See there for what PACKAGES has to have. Only
// compare builds in those, because nearly all of their size is the libraries.
//
// These matter more than the small ones. Many libraries write {...React} or
// React[name] to find newer hooks, and then a bundler can't leave out any part of it.

const path = require('path');
const zlib = require('zlib');
const {
  findBuilds,
  bundleWithBuild,
  resolveInBuild,
  saveRuns,
} = require('./builds');

// The first two were here before the others, and graphs know their labels.
const APPS = [
  {
    name: 'only createRoot',
    file: 'src/size-app.js',
    label: 'bytes',
  },
  {
    name: 'only hydrateRoot',
    file: 'src/size-hydration-app.js',
    label: 'bytes with hydrateRoot',
  },
  {
    name: "createRoot, and a library that uses require('react')",
    file: 'src/size-library-app.js',
    label: 'bytes with a library that uses require',
  },
  {
    name: "most of React's features",
    file: 'src/size-features-app.js',
    label: 'bytes with most features',
  },
];

const PACKAGES = process.env.PACKAGES;
if (PACKAGES) {
  APPS.push(
    ...['realistic', 'react-admin', 'antd', 'tldraw'].map(name => ({
      name: `the app made with ${name}`,
      file: `src/library-apps/${name}.js`,
      label: `bytes of the ${name} app`,
    }))
  );
}
const PACKAGE_FOLDERS = PACKAGES
  ? [path.resolve(PACKAGES, 'node_modules')]
  : [];
const DEFINE = {
  'process.env.NODE_ENV': '"production"',
  'process.env': '{}',
  global: 'window',
};

const BUNDLERS = [
  {
    name: 'esbuild',
    suffix: '',
    async bundle(build, file) {
      const {contents} = await bundleWithBuild(build, file, {
        minify: true,
        // An app that loads ES modules doesn't have the banner.
        banner: {},
        nodePaths: PACKAGE_FOLDERS,
        define: DEFINE,
      });
      return contents;
    },
  },
  {
    // Vite 8 uses it for production builds.
    name: 'Rolldown',
    suffix: ', Rolldown',
    async bundle(build, file) {
      const {rolldown} = await import('rolldown');
      const bundle = await rolldown({
        input: path.join(__dirname, file),
        platform: 'browser',
        moduleTypes: {'.js': 'jsx'},
        resolve: {modules: ['node_modules', ...PACKAGE_FOLDERS]},
        transform: {define: DEFINE},
        logLevel: 'silent',
        plugins: [
          {
            name: 'react-from-build',
            resolveId(request, importer, {kind}) {
              return /^(react|react-dom|scheduler)(\/|$)/.test(request)
                ? resolveInBuild(build, request, [
                    ...(kind === 'require-call' ? ['require'] : []),
                    'module',
                    'production',
                    'default',
                  ])
                : null;
            },
          },
        ],
      });
      const {output} = await bundle.generate({format: 'iife', minify: true});
      await bundle.close();
      return Buffer.from(output[0].code);
    },
  },
];

async function main() {
  const builds = findBuilds(process.argv.slice(2));
  if (builds.length === 0) {
    console.error('Usage: yarn size <build> [more builds]');
    process.exit(2);
  }
  for (const app of APPS) {
    for (const bundler of BUNDLERS) {
      console.log(`${app.name}, ${bundler.name}`);
      let firstSize = null;
      const sizes = [];
      for (const build of builds) {
        const code = await bundler.bundle(build, app.file);
        const gzipped = zlib.gzipSync(code, {level: 9}).length;
        firstSize ??= gzipped;
        sizes.push([gzipped]);
        const change = ((gzipped / firstSize - 1) * 100).toFixed(1);
        console.log(
          `  ${build.name.padEnd(24)}${(code.length / 1000).toFixed(1)} KB minified, ` +
            `${(gzipped / 1000).toFixed(2)} KB gzipped (${change}%)`
        );
      }
      saveRuns(
        `${app.label}, minified and gzipped${bundler.suffix}`,
        builds,
        sizes
      );
    }
  }
}

main();

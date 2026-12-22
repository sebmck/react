'use strict';

// Prints how large React is in small apps: all the JavaScript of an app that does
// nothing else, minified and gzipped, from two bundlers.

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

const BUNDLERS = [
  {
    name: 'esbuild',
    suffix: '',
    async bundle(build, file) {
      return (await bundleWithBuild(build, file, {minify: true})).contents;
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
        transform: {define: {'process.env.NODE_ENV': '"production"'}},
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
  // Bundle all (app, bundler, build) combinations concurrently!
  const allResults = await Promise.all(
    APPS.map(app =>
      Promise.all(
        BUNDLERS.map(bundler =>
          Promise.all(
            builds.map(async build => {
              const code = await bundler.bundle(build, app.file);
              return {
                minified: code.length,
                gzipped: zlib.gzipSync(code, {level: 9}).length,
              };
            })
          )
        )
      )
    )
  );

  for (let a = 0; a < APPS.length; a++) {
    const app = APPS[a];
    for (let b = 0; b < BUNDLERS.length; b++) {
      const bundler = BUNDLERS[b];
      const results = allResults[a][b];
      console.log(`${app.name}, ${bundler.name}`);
      const firstSize = results[0].gzipped;
      const sizes = [];
      for (let i = 0; i < builds.length; i++) {
        const {minified, gzipped} = results[i];
        sizes.push([gzipped]);
        const change = ((gzipped / firstSize - 1) * 100).toFixed(1);
        console.log(
          `  ${builds[i].name.padEnd(24)}${(minified / 1000).toFixed(1)} KB minified, ` +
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

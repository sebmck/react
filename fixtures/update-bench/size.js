'use strict';

// Prints the size of react-dom/client in an app that only uses createRoot, and in
// one that only uses hydrateRoot, with what they need of React and Scheduler.

const zlib = require('zlib');
const {findBuilds, bundleWithBuild, saveRuns} = require('./builds');

const APPS = {
  createRoot: 'src/size-app.js',
  hydrateRoot: 'src/size-hydration-app.js',
};

async function main() {
  const builds = findBuilds(process.argv.slice(2));
  if (builds.length === 0) {
    console.error('Usage: yarn size <build> [more builds]');
    process.exit(2);
  }
  for (const [name, app] of Object.entries(APPS)) {
    console.log(`An app with ${name}`);
    let firstSize = null;
    const sizes = [];
    for (const build of builds) {
      const file = await bundleWithBuild(build, app, {minify: true});
      const minified = file.contents.length;
      const gzipped = zlib.gzipSync(file.contents, {level: 9}).length;
      firstSize ??= gzipped;
      sizes.push([gzipped]);
      const change = ((gzipped / firstSize - 1) * 100).toFixed(1);
      console.log(
        `  ${build.name.padEnd(24)}${(minified / 1000).toFixed(1)} KB minified, ` +
          `${(gzipped / 1000).toFixed(2)} KB gzipped (${change}%)`
      );
    }
    saveRuns(
      name === 'createRoot'
        ? 'bytes, minified and gzipped'
        : 'bytes with hydrateRoot, minified and gzipped',
      builds,
      sizes
    );
  }
}

main();

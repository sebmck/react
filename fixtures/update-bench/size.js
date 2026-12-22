'use strict';

// Prints the size of react-dom/client in an app, with what it needs of React
// and Scheduler.

const zlib = require('zlib');
const {findBuilds, bundleWithBuild, saveRuns} = require('./builds');

async function main() {
  const builds = findBuilds(process.argv.slice(2));
  if (builds.length === 0) {
    console.error('Usage: yarn size <build> [more builds]');
    process.exit(2);
  }
  let firstSize = null;
  const sizes = [];
  for (const build of builds) {
    const file = await bundleWithBuild(build, 'src/size-app.js', {
      minify: true,
    });
    const minified = file.contents.length;
    const gzipped = zlib.gzipSync(file.contents, {level: 9}).length;
    firstSize ??= gzipped;
    sizes.push([gzipped]);
    const change = ((gzipped / firstSize - 1) * 100).toFixed(1);
    console.log(
      `${build.name.padEnd(16)}${(minified / 1000).toFixed(1)} KB minified, ` +
        `${(gzipped / 1000).toFixed(1)} KB gzipped (${change}%)`
    );
  }
  saveRuns('bytes, minified and gzipped', builds, sizes);
}

main();

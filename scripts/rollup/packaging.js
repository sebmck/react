'use strict';

const fs = require('fs');
const path = require('path');
const {existsSync, readdirSync, unlinkSync, readFileSync, writeFileSync} = fs;
const minimatch = require('minimatch');
const Bundles = require('./bundles');
const {asyncCopyTo} = require('./utils');

const {
  NODE_ES2015,
  ESM_DEV,
  ESM_PROD,
  NODE_DEV,
  NODE_PROD,
  NODE_PROFILING,
  BUN_DEV,
  BUN_PROD,
  RN_OSS_DEV,
  RN_OSS_PROD,
  RN_OSS_PROFILING,
  BROWSER_SCRIPT,
} = Bundles.bundleTypes;

function getPackageName(name) {
  if (name.indexOf('/') !== -1) {
    return name.split('/')[0];
  }
  return name;
}

function getBundleOutputPath(bundle, bundleType, filename, packageName) {
  switch (bundleType) {
    case NODE_ES2015:
      return `build/node_modules/${packageName}/cjs/${filename}`;
    case ESM_DEV:
    case ESM_PROD:
      return `build/node_modules/${packageName}/esm/${filename}`;
    case BUN_DEV:
    case BUN_PROD:
      return `build/node_modules/${packageName}/cjs/${filename}`;
    case NODE_DEV:
    case NODE_PROD:
    case NODE_PROFILING:
      return `build/node_modules/${packageName}/cjs/${filename}`;
    case RN_OSS_DEV:
    case RN_OSS_PROD:
    case RN_OSS_PROFILING:
      switch (packageName) {
        case 'react-native-renderer':
          return `build/react-native/implementations/${filename}`;
        default:
          throw new Error('Unknown RN package.');
      }
    case BROWSER_SCRIPT: {
      // Bundles that are served as browser scripts need to be able to be sent
      // straight to the browser with any additional bundling. We shouldn't use
      // a module to re-export. Depending on how they are served, they also may
      // not go through package.json module resolution, so we shouldn't rely on
      // that either. We should consider the output path as part of the public
      // contract, and explicitly specify its location within the package's
      // directory structure.
      const outputPath = bundle.outputPath;
      if (!outputPath) {
        throw new Error(
          'Bundles with type BROWSER_SCRIPT must specific an explicit ' +
            'output path.'
        );
      }
      return `build/node_modules/${packageName}/${outputPath}`;
    }
    default:
      throw new Error('Unknown bundle type.');
  }
}

async function copyRNShims() {
  await asyncCopyTo(
    `${__dirname}/shims/react-native`,
    'build/react-native/shims'
  );
  await asyncCopyTo(
    require.resolve('react-native-renderer/src/ReactNativeTypes.js'),
    'build/react-native/shims/ReactNativeTypes.js'
  );
}

let entryPointsToHasBundle = new Map();
// eslint-disable-next-line no-for-of-loops/no-for-of-loops
for (const bundle of Bundles.bundles) {
  let hasBundle = entryPointsToHasBundle.get(bundle.entry);
  if (!hasBundle) {
    entryPointsToHasBundle.set(bundle.entry, bundle.bundleTypes.length > 0);
  }
}

function filterOutEntrypoints(name) {
  // Remove entry point files that are not built in this configuration.
  let jsonPath = `build/node_modules/${name}/package.json`;
  let packageJSON = JSON.parse(readFileSync(jsonPath));
  let files = packageJSON.files;
  let exportsJSON = packageJSON.exports;
  let browserJSON = packageJSON.browser;
  if (!Array.isArray(files)) {
    throw new Error('expected all package.json files to contain a files field');
  }
  let changed = false;
  for (let i = 0; i < files.length; i++) {
    let filename = files[i];
    let entry =
      filename === 'index.js'
        ? name
        : name + '/' + filename.replace(/\.js$/, '');
    let hasBundle = entryPointsToHasBundle.get(entry);
    if (hasBundle === undefined) {
      // This entry doesn't exist in the bundles. Check if something similar exists.
      hasBundle =
        entryPointsToHasBundle.get(entry + '.node') ||
        entryPointsToHasBundle.get(entry + '.browser');

      // The .react-server and .rsc suffixes may not have a bundle representation but
      // should infer their bundle status from the non-suffixed entry point.
      if (entry.endsWith('.react-server')) {
        hasBundle = entryPointsToHasBundle.get(
          entry.slice(0, '.react-server'.length * -1)
        );
      } else if (entry.endsWith('.rsc')) {
        hasBundle = entryPointsToHasBundle.get(
          entry.slice(0, '.rsc'.length * -1)
        );
      }
    }
    if (hasBundle === undefined) {
      // This doesn't exist in the bundles. It's an extra file.
    } else if (hasBundle === true) {
      // This is built in this release channel.
    } else {
      // This doesn't have any bundleTypes in this release channel.
      // Let's remove it.
      files.splice(i, 1);
      i--;
      try {
        unlinkSync(`build/node_modules/${name}/${filename}`);
      } catch (err) {
        // If the file doesn't exist we can just move on. Otherwise throw the halt the build
        if (err.code !== 'ENOENT') {
          throw err;
        }
      }
      changed = true;
      // Remove it from the exports field too if it exists.
      if (exportsJSON) {
        if (filename === 'index.js') {
          delete exportsJSON['.'];
        } else {
          delete exportsJSON['./' + filename.replace(/\.js$/, '')];
        }
      }
      if (browserJSON) {
        delete browserJSON['./' + filename];
      }
    }

    // We only export the source directory so Jest and Rollup can access them
    // during local development and at build time. The files don't exist in the
    // public builds, so we don't need the export entry, either.
    const sourceWildcardExport = './src/*';
    if (exportsJSON && exportsJSON[sourceWildcardExport]) {
      delete exportsJSON[sourceWildcardExport];
      changed = true;
    }
  }
  if (changed) {
    let newJSON = JSON.stringify(packageJSON, null, '  ');
    writeFileSync(jsonPath, newJSON);
  }
}

// What of a package has to run even if nothing is imported from it. This isn't in
// the package.json files of the source, because then React's own build would also
// remove modules that it needs.
const SIDE_EFFECTS = {
  react: false,
  'react-dom': ['./unstable_server-external-runtime.js'],
  scheduler: false,
};

// Lets bundlers use the ES modules, if this build has them. In CI, each job builds a
// part of everything, and then all parts are merged. So a part always assumes that
// another one has them. With different manifests, only the last one would stay, or a
// mix of several that isn't valid JSON, because they're extracted at the same time.
function prepareESModules(name) {
  if (!(name in SIDE_EFFECTS)) {
    return;
  }
  const folder = `build/node_modules/${name}`;
  const manifestPath = `${folder}/package.json`;
  const manifest = JSON.parse(readFileSync(manifestPath));
  let hasESModules = false;
  Object.values(manifest.exports).forEach(target => {
    if (target.module === undefined) {
      return;
    }
    if (
      process.env.CI_TOTAL ||
      existsSync(`${folder}/${target.module.production}`)
    ) {
      hasESModules = true;
    } else {
      delete target.module;
    }
  });
  if (hasESModules) {
    manifest.sideEffects = SIDE_EFFECTS[name];
  }
  writeFileSync(manifestPath, JSON.stringify(manifest, null, '  '));
}

// npm publishes these, also if the `files` of package.json don't have them.
const ALWAYS_PUBLISHED = new Set(['package.json', 'LICENSE', 'README.md']);

// Removes what npm wouldn't publish.
function removeUnpublishedFiles(folder) {
  const {files} = JSON.parse(readFileSync(`${folder}/package.json`, 'utf8'));
  const rules = files.map(file => {
    const name = file.replace(/^!?(\.\/)?/, '').replace(/\/+$/, '');
    return {
      isPublished: !file.startsWith('!'),
      pattern: `{${name},${name}/**}`,
    };
  });
  // The last one that matches decides.
  const isPublished = file =>
    ALWAYS_PUBLISHED.has(file) ||
    rules.findLast(({pattern}) => minimatch(file, pattern, {dot: true}))
      ?.isPublished === true;

  // Deeper ones are first, so that a folder can be empty when it's its turn.
  const entries = readdirSync(folder, {recursive: true}).sort().reverse();
  entries.forEach(entry => {
    const file = path.join(folder, entry);
    if (fs.statSync(file).isDirectory()) {
      if (readdirSync(file).length === 0) {
        fs.rmdirSync(file);
      }
    } else if (
      path.basename(file) === '.DS_Store' ||
      !isPublished(entry.split(path.sep).join('/'))
    ) {
      unlinkSync(file);
    }
  });
}

async function prepareNpmPackage(name) {
  const source = `packages/${name}`;
  const folder = `build/node_modules/${name}`;
  fs.mkdirSync(folder, {recursive: true});
  fs.copyFileSync('LICENSE', `${folder}/LICENSE`);
  fs.copyFileSync(`${source}/package.json`, `${folder}/package.json`);
  fs.copyFileSync(`${source}/README.md`, `${folder}/README.md`);
  fs.cpSync(`${source}/npm`, folder, {recursive: true});
  filterOutEntrypoints(name);
  prepareESModules(name);
  removeUnpublishedFiles(folder);
}

async function prepareNpmPackages() {
  if (!existsSync('build/node_modules')) {
    // We didn't build any npm packages.
    return;
  }
  const builtPackageFolders = readdirSync('build/node_modules').filter(
    dir => dir.charAt(0) !== '.'
  );
  await Promise.all(builtPackageFolders.map(prepareNpmPackage));
}

module.exports = {
  copyRNShims,
  getPackageName,
  getBundleOutputPath,
  prepareNpmPackages,
};

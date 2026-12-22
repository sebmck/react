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
};

// Lets bundlers use the ES modules, if this build has them.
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
    if (existsSync(`${folder}/${target.module.production}`)) {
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

function copyDirFast(src, dst) {
  if (!existsSync(src)) return;
  fs.mkdirSync(dst, {recursive: true});
  const entries = readdirSync(src, {withFileTypes: true});
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    const s = path.join(src, entry.name);
    const d = path.join(dst, entry.name);
    if (entry.isDirectory()) {
      copyDirFast(s, d);
    } else {
      fs.copyFileSync(s, d);
    }
  }
}

// Filters a built package directory in-place to match `package.json`'s `files` field,
// replacing the slow `npm pack` + `rimraf` + `targz.decompress` round-trip (~590ms -> ~3ms).
function pruneToPackageFiles(pkgDir) {
  const pkg = JSON.parse(
    readFileSync(path.join(pkgDir, 'package.json'), 'utf8')
  );
  const alwaysKeep = new Set(['package.json', 'LICENSE', 'README.md']);
  const hasFiles = Array.isArray(pkg.files);
  const rules = hasFiles
    ? pkg.files.map(raw => {
        const negated = raw.startsWith('!');
        const cleaned = (negated ? raw.slice(1) : raw)
          .replace(/^\.\//, '')
          .replace(/\/+$/, '');
        return {
          negated,
          pattern: cleaned,
          isExact: !/[*?[\]{}()]/.test(cleaned),
        };
      })
    : null;

  function matchesFiles(relPosix) {
    if (!hasFiles) return true;
    if (alwaysKeep.has(relPosix)) return true;
    let included = false;
    for (let i = 0; i < rules.length; i++) {
      const rule = rules[i];
      if (!rule.pattern) continue;
      const hit = rule.isExact
        ? relPosix === rule.pattern || relPosix.startsWith(rule.pattern + '/')
        : minimatch(relPosix, rule.pattern, {dot: true}) ||
          minimatch(relPosix, rule.pattern + '/**', {dot: true});
      if (hit) {
        included = !rule.negated;
      }
    }
    return included;
  }

  function walk(dir, relPrefix) {
    const entries = readdirSync(dir, {withFileTypes: true});
    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i];
      const fullPath = path.join(dir, entry.name);
      const relPosix = relPrefix ? relPrefix + '/' + entry.name : entry.name;
      if (entry.name === '.DS_Store') {
        fs.rmSync(fullPath, {recursive: true, force: true});
        continue;
      }
      if (entry.isDirectory()) {
        walk(fullPath, relPosix);
        if (readdirSync(fullPath).length === 0) {
          fs.rmdirSync(fullPath);
        }
      } else if (!matchesFiles(relPosix)) {
        unlinkSync(fullPath);
      }
    }
  }

  walk(pkgDir, '');
}

async function prepareNpmPackage(name) {
  const dstDir = `build/node_modules/${name}`;
  fs.mkdirSync(dstDir, {recursive: true});
  fs.copyFileSync('LICENSE', `${dstDir}/LICENSE`);
  fs.copyFileSync(`packages/${name}/package.json`, `${dstDir}/package.json`);
  if (existsSync(`packages/${name}/README.md`)) {
    fs.copyFileSync(`packages/${name}/README.md`, `${dstDir}/README.md`);
  }
  copyDirFast(`packages/${name}/npm`, dstDir);
  filterOutEntrypoints(name);
  prepareESModules(name);
  pruneToPackageFiles(dstDir);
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

'use strict';

/* eslint-disable no-for-of-loops/no-for-of-loops */

// Ultra-fast native build engine using scripts/rollup/fast-strip (Rust) + Rolldown (Rust/oxc).
// Produces exact package structure, forks, error codes, DevTools boundaries, ESM/CJS entries,
// and runtime semantics without copying the repo, running Java Closure Compiler, Babel, Prettier,
// or `npm pack`.

const {execFile, execFileSync, spawn, spawnSync} = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const REPOSITORY = path.resolve(__dirname, '../..');
const FAST_STRIP_DIR = path.join(__dirname, 'fast-strip');
const EXE_EXT = process.platform === 'win32' ? '.exe' : '';
const FAST_STRIP_BIN = path.join(FAST_STRIP_DIR, 'fast-strip' + EXE_EXT);
const FAST_STRIP_SRC = path.join(FAST_STRIP_DIR, 'main.rs');
const CODES_JSON = path.join(__dirname, '../error-codes/codes.json');

// Ensures the native fast-strip binary is built and up to date with main.rs.
// Uses temp file + atomic rename to prevent concurrent compile races.
// Returns null if rustc is not installed on this machine.
function ensureFastStripBinary() {
  let needsBuild = !fs.existsSync(FAST_STRIP_BIN);
  if (!needsBuild) {
    const binStat = fs.statSync(FAST_STRIP_BIN);
    const srcStat = fs.statSync(FAST_STRIP_SRC);
    if (srcStat.mtimeMs > binStat.mtimeMs) {
      needsBuild = true;
    }
  }
  if (needsBuild) {
    if (spawnSync('rustc', ['--version']).status !== 0) {
      return null;
    }
    const tmpBin = `${FAST_STRIP_BIN}.${process.pid}.${Date.now()}.tmp${EXE_EXT}`;
    try {
      execFileSync('rustc', ['-O', FAST_STRIP_SRC, '-o', tmpBin], {
        stdio: 'inherit',
      });
      fs.renameSync(tmpBin, FAST_STRIP_BIN);
    } finally {
      if (fs.existsSync(tmpBin)) {
        try {
          fs.unlinkSync(tmpBin);
        } catch {}
      }
    }
  }
  return FAST_STRIP_BIN;
}

function getGitInfoAsync(repoDir, commit) {
  const ref = commit || 'HEAD';
  return new Promise((resolve, reject) => {
    execFile(
      'git',
      [
        'show',
        '-s',
        '--no-show-signature',
        '--format=%H %cd',
        '--date=format:%Y%m%d',
        ref,
      ],
      {cwd: repoDir, encoding: 'utf8'},
      (err, stdout) => {
        if (err) return reject(err);
        const [fullSha, dateStrRaw] = stdout.trim().split(' ');
        resolve({
          sha: fullSha.slice(0, 8),
          dateString: (dateStrRaw || '').replace(/^'|'$/g, ''),
        });
      }
    );
  });
}

function runFastStripAsync(bin, args, input) {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, {stdio: ['pipe', 'ignore', 'inherit']});
    child.on('error', reject);
    child.on('close', code => {
      if (code === 0) resolve();
      else reject(new Error(`fast-strip exited with code ${code}`));
    });
    child.stdin.end(input);
  });
}

function walkJsFiles(dir, skipServer, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, {withFileTypes: true})) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (
        entry.name === '__tests__' ||
        entry.name === 'node_modules' ||
        entry.name === 'npm' ||
        (skipServer && entry.name === 'server')
      ) {
        continue;
      }
      walkJsFiles(full, skipServer, out);
    } else if (entry.name.endsWith('.js')) {
      out.push(full);
    }
  }
  return out;
}

// Fast regex export extractor for React's small package entry barrel files.
const namesInSourceCache = new Map();
function getNamesInSourceFast(srcRoot, entry) {
  const key = srcRoot + '::' + entry;
  if (namesInSourceCache.has(key)) return namesInSourceCache.get(key);
  const [name, file] = entry.split('/');
  const folder = path.join(srcRoot, 'packages', name);
  const names = new Set();
  for (const candidate of fs.readdirSync(folder)) {
    if (candidate.split('.')[0] !== (file ?? 'index')) continue;
    if (!candidate.endsWith('.js') || candidate.includes('fb.')) continue;
    const code = fs
      .readFileSync(path.join(folder, candidate), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/(^|\s)\/\/[^\n]*/g, '$1');
    for (const m of code.matchAll(
      /(?:^|\n)\s*export\s*(?!type\b|typeof\b)\{([^}]+)\}/g
    )) {
      for (const spec of m[1].split(',')) {
        const s = spec.trim();
        if (!s || s.startsWith('type ') || s.startsWith('typeof ')) continue;
        const parts = s.split(/\s+as\s+/);
        names.add((parts[1] || parts[0]).trim());
      }
    }
    for (const m of code.matchAll(
      /(?:^|\n)\s*export\s+(?:const|let|var|function\*?|class)\s+(\w+)/g
    )) {
      names.add(m[1]);
    }
  }
  namesInSourceCache.set(key, names);
  return names;
}

const CLIENT_FILE = 'react-dom-client.production.js';
const ESM_ENTRIES = {
  react: 'index.js',
  'react/jsx-runtime': 'jsx-runtime.js',
  'react/compiler-runtime': 'compiler-runtime.js',
  'react-dom': 'index.js',
  'react-dom/client': 'client.js',
};

const SIDE_EFFECTS = {
  react: false,
  'react-dom': ['./unstable_server-external-runtime.js'],
};

// Match top-level `export { ... };` blocks (excluding `export { ... } from '...'`).
const EXPORTS_RE = /(?:^|[;}\n])export\s*\{([^}]*)\}\s*;?(?!\s*from\b)/g;

function parseExportBlock(matchInner) {
  return matchInner
    .split(',')
    .map(name => name.trim().split(/\s+as\s+/))
    .filter(([local]) => local !== '')
    .map(([local, exported = local]) => ({local, exported}));
}

function addESMExports(code, entry, srcRoot, removedExports) {
  const matches = [...code.matchAll(EXPORTS_RE)];
  const own = matches.flatMap(m => parseExportBlock(m[1]));
  const ownNames = new Set(own.map(({exported}) => exported));
  const missing = [
    ...new Set([
      ...getNamesInSourceFast(srcRoot, entry),
      ...(removedExports[entry] ?? []),
    ]),
  ].filter(name => !ownNames.has(name) && name !== 'default');

  // Rewrite `import * as Scheduler from "scheduler"` to default import for webpack compat
  code = code.replace(
    /import\s*\*\s*as\s+(\w+)\s+from\s*(['"]scheduler['"]);?/,
    'import $1 from $2;'
  );

  if (entry === 'react-dom/client') {
    code += `\nexport * as default from './${CLIENT_FILE}';\n`;
  } else {
    const properties = own.map(({local, exported}) =>
      local === exported ? local : `${exported}: ${local}`
    );
    code += `\nexport default { ${properties.join(', ')} };\n`;
  }
  if (missing.length > 0) {
    const names = missing.map(name => `missing as ${name}`);
    code += `var missing;\nexport { ${names.join(', ')} };\n`;
  }
  return code;
}

function writeESModuleEntries(productionFile, entry, code) {
  const production = path.basename(productionFile);
  const file = production.replace('.production.', '.');
  const development = production.replace('.production.', '.development.');

  const names = [...code.matchAll(EXPORTS_RE)]
    .flatMap(m => parseExportBlock(m[1]))
    .map(({exported}) => exported);

  const withoutMode =
    `import * as production from './${production}';\n` +
    `import development from '../${ESM_ENTRIES[entry]}';\n` +
    names
      .map(
        name =>
          `export var ${name} = process.env.NODE_ENV === 'production' ` +
          `? production.${name} : development.${name};\n`
      )
      .join('') +
    (entry === 'react-dom/client'
      ? `export * as default from './${file}';\n`
      : `var all = process.env.NODE_ENV === 'production' ` +
        `? production.default : development;\n` +
        `export { all as default };\n`);

  fs.writeFileSync(
    productionFile.replace('.production.js', '.js'),
    withoutMode
  );

  let result = `require('../esm/${production}').default`;
  if (production === CLIENT_FILE) {
    result = `Object.assign({}, ${result})`;
  }
  const forRequire = `'use strict';

if (process.env.NODE_ENV === 'production') {
  module.exports = ${result};
} else {
  module.exports = require('./${development}');
}
`;
  const cjsFolder = path.join(path.dirname(productionFile), '../cjs');
  fs.mkdirSync(cjsFolder, {recursive: true});
  fs.writeFileSync(
    path.join(cjsFolder, production.replace('.production.', '.bundler.')),
    forRequire
  );
}

function wrapDevBundle(code, wrapWithModuleBoundaries) {
  let inner = code;
  if (wrapWithModuleBoundaries) {
    inner = `if (
  typeof __REACT_DEVTOOLS_GLOBAL_HOOK__ !== 'undefined' &&
  typeof __REACT_DEVTOOLS_GLOBAL_HOOK__.registerInternalModuleStart === 'function'
) {
  __REACT_DEVTOOLS_GLOBAL_HOOK__.registerInternalModuleStart(new Error());
}
${inner}
if (
  typeof __REACT_DEVTOOLS_GLOBAL_HOOK__ !== 'undefined' &&
  typeof __REACT_DEVTOOLS_GLOBAL_HOOK__.registerInternalModuleStop === 'function'
) {
  __REACT_DEVTOOLS_GLOBAL_HOOK__.registerInternalModuleStop(new Error());
}`;
  }
  return `'use strict';\nif (process.env.NODE_ENV !== "production") {\n  (function() {\n${inner}\n  })();\n}\n`;
}

function resolveEntryFork(entryPath, isDev, isExp) {
  const forked = entryPath.replace(
    /\.js$/,
    isExp ? '.experimental.js' : '.stable.js'
  );
  const devForked = forked.replace(/\.js$/, '.development.js');
  if (isDev && fs.existsSync(devForked)) return devForked;
  if (fs.existsSync(forked)) return forked;
  return entryPath;
}

function copyDirSync(src, dst) {
  if (!fs.existsSync(src)) return;
  fs.mkdirSync(dst, {recursive: true});
  for (const entry of fs.readdirSync(src, {withFileTypes: true})) {
    if (entry.name === '.DS_Store') continue;
    const s = path.join(src, entry.name);
    const d = path.join(dst, entry.name);
    if (entry.isDirectory()) {
      copyDirSync(s, d);
    } else {
      fs.copyFileSync(s, d);
    }
  }
}

function findNearestFork(stagePkgRoot, relPrefix, segmentedId, suffix) {
  const segments = segmentedId.split('-');
  while (segments.length > 0) {
    const candidate = path.join(
      stagePkgRoot,
      `${relPrefix}${segments.join('-')}${suffix}`
    );
    if (fs.existsSync(candidate)) {
      return candidate;
    }
    segments.pop();
  }
  return null;
}

// Builds a fast per-bundle Rolldown resolveId plugin that resolves React's exact
// module forks with ZERO mutation of staged files and explicit `isExp` channel handling.
// Rolldown evaluates `filter.id` in Rust, so JS is only invoked ~6 times per bundle!
function createForkPlugin(stagePkgRoot, spec, isExp) {
  const forks = new Map();

  // Channel feature flags (explicitly keyed on `isExp`, never cached process.env!)
  if (isExp) {
    const expFlags = path.join(
      stagePkgRoot,
      'shared/forks/ReactFeatureFlags.experimental.js'
    );
    if (fs.existsSync(expFlags)) {
      forks.set(
        path.join(stagePkgRoot, 'shared/ReactFeatureFlags.js'),
        expFlags
      );
    }
  }

  // Package-internal shared internals forks
  if (spec.entry === 'react') {
    forks.set(
      path.join(stagePkgRoot, 'shared/ReactSharedInternals.js'),
      path.join(stagePkgRoot, 'react/src/ReactSharedInternalsClient.js')
    );
  }
  if (spec.entry === 'react-dom') {
    forks.set(
      path.join(stagePkgRoot, 'shared/ReactDOMSharedInternals.js'),
      path.join(stagePkgRoot, 'react-dom/src/ReactDOMSharedInternals.js')
    );
  }

  // Renderer / server host config forks (isolated per bundle: dom-browser vs dom-node vs dom-legacy)
  if (spec.rendererShortName) {
    const sn = spec.rendererShortName;
    const configForks = [
      [
        'react-reconciler/src/ReactFiberConfig.js',
        'react-reconciler/src/forks/ReactFiberConfig.',
      ],
      [
        'react-client/src/ReactFlightClientConfig.js',
        'react-client/src/forks/ReactFlightClientConfig.',
      ],
      [
        'react-server/src/ReactServerStreamConfig.js',
        'react-server/src/forks/ReactServerStreamConfig.',
      ],
      [
        'react-server/src/ReactFizzConfig.js',
        'react-server/src/forks/ReactFizzConfig.',
      ],
      [
        'react-server/src/ReactFlightServerConfig.js',
        'react-server/src/forks/ReactFlightServerConfig.',
      ],
      [
        'shared/DefaultPrepareStackTrace.js',
        'shared/forks/DefaultPrepareStackTrace.',
      ],
    ];
    for (const [srcRel, prefix] of configForks) {
      const found = findNearestFork(stagePkgRoot, prefix, sn, '.js');
      if (found) {
        forks.set(path.join(stagePkgRoot, srcRel), found);
      }
    }
  }

  const dynFlagsPath = path.join(
    stagePkgRoot,
    'shared/forks/ReactFeatureFlagsDynamic.default.js'
  );

  return {
    name: 'react-fast-forks',
    resolveId: {
      filter: {
        id: /ReactFeatureFlags|ReactSharedInternals|ReactDOMSharedInternals|ReactFiberConfig|ReactFlightClientConfig|ReactServerStreamConfig|ReactFizzConfig|ReactFlightServerConfig|DefaultPrepareStackTrace/,
      },
      handler(source, importer) {
        if (source === 'ReactFeatureFlagsDynamic') {
          return dynFlagsPath;
        }
        if (!importer) return null;
        let resolved;
        if (source.startsWith('.')) {
          resolved = path.resolve(path.dirname(importer), source);
        } else {
          resolved = path.join(stagePkgRoot, source);
        }
        if (!resolved.endsWith('.js')) {
          resolved += '.js';
        }
        return forks.get(resolved) ?? null;
      },
    },
  };
}

function loadVersionsFrom(srcRoot) {
  const p = path.join(srcRoot, 'ReactVersions.js');
  if (fs.existsSync(p)) {
    delete require.cache[require.resolve(p)];
    return require(p);
  }
  return require('../../ReactVersions');
}

function loadRemovedExportsFrom(srcRoot) {
  const p = path.join(srcRoot, 'scripts/rollup/removedExports.json');
  if (fs.existsSync(p)) {
    return JSON.parse(fs.readFileSync(p, 'utf8'));
  }
  return require('./removedExports.json');
}

function preparePackageMetadata(srcRoot, outDir, packageName, options) {
  const {channel, sha, dateString, semverMode, versions} = options;
  const {stablePackages, experimentalPackages, canaryChannelLabel} = versions;
  const srcPkgDir = path.join(srcRoot, 'packages', packageName);
  const dstPkgDir = path.join(outDir, packageName);
  fs.mkdirSync(dstPkgDir, {recursive: true});

  const licenseSrc = path.join(srcRoot, 'LICENSE');
  if (fs.existsSync(licenseSrc)) {
    fs.copyFileSync(licenseSrc, path.join(dstPkgDir, 'LICENSE'));
  }
  const readmeSrc = path.join(srcPkgDir, 'README.md');
  if (fs.existsSync(readmeSrc)) {
    fs.copyFileSync(readmeSrc, path.join(dstPkgDir, 'README.md'));
  }
  copyDirSync(path.join(srcPkgDir, 'npm'), dstPkgDir);

  const isExp = channel === 'experimental';
  const defaultVersion = isExp
    ? `0.0.0-experimental-${sha}-${dateString}`
    : `0.0.0-${sha}-${dateString}`;
  const versionsMap = new Map();
  if (isExp) {
    for (const m in stablePackages) versionsMap.set(m, defaultVersion);
    for (const m of experimentalPackages) versionsMap.set(m, defaultVersion);
  } else if (semverMode) {
    for (const m in stablePackages) versionsMap.set(m, stablePackages[m]);
  } else {
    for (const m in stablePackages) {
      versionsMap.set(
        m,
        `${stablePackages[m]}-${canaryChannelLabel}-${sha}-${dateString}`
      );
    }
  }
  const pinToExact = !semverMode;

  const pkgPath = path.join(srcPkgDir, 'package.json');
  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));

  if (pkg.exports && pkg.exports['./src/*']) {
    delete pkg.exports['./src/*'];
  }
  if (!isExp && packageName === 'react-dom') {
    const removeFiles = [
      'unstable_testing.js',
      'unstable_testing.react-server.js',
    ];
    for (const fn of removeFiles) {
      const idx = pkg.files?.indexOf(fn);
      if (idx !== undefined && idx !== -1) pkg.files.splice(idx, 1);
      const fp = path.join(dstPkgDir, fn);
      if (fs.existsSync(fp)) fs.unlinkSync(fp);
      if (pkg.exports) delete pkg.exports['./' + fn.replace(/\.js$/, '')];
    }
  }

  if (packageName in SIDE_EFFECTS && pkg.exports) {
    let hasESM = false;
    for (const target of Object.values(pkg.exports)) {
      if (target && typeof target === 'object' && target.module !== undefined) {
        if (fs.existsSync(path.join(dstPkgDir, target.module.production))) {
          hasESM = true;
        } else {
          delete target.module;
        }
      }
    }
    if (hasESM) {
      pkg.sideEffects = SIDE_EFFECTS[packageName];
    }
  }

  pkg.version = versionsMap.get(packageName) ?? defaultVersion;
  if (pkg.dependencies) {
    for (const dep of Object.keys(pkg.dependencies)) {
      const v = versionsMap.get(dep);
      if (v !== undefined) pkg.dependencies[dep] = pinToExact ? v : '^' + v;
    }
  }
  if (pkg.peerDependencies) {
    for (const dep of Object.keys(pkg.peerDependencies)) {
      const v = versionsMap.get(dep);
      if (v !== undefined) pkg.peerDependencies[dep] = pinToExact ? v : '^' + v;
    }
  }

  fs.writeFileSync(
    path.join(dstPkgDir, 'package.json'),
    JSON.stringify(pkg, null, 2)
  );
}

function getRuntimeReactVersion(
  versions,
  channel,
  sha,
  dateString,
  semverMode
) {
  const {ReactVersion, canaryChannelLabel} = versions;
  if (channel === 'experimental') {
    return `${ReactVersion}-experimental-${sha}-${dateString}`;
  }
  if (semverMode) {
    return ReactVersion;
  }
  return `${ReactVersion}-${canaryChannelLabel}-${sha}-${dateString}`;
}

/**
 * Fast-builds React benchmark/app bundles directly into `resultFolder`.
 *
 * Options:
 *   resultFolder: string (output directory containing react/, react-dom/, scheduler/)
 *   commit?: string (git ref; undefined = current working tree)
 *   patches?: string[] (patch file paths; if set, applies to a temp extract)
 *   channel?: 'experimental' | 'stable' (default: 'experimental')
 *   dev?: boolean (build NODE_DEV instead of NODE_PROD; default: false)
 *   includeBothModes?: boolean (build BOTH NODE_DEV + NODE_PROD + ESM_PROD)
 *   server?: boolean (also build react-dom-server.node + react-dom-server-legacy.node)
 *   semverMode?: boolean (use semver versions like oss-stable-semver)
 *   minify?: boolean (default: true for prod; uses oxc compress without mangling)
 */
async function fastBuildReact(options) {
  const {
    resultFolder,
    commit,
    patches = [],
    channel = 'experimental',
    dev = false,
    includeBothModes = false,
    server = false,
    semverMode = false,
    minify = true,
  } = options;

  const isExp = channel === 'experimental';
  const bin = ensureFastStripBinary();
  if (bin === null) {
    throw new Error(
      'rustc is required to compile scripts/rollup/fast-strip/main.rs (set LEGACY_BUILD=1 to use the Rollup + Closure build).'
    );
  }

  // Pipeline git metadata + rolldown ESM import concurrently with file discovery & fast-strip
  const gitInfoPromise = getGitInfoAsync(REPOSITORY, commit);
  const rolldownPromise = import(
    path.join(REPOSITORY, 'node_modules/rolldown/dist/index.mjs')
  );

  // Per-process isolated temp directory (canonicalized via realpathSync so symlinked
  // tmpdirs like macOS /var -> /private/var match Rolldown's resolved importer paths).
  const stageRoot = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), 'react-fast-'))
  );

  try {
    let srcRoot = REPOSITORY;
    const neededPkgDirs = [
      'react',
      'react-dom',
      'react-dom-bindings',
      'react-reconciler',
      'react-client',
      'scheduler',
      'shared',
    ];
    if (server) {
      neededPkgDirs.push('react-server');
    }

    if (commit !== undefined || patches.length > 0) {
      const extractedSrcRoot = path.join(stageRoot, '_src');
      fs.mkdirSync(extractedSrcRoot, {recursive: true});
      const archivePaths = [
        'LICENSE',
        'ReactVersions.js',
        'scripts/error-codes/codes.json',
        'scripts/rollup/removedExports.json',
        ...neededPkgDirs.map(p => `packages/${p}`),
      ];
      if (commit !== undefined) {
        // When applying patches, keep __tests__ in case a patch touches tests.
        const excludes = patches.length === 0 ? [':(exclude)**/__tests__'] : [];
        const archive = execFileSync(
          'git',
          ['archive', commit, '--', ...archivePaths, ...excludes],
          {cwd: REPOSITORY, maxBuffer: 512 * 1024 * 1024}
        );
        execFileSync('tar', ['-x', '-C', extractedSrcRoot], {input: archive});
      } else {
        for (const p of archivePaths) {
          const s = path.join(REPOSITORY, p);
          const d = path.join(extractedSrcRoot, p);
          if (fs.existsSync(s)) {
            fs.mkdirSync(path.dirname(d), {recursive: true});
            fs.cpSync(s, d, {
              recursive: true,
              verbatimSymlinks: true,
              filter: src => !src.includes(`${path.sep}node_modules`),
            });
          }
        }
      }
      for (const patch of patches) {
        execFileSync('git', ['apply', path.resolve(patch)], {
          cwd: extractedSrcRoot,
        });
      }
      srcRoot = extractedSrcRoot;
    }

    const versions = loadVersionsFrom(srcRoot);
    const removedExports = loadRemovedExportsFrom(srcRoot);

    // Stage plain Flow-stripped files under `plain/` (all packages for DEV/dual/server builds,
    // or only `react` + `shared` for client prod-only builds since only `react` disables
    // prod error-code minification) and error-minified files under `prod-err/` in ONE pass.
    const needsProdErr = !dev || includeBothModes;
    const needsAllPlain = dev || includeBothModes || server;
    const plainRoot = path.join(stageRoot, 'plain');
    const plainPkgRoot = path.join(plainRoot, 'packages');
    const plainNodeModules = path.join(plainRoot, 'node_modules');
    fs.mkdirSync(plainNodeModules, {recursive: true});

    const prodErrRoot = needsProdErr ? path.join(stageRoot, 'prod-err') : null;
    const prodErrPkgRoot = needsProdErr
      ? path.join(prodErrRoot, 'packages')
      : null;
    const prodErrNodeModules = needsProdErr
      ? path.join(prodErrRoot, 'node_modules')
      : null;
    if (needsProdErr) {
      fs.mkdirSync(prodErrNodeModules, {recursive: true});
    }

    const manifestLines = [];
    for (const pkgName of neededPkgDirs) {
      const srcPkgDir = path.join(srcRoot, 'packages', pkgName);
      if (!fs.existsSync(srcPkgDir)) continue;

      const needsPlainForPkg =
        needsAllPlain || pkgName === 'react' || pkgName === 'shared';
      let dstPlainPkg = null;
      const pkgJsonSrc = path.join(srcPkgDir, 'package.json');
      if (needsPlainForPkg) {
        dstPlainPkg = path.join(plainPkgRoot, pkgName);
        fs.mkdirSync(dstPlainPkg, {recursive: true});
        if (fs.existsSync(pkgJsonSrc)) {
          fs.copyFileSync(pkgJsonSrc, path.join(dstPlainPkg, 'package.json'));
        }
        fs.symlinkSync(dstPlainPkg, path.join(plainNodeModules, pkgName));
      }

      let dstErrPkg = null;
      if (needsProdErr) {
        dstErrPkg = path.join(prodErrPkgRoot, pkgName);
        fs.mkdirSync(dstErrPkg, {recursive: true});
        if (fs.existsSync(pkgJsonSrc)) {
          fs.copyFileSync(pkgJsonSrc, path.join(dstErrPkg, 'package.json'));
        }
        fs.symlinkSync(dstErrPkg, path.join(prodErrNodeModules, pkgName));
      }

      const jsFiles = walkJsFiles(srcPkgDir, !server);
      for (const f of jsFiles) {
        const rel = path.relative(srcPkgDir, f);
        const relPosix = rel.replace(/\\/g, '/');
        if (
          relPosix.includes('forks/') &&
          !relPosix.includes('dom') &&
          !relPosix.includes('ReactFeatureFlags') &&
          !relPosix.includes('Scheduler')
        ) {
          continue;
        }
        if (needsPlainForPkg && needsProdErr) {
          manifestLines.push(
            `${f}\t${path.join(dstPlainPkg, rel)}\t${path.join(dstErrPkg, rel)}`
          );
        } else if (needsProdErr) {
          manifestLines.push(`${f}\t${path.join(dstErrPkg, rel)}`);
        } else {
          manifestLines.push(`${f}\t${path.join(dstPlainPkg, rel)}\tN`);
        }
      }
    }

    const codesPath = fs.existsSync(
      path.join(srcRoot, 'scripts/error-codes/codes.json')
    )
      ? path.join(srcRoot, 'scripts/error-codes/codes.json')
      : CODES_JSON;

    const stripArgs = ['--strip-use-strict'];
    if (needsProdErr) {
      stripArgs.push('--codes', codesPath);
    }

    const [, {sha, dateString}, {rolldown}] = await Promise.all([
      runFastStripAsync(bin, stripArgs, manifestLines.join('\n')),
      gitInfoPromise,
      rolldownPromise,
    ]);
    const runtimeVersion = getRuntimeReactVersion(
      versions,
      channel,
      sha,
      dateString,
      semverMode
    );

    // Inject ReactVersion virtually in both staging roots
    const versionCode = `export default '${runtimeVersion}';\n`;
    fs.writeFileSync(
      path.join(plainPkgRoot, 'shared/ReactVersion.js'),
      versionCode
    );
    if (needsProdErr) {
      fs.writeFileSync(
        path.join(prodErrPkgRoot, 'shared/ReactVersion.js'),
        versionCode
      );
    }

    const prodTypes = dev
      ? ['NODE_DEV']
      : includeBothModes
        ? ['NODE_DEV', 'NODE_PROD', 'ESM_PROD']
        : ['NODE_PROD', 'ESM_PROD'];
    const cjsOnlyTypes = dev
      ? ['NODE_DEV']
      : includeBothModes
        ? ['NODE_DEV', 'NODE_PROD']
        : ['NODE_PROD'];

    // Bundle specs matching scripts/rollup/bundles.js (minifyWithProdErrorCodes & boundaries)
    const bundleSpecs = [
      {
        entry: 'react',
        pkg: 'react',
        entryFile: 'packages/react/index.js',
        baseName: 'react',
        externals: [],
        types: prodTypes,
        minifyWithProdErrorCodes: false,
        wrapWithModuleBoundaries: true,
      },
      {
        entry: 'react/jsx-runtime',
        pkg: 'react',
        entryFile: 'packages/react/jsx-runtime.js',
        baseName: 'react-jsx-runtime',
        externals: ['react'],
        types: prodTypes,
        minifyWithProdErrorCodes: true,
        wrapWithModuleBoundaries: false,
      },
      {
        entry: 'react/compiler-runtime',
        pkg: 'react',
        entryFile: 'packages/react/compiler-runtime.js',
        baseName: 'react-compiler-runtime',
        externals: ['react'],
        types: prodTypes,
        minifyWithProdErrorCodes: true,
        wrapWithModuleBoundaries: false,
      },
      {
        entry: 'react-dom',
        pkg: 'react-dom',
        entryFile: 'packages/react-dom/index.js',
        baseName: 'react-dom',
        externals: ['react', 'scheduler'],
        types: prodTypes,
        rendererShortName: 'dom-browser',
        minifyWithProdErrorCodes: true,
        wrapWithModuleBoundaries: true,
      },
      {
        entry: 'react-dom/client',
        pkg: 'react-dom',
        entryFile: 'packages/react-dom/client.js',
        baseName: 'react-dom-client',
        externals: ['react', 'react-dom', 'scheduler'],
        types: prodTypes,
        rendererShortName: 'dom-browser',
        minifyWithProdErrorCodes: true,
        wrapWithModuleBoundaries: true,
      },
      {
        entry: 'scheduler',
        pkg: 'scheduler',
        entryFile: 'packages/scheduler/index.js',
        baseName: 'scheduler',
        externals: [],
        types: cjsOnlyTypes,
        minifyWithProdErrorCodes: true,
        wrapWithModuleBoundaries: false,
      },
      {
        entry: 'scheduler/unstable_mock',
        pkg: 'scheduler',
        entryFile: 'packages/scheduler/unstable_mock.js',
        baseName: 'scheduler-unstable_mock',
        externals: [],
        types: cjsOnlyTypes,
        minifyWithProdErrorCodes: true,
        wrapWithModuleBoundaries: false,
      },
    ];

    if (dev || includeBothModes) {
      bundleSpecs.push({
        entry: 'react/jsx-dev-runtime',
        pkg: 'react',
        entryFile: 'packages/react/jsx-dev-runtime.js',
        baseName: 'react-jsx-dev-runtime',
        externals: ['react'],
        types: cjsOnlyTypes,
        minifyWithProdErrorCodes: false,
        wrapWithModuleBoundaries: false,
      });
    }

    if (server) {
      bundleSpecs.push(
        {
          entry: 'react-dom/src/server/react-dom-server.node.js',
          pkg: 'react-dom',
          entryFile: 'packages/react-dom/src/server/react-dom-server.node.js',
          baseName: 'react-dom-server.node',
          externals: [
            'react',
            'react-dom',
            'scheduler',
            'util',
            'async_hooks',
            'crypto',
            'stream',
          ],
          types: cjsOnlyTypes,
          rendererShortName: 'dom-node',
          minifyWithProdErrorCodes: false,
          wrapWithModuleBoundaries: false,
        },
        {
          entry: 'react-dom/src/server/ReactDOMLegacyServerNode.js',
          pkg: 'react-dom',
          entryFile:
            'packages/react-dom/src/server/ReactDOMLegacyServerNode.js',
          baseName: 'react-dom-server-legacy.node',
          externals: [
            'react',
            'react-dom',
            'scheduler',
            'stream',
            'util',
            'async_hooks',
            'crypto',
          ],
          types: cjsOnlyTypes,
          rendererShortName: 'dom-legacy',
          minifyWithProdErrorCodes: false,
          wrapWithModuleBoundaries: false,
        }
      );
    }

    // Group by (spec, isProd) so NODE_PROD + ESM_PROD share ONE Rolldown graph parse/tree-shake.
    fs.mkdirSync(resultFolder, {recursive: true});
    const builtPackages = new Set();
    const groups = [];
    for (const spec of bundleSpecs) {
      builtPackages.add(spec.pkg);
      const prodList = spec.types.filter(t => t !== 'NODE_DEV');
      const devList = spec.types.filter(t => t === 'NODE_DEV');
      if (prodList.length > 0) {
        groups.push({spec, isProd: true, bundleTypes: prodList});
      }
      if (devList.length > 0) {
        groups.push({spec, isProd: false, bundleTypes: devList});
      }
    }

    const closePromises = [];
    await Promise.all(
      groups.map(async ({spec, isProd, bundleTypes}) => {
        const useErrStage =
          isProd && spec.minifyWithProdErrorCodes && needsProdErr;
        const activeRoot = useErrStage ? prodErrRoot : plainRoot;
        const activePkgRoot = useErrStage ? prodErrPkgRoot : plainPkgRoot;

        const entryAbs = resolveEntryFork(
          path.join(activeRoot, spec.entryFile),
          !isProd,
          isExp
        );

        const build = await rolldown({
          input: entryAbs,
          external: id => {
            for (const ext of spec.externals) {
              if (id === ext || id.startsWith(ext + '/')) return true;
            }
            return false;
          },
          plugins: [createForkPlugin(activePkgRoot, spec, isExp)],
          transform: {
            define: {
              __DEV__: isProd ? 'false' : 'true',
              __PROFILE__: isProd ? 'false' : 'true',
              __EXPERIMENTAL__: isExp ? 'true' : 'false',
              'process.env.NODE_ENV': isProd ? '"production"' : '"development"',
            },
          },
          treeshake: {
            moduleSideEffects: (id, external) => !external,
            propertyReadSideEffects: false,
          },
          checks: {
            preferBuiltinFeature: false,
            bundlerTimings: false,
            circularDependency: false,
          },
          onwarn() {},
        });

        await Promise.all(
          bundleTypes.map(async bundleType => {
            const isESM = bundleType === 'ESM_PROD';
            const suffix = isProd ? 'production' : 'development';
            const filename = `${spec.baseName}.${suffix}.js`;
            const subDir = isESM ? 'esm' : 'cjs';
            const outPath = path.join(resultFolder, spec.pkg, subDir, filename);
            fs.mkdirSync(path.dirname(outPath), {recursive: true});

            const {output} = await build.generate({
              format: isESM ? 'es' : 'cjs',
              esModule: false,
              exports: 'auto',
              externalLiveBindings: false,
              comments: {legal: false, annotation: true, jsdoc: false},
              minify:
                isProd && minify ? {compress: true, mangle: false} : false,
            });

            let code = output[0].code;
            if (isESM) {
              code = addESMExports(code, spec.entry, srcRoot, removedExports);
              fs.writeFileSync(outPath, code);
              writeESModuleEntries(outPath, spec.entry, code);
            } else if (!isProd) {
              fs.writeFileSync(
                outPath,
                wrapDevBundle(code, spec.wrapWithModuleBoundaries)
              );
            } else {
              if (
                !code.startsWith("'use strict'") &&
                !code.startsWith('"use strict"')
              ) {
                code = `'use strict';\n${code}`;
              }
              fs.writeFileSync(outPath, code);
            }
          })
        );
        closePromises.push(build.close());
      })
    );

    for (const pkgName of builtPackages) {
      preparePackageMetadata(srcRoot, resultFolder, pkgName, {
        channel,
        sha,
        dateString,
        semverMode,
        versions,
      });
    }
    await Promise.all(closePromises);
  } finally {
    fs.rmSync(stageRoot, {recursive: true, force: true});
  }
}

module.exports = {fastBuildReact, ensureFastStripBinary};

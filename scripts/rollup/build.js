'use strict';

const shortenHydrationNames = require('./plugins/hydration-names-plugin');
const chalk = require('chalk');
const fs = require('fs');
const os = require('os');
const {performance} = require('perf_hooks');
const argv = require('minimist')(process.argv.slice(2));
const Modules = require('./modules');
const Bundles = require('./bundles');
const useForks = require('./plugins/use-forks-plugin');
const cachedTransforms = require('./plugins/cached-transforms-plugin');
const fastStrip = require('./plugins/fast-strip-plugin');
const resolveDynamicFeatureFlags = require('../shared/resolveDynamicFeatureFlags');
const dynamicImports = require('./plugins/dynamic-imports');
const externalRuntime = require('./plugins/external-runtime-plugin');
const Packaging = require('./packaging');
const {selectShard, writeShardTimings} = require('./sharding');
const {asyncRimRaf} = require('./utils');
const Wrappers = require('./wrappers');
const {
  isESModuleOfApp,
  addExports,
  writeESModuleEntries,
  checkWhatBundlersLeaveOut,
} = require('./es-modules');

// Lazy-loaded heavy modules not needed by FAST_BUILD=1 (saves ~175 ms startup).
let _closure;
const getClosure = () => (_closure ??= require('./plugins/closure-plugin'));
let _compression;
const getCompression = () =>
  (_compression ??= require('./plugins/compression-plugins'));
let _replace;
const getReplace = () => (_replace ??= require('@rollup/plugin-replace'));
let _nodeResolve;
const getNodeResolve = () =>
  (_nodeResolve ??= require('@rollup/plugin-node-resolve').nodeResolve);
let _Stats;
const getStats = () => (_Stats ??= require('./stats'));
let _sizes;
const getSizes = () => (_sizes ??= require('./plugins/sizes-plugin'));
let _codeFrame;
const getCodeFrame = () =>
  (_codeFrame ??= require('@babel/code-frame').default);
let rolldownPromise = null;
const getRolldown = () => (rolldownPromise ??= import('rolldown'));

const RELEASE_CHANNEL = process.env.RELEASE_CHANNEL;

// The syntax of the ES modules for apps, besides import and export. It's the same
// as in the CommonJS files, so that their speed can be compared.
const ES_MODULE_LANGUAGE = 'ECMASCRIPT5_STRICT';

// Makes the same packages without Closure, and with Rolldown for all of them. They
// behave the same, so this is for checking behavior, and takes a second. It isn't what
// we ship, so its size, memory and speed mean nothing.
const IS_FAST_BUILD = process.env.FAST_BUILD === '1';

// Default to building in experimental mode. If the release channel is set via
// an environment variable, then check if it's "experimental".
const __EXPERIMENTAL__ =
  typeof RELEASE_CHANNEL === 'string'
    ? RELEASE_CHANNEL === 'experimental'
    : true;

// Errors in promises should be fatal.
let loggedErrors = new Set();
process.on('unhandledRejection', err => {
  if (loggedErrors.has(err)) {
    // No need to print it twice.
    process.exit(1);
  }
  throw err;
});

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

const {getFilename} = Bundles;

function parseRequestedNames(names, toCase) {
  let result = [];
  for (let i = 0; i < names.length; i++) {
    let splitNames = names[i].split(',');
    for (let j = 0; j < splitNames.length; j++) {
      let name = splitNames[j].trim();
      if (!name) {
        continue;
      }
      if (toCase === 'uppercase') {
        name = name.toUpperCase();
      } else if (toCase === 'lowercase') {
        name = name.toLowerCase();
      }
      result.push(name);
    }
  }
  return result;
}
const argvType = Array.isArray(argv.type) ? argv.type : [argv.type];
const requestedBundleTypes = parseRequestedNames(
  argv.type ? argvType : [],
  'uppercase'
);

const names = argv._;
const requestedBundleNames = parseRequestedNames(
  names ? names : [],
  'lowercase'
);
const forcePrettyOutput = argv.pretty;
const isWatchMode = argv.watch;

// Non-ES2015 stuff applied before closure compiler (lazy-loaded so FAST_BUILD=1
// skips loading @babel/types + @babel/helper-module-imports, saving ~24 ms).
let _babelPlugins;
function getBabelPlugins() {
  if (_babelPlugins === undefined) {
    _babelPlugins = [
      // These plugins filter out non-ES2015.
      ['@babel/plugin-proposal-class-properties', {loose: true}],
      'syntax-trailing-function-commas',
      // These use loose mode which avoids embedding a runtime.
      // TODO: Remove object spread from the source. Prefer Object.assign instead.
      [
        '@babel/plugin-proposal-object-rest-spread',
        {loose: true, useBuiltIns: true},
      ],
      ['@babel/plugin-transform-template-literals', {loose: true}],
      // TODO: Remove for...of from the source. It requires a runtime to be embedded.
      '@babel/plugin-transform-for-of',
      // TODO: Remove array spread from the source. Prefer .apply instead.
      ['@babel/plugin-transform-spread', {loose: true, useBuiltIns: true}],
      '@babel/plugin-transform-parameters',
      // TODO: Remove array destructuring from the source. Requires runtime.
      [
        '@babel/plugin-transform-destructuring',
        {loose: true, useBuiltIns: true},
      ],
      // Transform Object spread to shared/assign
      require('../babel/transform-object-assign'),
    ];
  }
  return _babelPlugins;
}

const babelToES5Plugins = [
  // These plugins transform DEV mode. Closure compiler deals with these in PROD.
  '@babel/plugin-transform-literals',
  '@babel/plugin-transform-arrow-functions',
  '@babel/plugin-transform-block-scoped-functions',
  '@babel/plugin-transform-shorthand-properties',
  ['@babel/plugin-transform-block-scoping', {throwIfClosureRequired: true}],
];

function getBabelConfig(
  updateBabelOptions,
  bundleType,
  packageName,
  isDevelopment,
  bundle
) {
  let options = {
    exclude: '/**/node_modules/**',
    babelrc: false,
    configFile: false,
    presets: [],
    plugins: [...getBabelPlugins()],
    babelHelpers: 'bundled',
    sourcemap: false,
  };
  if (isDevelopment) {
    options.plugins.push(...babelToES5Plugins);
  }
  if (updateBabelOptions) {
    options = updateBabelOptions(options);
  }
  // Controls whether to replace error messages with error codes in production.
  // By default, error messages are replaced in production.
  if (!isDevelopment && bundle.minifyWithProdErrorCodes !== false) {
    options.plugins.push(require('../error-codes/transform-error-messages'));
  }

  return options;
}

let getRollupInteropValue = id => {
  // We're setting Rollup to assume that imports are ES modules unless otherwise specified.
  // However, we also compile ES import syntax to `require()` using Babel.
  // This causes Rollup to turn uses of `import SomeDefaultImport from 'some-module' into
  // references to `SomeDefaultImport.default` due to CJS/ESM interop.
  // Some CJS modules don't have a `.default` export, and the rewritten import is incorrect.
  // Specifying `interop: 'default'` instead will have Rollup use the imported variable as-is,
  // without adding a `.default` to the reference.
  const modulesWithCommonJsExports = [
    'art/core/transform',
    'art/modes/current',
    'art/modes/fast-noSideEffects',
    'art/modes/svg',
    'JSResourceReferenceImpl',
    'error-stack-parser',
    'neo-async',
    'webpack/lib/dependencies/ModuleDependency',
    'webpack/lib/dependencies/NullDependency',
    'webpack/lib/Template',
  ];

  if (modulesWithCommonJsExports.includes(id)) {
    return 'default';
  }

  // For all other modules, handle imports without any import helper utils
  return 'esModule';
};

function getRollupOutputOptions(
  outputPath,
  format,
  globals,
  globalName,
  bundleType
) {
  const isProduction = isProductionBundleType(bundleType);

  return {
    file: outputPath,
    format,
    globals,
    freeze: !isProduction,
    interop: getRollupInteropValue,
    name: globalName,
    sourcemap: false,
    esModule: false,
    exports: 'auto',
  };
}

function getFormat(bundleType) {
  switch (bundleType) {
    case NODE_ES2015:
    case NODE_DEV:
    case NODE_PROD:
    case NODE_PROFILING:
    case BUN_DEV:
    case BUN_PROD:
    case RN_OSS_DEV:
    case RN_OSS_PROD:
    case RN_OSS_PROFILING:
      return `cjs`;
    case ESM_DEV:
    case ESM_PROD:
      return `es`;
    case BROWSER_SCRIPT:
      return `iife`;
  }
}

function isProductionBundleType(bundleType) {
  switch (bundleType) {
    case NODE_ES2015:
      return true;
    case ESM_DEV:
    case NODE_DEV:
    case BUN_DEV:
    case RN_OSS_DEV:
      return false;
    case ESM_PROD:
    case NODE_PROD:
    case BUN_PROD:
    case NODE_PROFILING:
    case RN_OSS_PROD:
    case RN_OSS_PROFILING:
    case BROWSER_SCRIPT:
      return true;
    default:
      throw new Error(`Unknown type: ${bundleType}`);
  }
}

function isProfilingBundleType(bundleType) {
  switch (bundleType) {
    case NODE_ES2015:
    case NODE_DEV:
    case NODE_PROD:
    case BUN_DEV:
    case BUN_PROD:
    case RN_OSS_DEV:
    case RN_OSS_PROD:
    case ESM_DEV:
    case ESM_PROD:
    case BROWSER_SCRIPT:
      return false;
    case NODE_PROFILING:
    case RN_OSS_PROFILING:
      return true;
    default:
      throw new Error(`Unknown type: ${bundleType}`);
  }
}

// Resolves imports of React's own packages like Node does. Otherwise they lead to
// the ES modules for apps, which only exist after a build.
function resolveOwnPackages(withFilter) {
  const handler = (importee, importer) =>
    importer && /^react(-dom)?(\/|$)/.test(importee)
      ? require.resolve(importee)
      : null;
  return {
    name: 'resolve-own-packages',
    resolveId: withFilter
      ? {filter: {id: /^react(-dom)?(\/|$)/}, handler}
      : handler,
  };
}

function forbidFBJSImports(withFilter) {
  const handler = (importee, importer) => {
    if (/^fbjs\//.test(importee)) {
      throw new Error(
        `Don't import ${importee} (found in ${importer}). ` +
          `Use the utilities in packages/shared/ instead.`
      );
    }
  };
  return {
    name: 'forbidFBJSImports',
    resolveId: withFilter ? {filter: {id: /^fbjs\//}, handler} : handler,
  };
}

function getPlugins(
  entry,
  updateBabelOptions,
  filename,
  packageName,
  bundleType,
  globalName,
  moduleType,
  pureExternalModules,
  bundle
) {
  try {
    const forks = Modules.getForks(bundleType, entry, moduleType, bundle);
    const isProduction = isProductionBundleType(bundleType);
    const isProfiling = isProfilingBundleType(bundleType);

    const needsMinifiedByClosure =
      !IS_FAST_BUILD &&
      (bundleType !== ESM_PROD || isBundleOfESModules(bundle, bundleType)) &&
      bundleType !== ESM_DEV;
    const needsCompression =
      !IS_FAST_BUILD && isBundleOfESModules(bundle, bundleType);

    const getReplacePlugin = () =>
      getReplace()({
        preventAssignment: true,
        values: {
          __DEV__: isProduction ? 'false' : 'true',
          __PROFILE__: isProfiling || !isProduction ? 'true' : 'false',
          'process.env.NODE_ENV': isProduction
            ? "'production'"
            : "'development'",
          __EXPERIMENTAL__,
        },
      });

    const getFileTransforms = () => {
      const babel = require('@rollup/plugin-babel').babel;
      const stripBanner = require('rollup-plugin-strip-banner');
      const flowPlugin =
        !isWatchMode && fastStrip.isAvailable()
          ? fastStrip.createFastFlowPlugin()
          : {
              name: 'rollup-plugin-flow-remove-types',
              transform(code) {
                const flowRemoveTypes = require('flow-remove-types');
                const transformed = flowRemoveTypes(code);
                return {
                  code: transformed.toString(),
                  map: null,
                };
              },
            };
      return [
        flowPlugin,
        // Remove license headers from individual modules
        stripBanner({
          exclude: 'node_modules/**/*',
        }),
        // Compile to ES2015.
        babel(
          getBabelConfig(
            updateBabelOptions,
            bundleType,
            packageName,
            !isProduction,
            bundle
          )
        ),
        // Remove 'use strict' from individual source files.
        {
          name: "remove 'use strict'",
          transform(source) {
            return source.replace(/['"]use strict["']/g, '');
          },
        },
        // Turn __DEV__ and process.env checks into constants.
        getReplacePlugin(),
      ];
    };

    const useRustFastTransforms =
      IS_FAST_BUILD &&
      !isWatchMode &&
      !updateBabelOptions &&
      fastStrip.isAvailable();

    const isRolldown = usesRolldown(bundle, bundleType);
    const dynamicFeatureFlagsHandler = id =>
      id === 'ReactFeatureFlagsDynamic' ? resolveDynamicFeatureFlags() : null;

    return [
      // Keep dynamic imports as externals
      dynamicImports(),
      // Rollup leaves calls of require as they are. Filter out relative imports in Rust.
      IS_FAST_BUILD && {
        name: 'external-require-calls',
        resolveId: {
          filter: {id: /^[^./]/},
          handler(id, importer, {kind}) {
            return kind === 'require-call' ? {id, external: true} : null;
          },
        },
      },
      // Shim any modules that need forking in this environment.
      useForks(forks, isRolldown),
      {
        name: 'experimental-feature-flags',
        resolveId: isRolldown
          ? {
              filter: {id: /^ReactFeatureFlagsDynamic$/},
              handler: dynamicFeatureFlagsHandler,
            }
          : dynamicFeatureFlagsHandler,
      },
      // Ensure we don't try to bundle any fbjs modules.
      forbidFBJSImports(isRolldown),
      resolveOwnPackages(isRolldown),
      // Use Node resolution mechanism. Rolldown can do this itself, and faster.
      !IS_FAST_BUILD &&
        getNodeResolve()({
          // `external` rollup config takes care of marking builtins as externals
          preferBuiltins: false,
        }),
      ...(useRustFastTransforms
        ? [
            fastStrip.createFastTransformPlugin({
              minifyErrorCodes:
                isProduction && bundle.minifyWithProdErrorCodes !== false,
            }),
          ]
        : IS_FAST_BUILD
          ? [
              cachedTransforms(
                {
                  isProduction,
                  isProfiling,
                  __EXPERIMENTAL__,
                  minifyWithProdErrorCodes: bundle.minifyWithProdErrorCodes,
                  updateBabelOptions: String(updateBabelOptions),
                },
                getFileTransforms
              ),
            ]
          : getFileTransforms()),
      needsCompression && shortenHydrationNames(),
      // For the external runtime we turn global identifiers into local.
      entry.includes('server-external-runtime') && externalRuntime(),
      {
        name: 'top-level-definitions',
        renderChunk(source) {
          return Wrappers.wrapWithTopLevelDefinitions(
            source,
            bundleType,
            globalName,
            filename,
            moduleType,
            bundle.wrapWithModuleBoundaries
          );
        },
      },
      needsCompression && getCompression().groupFunctions(),
      // For production builds, compile with Closure. We do this even for the
      // "non-minified" production builds because Closure is much better at
      // minification than what most applications use. During this step, we do
      // preserve the original symbol names, though, so the resulting code is
      // relatively readable.
      //
      // For the minified builds, the names will be mangled later.
      //
      // We don't bother with sourcemaps at this step. The sourcemaps we publish
      // are only for whitespace and symbol renaming; they don't map back to
      // before Closure was applied.
      needsMinifiedByClosure &&
        getClosure()({
          compilation_level: 'SIMPLE',
          language_in: 'ECMASCRIPT_2020',
          language_out:
            bundleType === NODE_ES2015
              ? 'ECMASCRIPT_2020'
              : bundleType === BROWSER_SCRIPT
                ? 'ECMASCRIPT5'
                : usesRolldown(bundle, bundleType)
                  ? ES_MODULE_LANGUAGE
                  : 'ECMASCRIPT5_STRICT',
          emit_use_strict:
            bundleType !== BROWSER_SCRIPT &&
            bundleType !== ESM_PROD &&
            bundleType !== ESM_DEV,
          env: 'CUSTOM',
          warning_level: 'QUIET',
          source_map_include_content: true,
          use_types_for_optimization: false,
          process_common_js_modules: false,
          rewrite_polyfills: false,
          inject_libraries: false,
          allow_dynamic_import: true,

          // Don't let it create global variables in the browser.
          // https://github.com/react/react/issues/10909
          assume_function_wrapper: true,

          // Don't rename symbols (variable names, functions, etc). We leave
          // this up to the application to handle, if they want. Otherwise gzip
          // takes care of it.
          renaming: false,
        }),
      needsCompression && getCompression().simplify(),
      needsCompression && getCompression().declareVariablesOnce(),
      needsMinifiedByClosure &&
        // Add the whitespace back
        require('rollup-plugin-prettier')({
          parser: 'flow',
          singleQuote: false,
          trailingComma: 'none',
          bracketSpacing: true,
        }),
      isBundleOfESModules(bundle, bundleType) && {
        name: 'exports-of-es-modules',
        renderChunk(source) {
          return addExports(source, bundle.entry);
        },
      },
      {
        name: 'license-and-signature-header',
        renderChunk(source) {
          return Wrappers.wrapWithLicenseHeader(
            source,
            bundleType,
            globalName,
            filename,
            moduleType
          );
        },
      },
      // Record bundle size.
      !IS_FAST_BUILD &&
        getSizes()({
          getSize: (size, gzip) => {
            const currentSizes = getStats().currentBuildResults.bundleSizes;
            const recordIndex = currentSizes.findIndex(
              record =>
                record.filename === filename && record.bundleType === bundleType
            );
            const index =
              recordIndex !== -1 ? recordIndex : currentSizes.length;
            currentSizes[index] = {
              filename,
              bundleType,
              packageName,
              size,
              gzip,
            };
          },
        }),
    ].filter(Boolean);
  } catch (error) {
    console.error(
      chalk.red(`There was an error preparing plugins for entry "${entry}"`)
    );
    throw error;
  }
}

function shouldSkipBundle(bundle, bundleType) {
  const shouldSkipBundleType = bundle.bundleTypes.indexOf(bundleType) === -1;
  if (shouldSkipBundleType) {
    return true;
  }
  if (requestedBundleTypes.length > 0) {
    const hasRequestedBundleType = requestedBundleTypes.some(requestedType =>
      bundleType.includes(requestedType)
    );
    if (!hasRequestedBundleType) {
      return true;
    }
  }
  if (requestedBundleNames.length > 0) {
    // If the name ends with `something/index` we only match if the
    // entry ends in something. Such as `react-dom/index` only matches
    // `react-dom` but not `react-dom/server`. Everything else is fuzzy
    // search.
    const entryLowerCase = bundle.entry.toLowerCase() + '/index.js';
    const isAskingForDifferentNames = requestedBundleNames.every(
      requestedName => {
        const matchEntry = entryLowerCase.indexOf(requestedName) !== -1;
        if (!bundle.name) {
          return !matchEntry;
        }
        const matchName =
          bundle.name.toLowerCase().indexOf(requestedName) !== -1;
        return !matchEntry && !matchName;
      }
    );
    if (isAskingForDifferentNames) {
      return true;
    }
  }
  return false;
}

function resolveEntryFork(resolvedEntry, isDev) {
  // Pick which entry point fork to use:
  // .stable.js
  // .experimental.js
  // .js
  // or any of those plus .development.js

  const resolvedForkedEntry = resolvedEntry.replace(
    '.js',
    __EXPERIMENTAL__ ? '.experimental.js' : '.stable.js'
  );
  const devForkedEntry = resolvedForkedEntry.replace('.js', '.development.js');
  if (isDev && fs.existsSync(devForkedEntry)) {
    return devForkedEntry;
  }
  if (fs.existsSync(resolvedForkedEntry)) {
    return resolvedForkedEntry;
  }
  // Just use the plain .js one.
  return resolvedEntry;
}

// Bundles move from Rollup to Rolldown one kind at a time. Both take the same
// plugins.
function usesRolldown(bundle, bundleType) {
  return IS_FAST_BUILD || isBundleOfESModules(bundle, bundleType);
}

function isBundleOfESModules(bundle, bundleType) {
  return bundleType === ESM_PROD && isESModuleOfApp(bundle);
}

async function createBundle(bundle, bundleType) {
  const filename = getFilename(bundle, bundleType);
  const logKey =
    chalk.white.bold(filename) + chalk.dim(` (${bundleType.toLowerCase()})`);
  const format = getFormat(bundleType);
  const packageName = Packaging.getPackageName(bundle.entry);

  const resolvedEntry = resolveEntryFork(
    require.resolve(bundle.entry),
    !isProductionBundleType(bundleType)
  );

  const peerGlobals = Modules.getPeerGlobals(bundle.externals, bundleType);
  let externals = Object.keys(peerGlobals);

  const deps = Modules.getDependencies(bundleType, bundle.entry);
  externals = externals.concat(deps);

  const importSideEffects = Modules.getImportSideEffects();
  const pureExternalModules = Object.keys(importSideEffects).filter(
    module => !importSideEffects[module]
  );

  const rollupConfig = {
    input: resolvedEntry,
    treeshake: {
      moduleSideEffects: (id, external) =>
        !(external && pureExternalModules.includes(id)),
      propertyReadSideEffects: false,
    },
    external(id) {
      const containsThisModule = pkg => id === pkg || id.startsWith(pkg + '/');
      const isProvidedByDependency = externals.some(containsThisModule);
      if (isProvidedByDependency) {
        if (id.indexOf('/src/') !== -1) {
          throw Error(
            'You are trying to import ' +
              id +
              ' but ' +
              externals.find(containsThisModule) +
              ' is one of npm dependencies, ' +
              'so it will not contain that source file. You probably want ' +
              'to create a new bundle entry point for it instead.'
          );
        }
        return true;
      }
      return !!peerGlobals[id];
    },
    onwarn: handleRollupWarning,
    plugins: getPlugins(
      bundle.entry,
      bundle.babel,
      filename,
      packageName,
      bundleType,
      bundle.global,
      bundle.moduleType,
      pureExternalModules,
      bundle
    ),
    output: {
      externalLiveBindings: false,
      freeze: false,
      interop: getRollupInteropValue,
      esModule: false,
    },
  };
  const mainOutputPath = Packaging.getBundleOutputPath(
    bundle,
    bundleType,
    filename,
    packageName
  );

  const rollupOutputOptions = getRollupOutputOptions(
    mainOutputPath,
    format,
    peerGlobals,
    bundle.global,
    bundleType
  );

  if (isWatchMode) {
    rollupConfig.output = [rollupOutputOptions];
    const watcher = require('rollup').watch(rollupConfig);
    watcher.on('event', async event => {
      switch (event.code) {
        case 'BUNDLE_START':
          console.log(`${chalk.bgYellow.black(' BUILDING ')} ${logKey}`);
          break;
        case 'BUNDLE_END':
          console.log(`${chalk.bgGreen.black(' COMPLETE ')} ${logKey}\n`);
          break;
        case 'ERROR':
        case 'FATAL':
          console.log(`${chalk.bgRed.black(' OH NOES! ')} ${logKey}\n`);
          handleRollupError(event.error);
          break;
      }
    });
  } else {
    console.log(`${chalk.bgYellow.black(' BUILDING ')} ${logKey}`);
    try {
      if (usesRolldown(bundle, bundleType)) {
        const useRustDefine =
          IS_FAST_BUILD &&
          !isWatchMode &&
          !bundle.babel &&
          fastStrip.isAvailable();
        const isProduction = isProductionBundleType(bundleType);
        const isProfiling = isProfilingBundleType(bundleType);
        const define = useRustDefine
          ? {
              __DEV__: isProduction ? 'false' : 'true',
              __PROFILE__: isProfiling || !isProduction ? 'true' : 'false',
              'process.env.NODE_ENV': isProduction
                ? '"production"'
                : '"development"',
              __EXPERIMENTAL__: String(__EXPERIMENTAL__),
            }
          : undefined;
        await buildWithRolldown(rollupConfig, mainOutputPath, format, define);
      } else {
        const result = await require('rollup').rollup(rollupConfig);
        await result.write(rollupOutputOptions);
      }
      if (isBundleOfESModules(bundle, bundleType)) {
        writeESModuleEntries(mainOutputPath, bundle.entry);
        if (!IS_FAST_BUILD) {
          await checkWhatBundlersLeaveOut(mainOutputPath, bundle.entry);
        }
      }
    } catch (error) {
      console.log(`${chalk.bgRed.black(' OH NOES! ')} ${logKey}\n`);
      handleRollupError(error);
      throw error;
    }
    console.log(`${chalk.bgGreen.black(' COMPLETE ')} ${logKey}\n`);
  }
}

async function buildWithRolldown(rollupConfig, outputPath, format, define) {
  const {rolldown} = await getRolldown();
  const result = await rolldown({
    input: rollupConfig.input,
    treeshake: rollupConfig.treeshake,
    external: rollupConfig.external,
    onwarn: rollupConfig.onwarn,
    plugins: rollupConfig.plugins,
    ...(define ? {transform: {define}} : null),
    // Rolldown can resolve and replace without plugins. But the bundles that
    // still use Rollup need the plugins, and both should do the same.
    checks: {preferBuiltinFeature: false, bundlerTimings: false},
    // Closure does this. Rolldown would write `0, false` where a flag was used, and then
    // Closure can't tell anymore that a function only returns `false`.
    optimization: {inlineConst: false},
  });
  await result.write({
    file: outputPath,
    format,
    esModule: false,
    exports: 'auto',
    externalLiveBindings: false,
    // React's own comments are only useful in its source.
    comments: {legal: true, annotation: true, jsdoc: false},
  });
  await result.close();
}

function handleRollupWarning(warning) {
  if (warning.code === 'UNUSED_EXTERNAL_IMPORT') {
    const match = warning.message.match(/external module "([^"]+)"/);
    if (!match || typeof match[1] !== 'string') {
      throw new Error(
        'Could not parse a Rollup warning. ' + 'Fix this method.'
      );
    }
    const importSideEffects = Modules.getImportSideEffects();
    const externalModule = match[1];
    if (typeof importSideEffects[externalModule] !== 'boolean') {
      throw new Error(
        'An external module "' +
          externalModule +
          '" is used in a DEV-only code path ' +
          'but we do not know if it is safe to omit an unused require() to it in production. ' +
          'Please add it to the `importSideEffects` list in `scripts/rollup/modules.js`.'
      );
    }
    // Don't warn. We will remove side effectless require() in a later pass.
    return;
  }

  if (warning.code === 'CIRCULAR_DEPENDENCY') {
    // Ignored
  } else if (typeof warning.code === 'string') {
    // This is a warning coming from Rollup itself.
    // These tend to be important (e.g. clashes in namespaced exports)
    // so we'll fail the build on any of them.
    console.error();
    console.error(warning.message || warning);
    console.error();
    process.exit(1);
  } else {
    // The warning is from one of the plugins.
    // Maybe it's not important, so just print it.
    console.warn(warning.message || warning);
  }
}

function handleRollupError(error) {
  loggedErrors.add(error);
  if (!error.code) {
    console.error(error);
    return;
  }
  console.error(
    `\x1b[31m-- ${error.code}${error.plugin ? ` (${error.plugin})` : ''} --`
  );
  console.error(error.stack);
  if (error.loc && error.loc.file) {
    const {file, line, column} = error.loc;
    // This looks like an error from Rollup, e.g. missing export.
    // We'll use the accurate line numbers provided by Rollup but
    // use Babel code frame because it looks nicer.
    const rawLines = fs.readFileSync(file, 'utf-8');
    // column + 1 is required due to rollup counting column start position from 0
    // whereas babel-code-frame counts from 1
    const frame = getCodeFrame()(rawLines, line, column + 1, {
      highlightCode: true,
    });
    console.error(frame);
  } else if (error.codeFrame) {
    // This looks like an error from a plugin (e.g. Babel).
    // In this case we'll resort to displaying the provided code frame
    // because we can't be sure the reported location is accurate.
    console.error(error.codeFrame);
  }
}

// Most of the time, a build waits for Closure, which is another process. CI splits the
// bundles by how long each one takes, so there they have to run one at a time.
const CONCURRENT_BUNDLES = process.env.CI
  ? 1
  : IS_FAST_BUILD
    ? Math.max(4, os.cpus().length)
    : 4;

function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Fast-path Rolldown builder for IS_FAST_BUILD that shares ONE parsed/tree-shaken
// module graph across multiple compatible bundle types (e.g. NODE_PROD + ESM_PROD)
// and evaluates external / moduleSideEffects natively in Rust (zero N-API crossings).
async function createFastBundleGroup(bundle, bundleTypes) {
  const {rolldown} = await getRolldown();
  const primaryType = bundleTypes[0];
  const isProduction = isProductionBundleType(primaryType);
  const isProfiling = isProfilingBundleType(primaryType);
  const packageName = Packaging.getPackageName(bundle.entry);
  const resolvedEntry = resolveEntryFork(
    require.resolve(bundle.entry),
    !isProduction
  );

  const peerGlobals = Modules.getPeerGlobals(bundle.externals, primaryType);
  const deps = Modules.getDependencies(primaryType, bundle.entry);
  const externals = [...Object.keys(peerGlobals), ...deps];
  const externalMatchers = externals.map(
    pkg => new RegExp(`^${escapeRegExp(pkg)}(?:/|$)`)
  );

  const importSideEffects = Modules.getImportSideEffects();
  const pureExternalModules = Object.keys(importSideEffects).filter(
    module => !importSideEffects[module]
  );
  const moduleSideEffects =
    pureExternalModules.length > 0
      ? [
          {
            test: new RegExp(
              `^(?:${pureExternalModules.map(escapeRegExp).join('|')})$`
            ),
            external: true,
            sideEffects: false,
          },
          {test: /.*/, sideEffects: true},
        ]
      : true;

  const forks = Modules.getForks(
    primaryType,
    bundle.entry,
    bundle.moduleType,
    bundle
  );
  const useRustFast = !isWatchMode && !bundle.babel && fastStrip.isAvailable();

  const plugins = [
    dynamicImports(),
    {
      name: 'external-require-calls',
      resolveId: {
        filter: {id: /^[^./]/},
        handler(id, importer, {kind}) {
          return kind === 'require-call' ? {id, external: true} : null;
        },
      },
    },
    useForks(forks, true),
    {
      name: 'experimental-feature-flags',
      resolveId: {
        filter: {id: /^ReactFeatureFlagsDynamic$/},
        handler(id) {
          return id === 'ReactFeatureFlagsDynamic'
            ? resolveDynamicFeatureFlags()
            : null;
        },
      },
    },
    forbidFBJSImports(true),
    resolveOwnPackages(true),
    useRustFast
      ? fastStrip.createFastTransformPlugin({
          minifyErrorCodes:
            isProduction && bundle.minifyWithProdErrorCodes !== false,
        })
      : cachedTransforms(
          {
            isProduction,
            isProfiling,
            __EXPERIMENTAL__,
            minifyWithProdErrorCodes: bundle.minifyWithProdErrorCodes,
            updateBabelOptions: String(bundle.babel),
          },
          () =>
            getPlugins(
              bundle.entry,
              bundle.babel,
              getFilename(bundle, primaryType),
              packageName,
              primaryType,
              bundle.global,
              bundle.moduleType,
              pureExternalModules,
              bundle
            )
        ),
    bundle.entry.includes('server-external-runtime') && externalRuntime(),
  ].filter(Boolean);

  const define = useRustFast
    ? {
        __DEV__: isProduction ? 'false' : 'true',
        __PROFILE__: isProfiling || !isProduction ? 'true' : 'false',
        'process.env.NODE_ENV': isProduction ? '"production"' : '"development"',
        __EXPERIMENTAL__: String(__EXPERIMENTAL__),
      }
    : undefined;

  const result = await rolldown({
    input: resolvedEntry,
    treeshake: {
      moduleSideEffects,
      propertyReadSideEffects: false,
    },
    external: externalMatchers,
    onwarn: handleRollupWarning,
    plugins,
    ...(define ? {transform: {define}} : null),
    checks: {preferBuiltinFeature: false, bundlerTimings: false},
    optimization: {inlineConst: false},
  });

  try {
    await Promise.all(
      bundleTypes.map(async bundleType => {
        const filename = getFilename(bundle, bundleType);
        const format = getFormat(bundleType);
        const mainOutputPath = Packaging.getBundleOutputPath(
          bundle,
          bundleType,
          filename,
          packageName
        );
        const outputPlugins = [
          {
            name: 'top-level-definitions',
            renderChunk(source) {
              return Wrappers.wrapWithTopLevelDefinitions(
                source,
                bundleType,
                bundle.global,
                filename,
                bundle.moduleType,
                bundle.wrapWithModuleBoundaries
              );
            },
          },
          isBundleOfESModules(bundle, bundleType) && {
            name: 'exports-of-es-modules',
            renderChunk(source) {
              return addExports(source, bundle.entry);
            },
          },
          {
            name: 'license-and-signature-header',
            renderChunk(source) {
              return Wrappers.wrapWithLicenseHeader(
                source,
                bundleType,
                bundle.global,
                filename,
                bundle.moduleType
              );
            },
          },
        ].filter(Boolean);

        await result.write({
          file: mainOutputPath,
          format,
          esModule: false,
          exports: 'auto',
          externalLiveBindings: false,
          comments: {legal: true, annotation: true, jsdoc: false},
          plugins: outputPlugins,
        });
        if (isBundleOfESModules(bundle, bundleType)) {
          writeESModuleEntries(mainOutputPath, bundle.entry);
        }
      })
    );
  } finally {
    await result.close();
  }
}

async function buildEverything() {
  let bundles = [];
  // eslint-disable-next-line no-for-of-loops/no-for-of-loops
  for (const bundle of Bundles.bundles) {
    bundles.push(
      [bundle, NODE_ES2015],
      [bundle, ESM_DEV],
      [bundle, ESM_PROD],
      [bundle, NODE_DEV],
      [bundle, NODE_PROD],
      [bundle, NODE_PROFILING],
      [bundle, BUN_DEV],
      [bundle, BUN_PROD],
      [bundle, RN_OSS_DEV],
      [bundle, RN_OSS_PROD],
      [bundle, RN_OSS_PROFILING],
      [bundle, BROWSER_SCRIPT]
    );
  }

  bundles = bundles.filter(([bundle, bundleType]) => {
    return !shouldSkipBundle(bundle, bundleType);
  });

  const requestedPackages =
    requestedBundleNames.length > 0
      ? new Set(
          bundles.map(([bundle]) => {
            const pkg = Packaging.getPackageName(bundle.entry);
            return bundle.entry.includes('server') ? `${pkg}-server` : pkg;
          })
        )
      : null;
  if (requestedPackages !== null) {
    // Ensure base package names (e.g. react-dom) are always present alongside server hint.
    for (let i = 0; i < bundles.length; i++) {
      requestedPackages.add(Packaging.getPackageName(bundles[i][0].entry));
    }
  }

  // Start Rust pre-strip and Rolldown ESM import in parallel with cleaning build/.
  const warmUpPromise =
    !isWatchMode && fastStrip.isAvailable()
      ? fastStrip.warmUp({
          stripUseStrict: IS_FAST_BUILD,
          includeErrorCodes: IS_FAST_BUILD,
          packageNames: requestedPackages,
        })
      : Promise.resolve();
  if (IS_FAST_BUILD) {
    getRolldown();
  }
  if (!argv['unsafe-partial']) {
    if (IS_FAST_BUILD) {
      fs.rmSync('build', {recursive: true, force: true});
    } else {
      await asyncRimRaf('build');
    }
  }
  await warmUpPromise;

  // Prefixed with the channel because feature-flag forks change the cost of
  // some heavy bundles.
  const shardKeyOf = ([bundle, bundleType]) =>
    process.env.RELEASE_CHANNEL +
    '/' +
    getFilename(bundle, bundleType) +
    ' (' +
    bundleType.toLowerCase() +
    ')';

  if (process.env.CI_TOTAL && process.env.CI_INDEX) {
    const nodeTotal = parseInt(process.env.CI_TOTAL, 10);
    const nodeIndex = parseInt(process.env.CI_INDEX, 10);
    bundles = selectShard(bundles, shardKeyOf, nodeTotal, nodeIndex);
  }

  const shardTimings = [];
  if (IS_FAST_BUILD && !isWatchMode && fastStrip.isAvailable()) {
    // Group (bundle, bundleType) pairs that share identical Rolldown inputs/forks/externals
    // (e.g. NODE_PROD + ESM_PROD) so Rolldown parses & tree-shakes the module graph ONCE.
    const groups = new Map();
    const standalone = [];
    for (let i = 0; i < bundles.length; i++) {
      const [bundle, bundleType] = bundles[i];
      if (bundle.babel) {
        standalone.push([bundle, bundleType]);
        continue;
      }
      const isProduction = isProductionBundleType(bundleType);
      const isProfiling = isProfilingBundleType(bundleType);
      const forks = Modules.getForks(
        bundleType,
        bundle.entry,
        bundle.moduleType,
        bundle
      );
      const peerGlobals = Modules.getPeerGlobals(bundle.externals, bundleType);
      const deps = Modules.getDependencies(bundleType, bundle.entry);
      const key = JSON.stringify([
        bundle.entry,
        isProduction,
        isProfiling,
        forks,
        Object.keys(peerGlobals),
        deps,
      ]);
      let group = groups.get(key);
      if (group === undefined) {
        group = {bundle, bundleTypes: []};
        groups.set(key, group);
      }
      group.bundleTypes.push(bundleType);
    }
    const work = [
      ...Array.from(groups.values()).map(
        g => () => createFastBundleGroup(g.bundle, g.bundleTypes)
      ),
      ...standalone.map(
        ([bundle, bundleType]) =>
          () =>
            createBundle(bundle, bundleType)
      ),
    ];
    let next = 0;
    await Promise.all(
      Array.from(
        {length: Math.min(CONCURRENT_BUNDLES, Math.max(1, work.length))},
        async () => {
          while (next < work.length) {
            await work[next++]();
          }
        }
      )
    );
  } else {
    const remainingBundles = [...bundles];
    const buildRemainingBundles = async () => {
      while (remainingBundles.length > 0) {
        const [bundle, bundleType] = remainingBundles.shift();
        const start = performance.now();
        await createBundle(bundle, bundleType);
        shardTimings.push({
          key: shardKeyOf([bundle, bundleType]),
          seconds: (performance.now() - start) / 1000,
        });
      }
    };
    await Promise.all(
      Array.from({length: CONCURRENT_BUNDLES}, buildRemainingBundles)
    );
  }
  writeShardTimings(shardTimings);

  await Packaging.copyRNShims();
  await Packaging.prepareNpmPackages();

  if (IS_FAST_BUILD) {
    return;
  }
  const Stats = getStats();
  console.log(Stats.printResults());
  if (!forcePrettyOutput) {
    Stats.saveResults();
  }
}

buildEverything();

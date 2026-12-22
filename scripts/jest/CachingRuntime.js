'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const {default: Runtime} = require('jest-runtime');

// These are for all test files that this process runs.
const transformedFiles = new Map();
const linksOfResolvers = new WeakMap();

// Packages that only have functions and classes. They're large or needed by nearly every
// test, and a test that resets modules would load them again, together with everything
// that they need.
const STATELESS_PACKAGES = new Set([
  'chalk',
  'jsdom',
  'jest-diff',
  'jest-matcher-utils',
]);

/**
 * Most tests call jest.resetModules before each test, and then require React
 * again. Jest also forgets everything it knows about the files then, so it finds,
 * reads and compiles hundreds of them again for each test, although they're the
 * same. That took more time than the tests.
 *
 * This keeps what doesn't change: which file each `require` means, its code, and
 * the function around it that Jest compiles. That function has no state, and
 * calling it again gives a new module, so tests still start with new ones. Only the
 * packages above stay loaded for a whole test file.
 */
class CachingRuntime extends Runtime {
  constructor(...args) {
    super(...args);
    const [, environment, resolver, , , , , globalConfig] = args;
    const {executor, transformCache, fileCache, _resolution: resolution} = this;

    // With --watch, a file can change before the next test file runs.
    this.isWatching =
      !globalConfig || globalConfig.watch || globalConfig.watchAll;
    this.compiledModules = new Map();
    this.files = new Map();
    this.statelessPackages = new Map();

    const doNothing = () => {};
    this.cachesToClear = [transformCache, fileCache, resolution];
    transformCache.clearForReset = doNothing;
    fileCache.clear = doNothing;
    resolution.clear = doNothing;

    const transform = transformCache.transform.bind(transformCache);
    transformCache.transform = (filename, options) =>
      this.transformOnce(filename, options, transform);

    const compile = executor.compile.bind(executor);
    const parameters = executor.constructInjectedModuleParameters().join();
    executor.compile = (code, filename) =>
      this.compileOnce(code, filename, parameters, environment, compile);

    // Some environments find other files for the same name.
    const conditions = resolution.cjsConditions.join();
    let linksOfConditions = linksOfResolvers.get(resolver);
    if (linksOfConditions === undefined) {
      linksOfConditions = new Map();
      linksOfResolvers.set(resolver, linksOfConditions);
    }
    this.links = linksOfConditions.get(conditions);
    if (this.links === undefined) {
      this.links = new Map();
      linksOfConditions.set(conditions, this.links);
    }
  }

  transformOnce(filename, options, transform) {
    const {transformCache} = this;
    const isInternal = !!(options && options.isInternalModule);
    const key = `${this._config.id}\0${isInternal}\0${filename}`;
    const {mtimeMs, size} = this.isWatching ? fs.statSync(filename) : {};
    let file = transformedFiles.get(key);
    if (file === undefined || file.mtimeMs !== mtimeMs || file.size !== size) {
      const code = transform(filename, options);
      file = {
        mtimeMs,
        size,
        code,
        result: transformCache.transforms.get(filename),
      };
      transformedFiles.set(key, file);
    } else if (!isInternal) {
      transformCache.transforms.set(filename, file.result);
      if (file.result.sourceMapPath) {
        transformCache.sourceMaps.set(filename, file.result.sourceMapPath);
      }
    }
    return file.code;
  }

  compileOnce(code, filename, parameters, environment, compile) {
    const module = this.compiledModules.get(filename);
    if (module !== undefined && module.code === code) {
      return module.compiled;
    }
    let compiled;
    const context = environment.getVmContext();
    if (context == null || code.includes('import(')) {
      compiled = compile(code, filename);
    } else {
      // V8 only compiles a script once for all test files, but not if it can import
      // others, as with Jest's own way to do this.
      const start = `(function(${parameters}){`;
      try {
        compiled = new vm.Script(start + code + '\n})', {
          filename,
          columnOffset: -start.length,
        }).runInContext(context);
      } catch (error) {
        // This makes the error that Jest expects.
        compiled = compile(code, filename);
      }
    }
    if (compiled !== null) {
      this.compiledModules.set(filename, {code, compiled});
    }
    return compiled;
  }

  // Finds out once which file a name means. Returns null for everything that isn't an
  // ordinary module, and Jest takes care of those.
  getLink(from, name) {
    let links = this.links.get(from);
    if (links === undefined) {
      links = new Map();
      this.links.set(from, links);
    }
    let link = links.get(name);
    if (link === undefined) {
      link = this.createLink(from, name);
      links.set(name, link);
    }
    return link;
  }

  createLink(from, name) {
    const {_resolution: resolution, mockState} = this;
    if (
      name === '@jest/globals' ||
      name === '@jest/expect' ||
      name === 'expect' ||
      mockState.shouldAutoMock ||
      this._config.sandboxInjectedGlobals.length > 0 ||
      resolution.isCoreModule(name) ||
      resolution.getModule(name) ||
      resolution.getCjsMockModule(from, name)
    ) {
      return null;
    }
    let id;
    let filename;
    try {
      filename = resolution.resolveCjs(from, name);
      id = mockState.getCjsModuleId(from, name);
    } catch (error) {
      // It can still be a mock without a file.
      return null;
    }
    if (
      resolution.shouldLoadAsEsm(filename) ||
      !/\.(js|coffee|ts|cjs)$/.test(filename)
    ) {
      return null;
    }
    return {
      id,
      filename,
      folder: path.dirname(filename),
      isStateless: STATELESS_PACKAGES.has(name),
    };
  }

  requireModuleOrMock(from, name) {
    const link = this.testState.isTornDown() ? null : this.getLink(from, name);
    if (link === null) {
      return super.requireModuleOrMock(from, name);
    }
    if (this.mockState.explicitCjsMock.get(link.id) === true) {
      return this._requireMockWithId(from, name, link.id);
    }
    return this.requireLink(link, from, name);
  }

  requireActual(from, name) {
    const link = this.testState.isTornDown() ? null : this.getLink(from, name);
    return link === null
      ? super.requireActual(from, name)
      : this.requireLink(link, from, name);
  }

  requireLink(link, from, name) {
    if (!link.isStateless) {
      return this.runLink(link, from, name);
    }
    const registry = this.registries.getActiveCjsRegistry();
    // Not by name, because packages can bring their own version of another one.
    let kept = this.statelessPackages.get(link.filename);
    if (kept === undefined) {
      const before = new Set(registry.keys());
      const exports = this.runLink(link, from, name);
      kept = {
        exports,
        properties: Object.getOwnPropertyDescriptors(exports),
        modules: [...registry].filter(
          ([filename]) =>
            !before.has(filename) && filename.includes('/node_modules/')
        ),
      };
      this.statelessPackages.set(link.filename, kept);
    }
    kept.modules.forEach(([filename, module]) => {
      if (!registry.has(filename)) {
        registry.set(filename, module);
      }
    });
    // ReactJSDOM.js replaces what's in here, so it needs to be new. Chalk is a function.
    return typeof kept.exports === 'function'
      ? kept.exports
      : Object.defineProperties({}, kept.properties);
  }

  // Does the same as requireModule in CjsLoader and exec in ModuleExecutor.
  runLink({filename, folder}, from, name) {
    const registry = this.registries.getActiveCjsRegistry();
    const existing = registry.get(filename);
    if (existing !== undefined) {
      return existing.exports;
    }
    const file = this.files.get(filename) || this.prepareFile(filename);
    if (file === null) {
      return super.requireModule(from, name);
    }
    const module = {
      children: [],
      exports: {},
      filename,
      id: filename,
      isPreloading: false,
      loaded: false,
      parent: registry.get(from) || null,
      path: folder,
      require: file.require,
    };
    registry.set(filename, module);
    const {executor} = this;
    const previousMock = executor.currentlyExecutingManualMock;
    executor.currentlyExecutingManualMock = filename;
    try {
      file.compiled.call(
        module.exports,
        module,
        module.exports,
        file.require,
        folder,
        filename,
        file.jest
      );
    } catch (error) {
      registry.delete(filename);
      executor.handleExecutionError(error, module);
    } finally {
      executor.currentlyExecutingManualMock = previousMock;
    }
    module.loaded = true;
    return module.exports;
  }

  // Returns what a file needs to run, or null if Jest has to load it.
  prepareFile(filename) {
    let compiled;
    try {
      compiled = this.executor.compile(
        this.transformCache.transform(filename, undefined),
        filename
      );
    } catch (error) {
      // It can be an ES module, or it can't be parsed.
      return null;
    }
    if (compiled === null) {
      return null;
    }
    const file = {
      compiled,
      // This has everything that Jest's `require` has, but is faster to call.
      require: Object.defineProperties(
        name => this.requireModuleOrMock(filename, name),
        Object.getOwnPropertyDescriptors(
          this.requireBuilder.for({filename}, undefined)
        )
      ),
      jest: this.jestGlobals.jestObjectFor(filename),
    };
    this.files.set(filename, file);
    return file;
  }

  teardown() {
    super.teardown();
    this.compiledModules.clear();
    this.files.clear();
    this.statelessPackages.clear();
    this.cachesToClear.forEach(cache => {
      Object.getPrototypeOf(cache).clear.call(cache);
    });
  }
}

module.exports = CachingRuntime;

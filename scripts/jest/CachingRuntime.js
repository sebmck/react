'use strict';

const fs = require('fs');
const {default: Runtime} = require('jest-runtime');

// Transformed files, for all test files that this process runs.
const transformedFiles = new Map();

/**
 * Most tests call jest.resetModules before each test, and then require React
 * again. Jest also forgets everything it knows about the files then, so it finds,
 * reads and compiles hundreds of them again for each test, although they're the
 * same. That took more time than the tests.
 *
 * This keeps what doesn't change: where a module is, its code, and the function
 * around it that Jest compiles. That function has no state, and calling it again
 * gives a new module, so tests still start with new ones.
 */
class CachingRuntime extends Runtime {
  constructor(...args) {
    super(...args);
    const {executor, transformCache, fileCache, _resolution: resolution} = this;
    const configId = this._config.id;

    const doNothing = () => {};
    this.cachesToClear = [transformCache, fileCache, resolution];
    transformCache.clearForReset = doNothing;
    fileCache.clear = doNothing;
    resolution.clear = doNothing;

    const codes = new Map();
    const transform = transformCache.transform;
    transformCache.transform = function (filename, options) {
      const isInternal = !!(options && options.isInternalModule);
      const key = `${configId}\0${isInternal}\0${filename}`;
      let code = codes.get(key);
      if (code !== undefined) {
        return code;
      }
      // With --watch, a file can change before the next test file runs.
      const {mtimeMs, size} = fs.statSync(filename);
      let file = transformedFiles.get(key);
      if (
        file === undefined ||
        file.mtimeMs !== mtimeMs ||
        file.size !== size
      ) {
        code = transform.call(this, filename, options);
        const result = this.transforms.get(filename);
        file = {mtimeMs, size, code, result};
        transformedFiles.set(key, file);
      } else if (!isInternal) {
        this.transforms.set(filename, file.result);
        if (file.result.sourceMapPath) {
          this.sourceMaps.set(filename, file.result.sourceMapPath);
        }
      }
      codes.set(key, file.code);
      return file.code;
    };

    const compiledModules = new Map();
    const compile = executor.compile;
    executor.compile = function (code, filename) {
      const module = compiledModules.get(filename);
      if (module !== undefined && module.code === code) {
        return module.compiled;
      }
      const compiled = compile.call(this, code, filename);
      if (compiled !== null) {
        compiledModules.set(filename, {code, compiled});
      }
      return compiled;
    };
    this.compiledModules = compiledModules;
  }

  teardown() {
    super.teardown();
    this.compiledModules.clear();
    this.cachesToClear.forEach(cache => {
      Object.getPrototypeOf(cache).clear.call(cache);
    });
  }
}

module.exports = CachingRuntime;

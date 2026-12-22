'use strict';

// React's build runs the Java version of Closure Compiler. This is loaded before
// it on a machine without Java, and uses the native version of the same release,
// which is installed next to it on macOS, Linux and Windows.

const {createRequire} = require('module');
const path = require('path');

const requireFromCheckout = createRequire(path.resolve('package.json'));
const NATIVE_PACKAGES = {
  darwin: 'google-closure-compiler-osx',
  linux: 'google-closure-compiler-linux',
  win32: 'google-closure-compiler-windows',
};

const {compiler: Compiler} = requireFromCheckout('google-closure-compiler');
const nativeCompiler = requireFromCheckout(NATIVE_PACKAGES[process.platform]);
const run = Compiler.prototype.run;
Compiler.prototype.run = function (...args) {
  this.JAR_PATH = null;
  this.javaPath = nativeCompiler;
  return run.apply(this, args);
};

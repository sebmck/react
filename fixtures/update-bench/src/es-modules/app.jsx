import React, {Component, StrictMode, useState} from 'react';
import * as ReactNamespace from 'react';
import {flushSync} from 'react-dom';
import {createRoot} from 'react-dom/client';
import {
  c,
  captureAction,
  pauseAction,
  resumeAction,
} from 'react/compiler-runtime';
import * as commonjs from 'commonjs-library';
import * as old from 'old-library';
import * as patching from 'patching-library';
import * as transpiled from 'transpiled-library';
import {React as ReactOfLibrary, useMemoInLibrary} from 'es-module-library';

const Lazy = React.lazy(() => import('./lazy.jsx'));

// What compiled code calls while it renders: directly, from a library that was
// compiled to CommonJS, and through react-compiler-runtime, which reads the last one.
const getCaches = [
  c,
  commonjs.compilerRuntime.c,
  React.__COMPILER_RUNTIME.c,
  commonjs.React.__COMPILER_RUNTIME.c,
];
let caches = null;
const hasSameActionFunctions = Object.entries({
  captureAction,
  pauseAction,
  resumeAction,
}).every(
  ([name, value]) =>
    typeof value === 'function' && commonjs.compilerRuntime[name] === value
);

function Reader() {
  caches = getCaches.map(getCache => getCache(1));
  caches.forEach((cache, i) => (cache[0] = i));
  const [state] = useState('app');
  return (
    <p>
      {state} / {commonjs.useLibrary()} / {useMemoInLibrary()}
    </p>
  );
}

const root = createRoot(document.getElementById('root'));
root.render(
  <StrictMode>
    <commonjs.Context.Provider value="context">
      <Reader />
      <transpiled.LibraryClass />
      <commonjs.Portal to={document.getElementById('portal')}>
        portal
      </commonjs.Portal>
      <React.Suspense fallback="Loading">
        <Lazy />
      </React.Suspense>
    </commonjs.Context.Provider>
  </StrictMode>
);

const isSame = {
  'require() in a library': commonjs.React.useState === useState,
  'transpiled import': transpiled.React.useState === useState,
  'ES module in a library': ReactOfLibrary.useState === useState,
  'default import': React.useState === useState,
  'namespace import': ReactNamespace.useState === useState,
  'class of a library': transpiled.LibraryClass.prototype instanceof Component,
};

// In production, the default import is the module itself. So it can't be changed, and
// that has to be an error instead of something that silently does nothing.
function checkDefaultImport(ReactObject) {
  if (process.env.NODE_ENV !== 'production') {
    ReactObject.createElement('b');
    return patching.types.at(-1) === 'b'
      ? []
      : ["The default import doesn't have a replaced createElement."];
  }
  try {
    ReactObject.createElement = ReactObject.createElement;
  } catch (error) {
    return error instanceof TypeError ? [] : [String(error)];
  }
  return ['The default import can be changed in production.'];
}

window.getResult = () => {
  const problems = Object.keys(isSame)
    .filter(name => !isSame[name])
    .map(name => `Another copy of React: ${name}`);
  if (
    old.existing !== useState ||
    old.missing.some(name => name !== undefined)
  ) {
    problems.push('Names that React removed have to be undefined.');
  }
  // What one library replaces, others see that require() React, too.
  commonjs.React.createElement('a');
  if (patching.types.at(-1) !== 'a') {
    problems.push("A replaced createElement isn't used.");
  }
  problems.push(...checkDefaultImport(React));
  if (
    ['default', '__esModule', 'createFactory'].some(
      name => name in commonjs.React
    )
  ) {
    problems.push("require('react') has names that it doesn't have in Node.");
  }
  if (
    !hasSameActionFunctions ||
    JSON.stringify(caches) !== '[[0],[1],[2],[3]]'
  ) {
    problems.push(`The compiler runtime is wrong: ${JSON.stringify(caches)}`);
  }
  // This only works if react-dom and react-dom/client know each other.
  flushSync(() => root.render(<Reader />));
  const updated = document.getElementById('root').innerHTML;
  return {
    updated,
    problems,
    loaded: globalThis.loadedReactFiles,
  };
};

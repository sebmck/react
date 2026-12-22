import React, {Component, StrictMode, useState} from 'react';
import * as ReactNamespace from 'react';
import {flushSync} from 'react-dom';
import {createRoot} from 'react-dom/client';
import * as commonjs from 'commonjs-library';
import * as transpiled from 'transpiled-library';
import {React as ReactOfLibrary, useMemoInLibrary} from 'es-module-library';

const Lazy = React.lazy(() => import('./lazy.jsx'));

function Reader() {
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

window.getResult = () => {
  // This only works if react-dom and react-dom/client know each other.
  flushSync(() => root.render(<Reader />));
  const updated = document.getElementById('root').innerHTML;
  return {
    updated,
    different: Object.keys(isSame).filter(name => !isSame[name]),
    loaded: globalThis.loadedReactFiles,
  };
};

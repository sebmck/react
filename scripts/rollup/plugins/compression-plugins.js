'use strict';

// These rewrite the ES modules for apps so that gzip and Brotli make them smaller.
// They don't change what the code does or how fast it is.

const path = require('path');
const {parse} = require('@babel/parser');

// gzip only finds repeated code in the last 32 KB, and react-dom/client is much
// larger than that. So this keeps code together that looks alike: everything that
// walks the tree, in the order in which an update gets there, and everything that's
// about the DOM. Without it, modules are in the order in which they import each
// other. A file that's missing here only makes the result a little larger.
const RECONCILER_ORDER = [
  'ReactFiberHooks',
  'ReactFiberRootScheduler',
  'ReactFiberLane',
  'ReactFiberWorkLoop',
  'ReactFiberPausedRender',
  'ReactFiberDirectUpdates',
  'ReactFiberThrow',
  'ReactFiberEarlyRender',
  'ReactFiberPermanentTree',
  'ReactChildFiber',
  'ReactFiberDirectChildren',
  'ReactFiberPlainElements',
  'ReactFiberBeginWork',
  'ReactFiberUnwindWork',
  'ReactFiberCompleteWork',
  'ReactFiberCommitHostEffects',
  'ReactFiberCommitEffects',
  'ReactFiberCommitViewTransitions',
  'ReactFiberCommitWork',
];
const DOM_ORDER = ['ReactFiberConfigDOM', 'ReactDOMComponent'];

function getPlace(file) {
  const name = path.basename(file, '.js');
  const placeInReconciler = RECONCILER_ORDER.indexOf(name);
  if (placeInReconciler !== -1) {
    return 1 + placeInReconciler;
  }
  if (!/[\\/]react-dom(-bindings)?[\\/]/.test(file)) {
    return 0;
  }
  const placeInDOM = DOM_ORDER.indexOf(name);
  return (
    1 +
    RECONCILER_ORDER.length +
    (placeInDOM === -1 ? DOM_ORDER.length : placeInDOM)
  );
}

// Moves the functions of each module next to those of similar ones. Everything that
// runs when the file is loaded stays in the same order.
function groupFunctions() {
  return {
    name: 'group-functions',
    renderChunk(code, chunk) {
      const places = new Map();
      for (const [file, {code: moduleCode}] of Object.entries(chunk.modules)) {
        for (const node of parse(moduleCode ?? '', {sourceType: 'module'})
          .program.body) {
          if (node.type === 'FunctionDeclaration') {
            places.set(node.id.name, getPlace(file));
          }
        }
      }
      const functions = [];
      let imports = '';
      let rest = '';
      let end = 0;
      for (const node of parse(code, {sourceType: 'module'}).program.body) {
        // Includes the comments before it, because some are for bundlers.
        const text = code.slice(end, node.end);
        end = node.end;
        if (node.type === 'FunctionDeclaration') {
          functions.push({place: places.get(node.id.name) ?? 0, text});
        } else if (node.type === 'ImportDeclaration') {
          imports += text;
        } else {
          rest += text;
        }
      }
      functions.sort((a, b) => a.place - b.place);
      return {
        code:
          imports +
          functions.map(({text}) => text).join('') +
          rest +
          code.slice(end),
      };
    },
  };
}

// Closure leaves out some things that other minifiers do, and not every bundler
// uses a good one.
function simplify() {
  return {
    name: 'simplify',
    async renderChunk(code, chunk) {
      const {minify} = await import('rolldown/utils');
      const result = await minify(chunk.fileName, code, {
        module: true,
        compress: {target: 'es2015'},
        mangle: false,
        codegen: {removeWhitespace: false},
      });
      if (result.errors.length > 0) {
        throw new Error(result.errors.map(String).join('\n'));
      }
      return {code: result.code};
    },
  };
}

module.exports = {groupFunctions, simplify};

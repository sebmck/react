'use strict';

/* eslint-disable no-for-of-loops/no-for-of-loops */

// Normally V8 checks a function's syntax while the file loads and compiles it
// on the main thread at the first call. Parentheses around a function expression
// let V8 compile it on a background thread while the file loads. Limit this
// to functions used during startup because compiling more delays the script.
//
// Minifiers have to preserve those parentheses. Oxc does, which Vite 8 uses,
// and esbuild since 0.25.9. Terser and SWC remove them.
//
// fixtures/update-bench/start-functions.js makes the list. As long as it's empty, this
// doesn't change anything.

const {parse} = require('@babel/parser');
const START_FUNCTIONS = new Set(
  require(process.env.START_FUNCTIONS || '../startFunctions.json').start
);

function isStartFunction(node) {
  return (
    node.type === 'FunctionDeclaration' && START_FUNCTIONS.has(node.id.name)
  );
}

// Has to run last, because Prettier also removes the parentheses.
function compileStartFunctionsEarly() {
  return {
    name: 'compile-start-functions-early',
    renderChunk(code) {
      if (START_FUNCTIONS.size === 0) {
        return null;
      }
      let imports = '';
      let functions = '';
      let rest = '';
      let end = 0;
      for (const node of parse(code, {sourceType: 'module'}).program.body) {
        const before = code.slice(end, node.start);
        const text = code.slice(node.start, node.end);
        end = node.end;
        if (node.type === 'ImportDeclaration') {
          imports += before + text;
        } else if (node.type === 'FunctionDeclaration') {
          // Keep the declarations of the other functions. Turning all of them
          // into assignments costs time when Firefox evaluates the module.
          if (!isStartFunction(node)) {
            functions += before + text;
            continue;
          }
          const {id, async, generator} = node;
          const value =
            `${async ? 'async ' : ''}function${generator ? '*' : ''} ` +
            code.slice(id.end, node.end);
          functions += before + `var ${id.name} = (${value});`;
        } else {
          rest += before + text;
        }
      }
      // Unlike a declaration, this only has a value once it ran. So these come before
      // everything else that runs when the file is loaded.
      return {code: imports + functions + rest + code.slice(end)};
    },
  };
}

module.exports = {compileStartFunctionsEarly, isStartFunction};

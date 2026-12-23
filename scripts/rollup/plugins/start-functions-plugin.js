'use strict';

/* eslint-disable no-for-of-loops/no-for-of-loops */

// Lets browsers compile the functions of an ES module right away that run when a page
// opens, and in its first updates. Normally, they only check the syntax of a function while
// a file loads, and compile it when it's first called, which blocks the page. With
// parentheses around a function, V8 compiles it while the file loads, on another thread,
// and keeps the result for the next visit.
//
// They only mean that around a function expression, and minifiers have to leave them
// there. Oxc does, which Vite 8 uses, and esbuild since 0.25.9. Terser and SWC remove them,
// so apps with webpack or Next.js are as fast as without them.
//
// fixtures/update-bench/start-functions.js makes the list. As long as it's empty, this
// doesn't change anything.

const {parse} = require('@babel/parser');
const START_FUNCTIONS = new Set(
  require(process.env.START_FUNCTIONS || '../startFunctions.json').start
);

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
          const {id, async, generator} = node;
          const value =
            `${async ? 'async ' : ''}function${generator ? '*' : ''} ` +
            code.slice(id.end, node.end);
          // The others become expressions too. Having both kinds is larger once it's
          // compressed with Terser, by 0.4 KB.
          functions +=
            before +
            `var ${id.name} = ` +
            (START_FUNCTIONS.has(id.name) ? `(${value});` : `${value};`);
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

module.exports = {compileStartFunctionsEarly};

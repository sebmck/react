'use strict';

/* eslint-disable no-for-of-loops/no-for-of-loops */

// Group similar code in the ES modules for gzip and Brotli. Keep the
// initializers that run on startup cheap to compile and execute.

const path = require('path');
const {parse} = require('@babel/parser');
const traverse = require('@babel/traverse').default;

// gzip only finds repeated code in the last 32 KB, and react-dom/client is much
// larger than that. So this keeps code together that looks alike: everything that
// walks the tree, in the order in which an update gets there, and everything that's
// about the DOM. Without it, modules are in the order in which they import each
// other. A file that's missing here only makes the result a little larger.
const RECONCILER_ORDER = [
  'ReactFiberHooks',
  'ReactFiberHiddenContext',
  'ReactFiberConcurrentUpdates',
  'ReactFiberRootScheduler',
  'ReactFiberAsyncAction',
  'ReactFiberLane',
  'ReactFiberWorkLoop',
  'ReactFiberNewContext',
  'ReactFiberPausedRender',
  'ReactFiberSuspenseComponent',
  'ReactFiberThrow',
  'ReactFiberPermanentTree',
  'ReactChildFiber',
  'ReactFiberHostUpdate',
  'ReactFiberBeginWork',
  'ReactFiberStoreSnapshot',
  'ReactFiber',
  'ReactFiberUnwindWork',
  'ReactFiberCompleteWork',
  'ReactFiberHostParents',
  'ReactFiberFragmentInstance',
  'ReactFiberClassComponent',
  'ReactFiberCommitHostEffects',
  'ReactFiberCommitEffects',
  'ReactFiberHydrationContext',
  'ReactFiberCommitViewTransitions',
  'ReactFiberCommitWork',
  'ReactFiberHostContext',
];
const DOM_ORDER = [
  'ReactFiberConfigDOM',
  'CSSPropertyOperations',
  'ReactDOMSrcObject',
  'ReactDOMChangedOutside',
  'ReactDOMLateCustomElements',
  'DOMPropertyOperations',
  'ReactDOMComponentTree',
  'isCustomElement',
  'joinTitleChildren',
  'ReactDOMComponent',
];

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

// Finds the variables of a function and what to replace to declare them all at its
// start.
function moveDeclarations(functionPath, code, edits) {
  const {node} = functionPath;
  if (node.body.type !== 'BlockStatement') {
    return;
  }
  const uses = new Map();
  const variables = new Set();
  functionPath.traverse({
    Identifier({node: {name}}) {
      uses.set(name, (uses.get(name) ?? 0) + 1);
    },
  });
  functionPath.traverse({
    Function(innerFunctionPath) {
      innerFunctionPath.skip();
    },
    VariableDeclaration({node: declaration, parentPath}) {
      if (declaration.kind !== 'var') {
        // The compressor puts a function that's only called once into its call, as a
        // block with `let`. That only exists in there, so it has to stay.
        return;
      }
      let position = declaration.start;
      let isFirst = true;
      for (const {id, init, start, end} of declaration.declarations) {
        variables.add(id.name);
        const isLoopVariable =
          parentPath.isForXStatement() && parentPath.node.left === declaration;
        if (init !== null || isLoopVariable) {
          edits.push({start: position, end: start, text: isFirst ? '' : ', '});
          position = end;
          isFirst = false;
        }
      }
      const lastEnd = declaration.declarations.at(-1).end;
      edits.push({start: position, end: lastEnd, text: ''});
    },
  });
  for (const {name} of node.params) {
    variables.delete(name);
  }
  if (variables.size > 0) {
    // Minifiers give out names in this order, so the variable that's used the most
    // has the same name in most functions.
    const names = Array.from(variables).sort(
      (a, b) => uses.get(b) - uses.get(a)
    );
    const start = node.body.start + 1;
    edits.push({start, end: start, text: `var ${names.join(', ')};`});
  }
}

// The DOM client repeats these values thousands of times. Bundlers shorten
// the bindings, but with const they tend to substitute the literals back.
function shareLiterals(ast, edits) {
  const names = new Set();
  const nulls = [];
  const undefineds = [];
  const falseValues = [];
  const trueValues = [];
  const strings = new Map();
  traverse(ast, {
    Identifier({node}) {
      names.add(node.name);
    },
    NullLiteral({node, parent}) {
      // Deleting a bare identifier is a syntax error in a module.
      if (parent.operator !== 'delete') {
        nulls.push(node);
      }
    },
    UnaryExpression({node, parent}) {
      if (
        parent.operator === 'delete' ||
        node.argument.type !== 'NumericLiteral'
      ) {
        return;
      }
      const value = node.argument.value;
      if (node.operator === 'void' && value === 0) {
        undefineds.push(node);
      } else if (node.operator === '!' && value === 0) {
        trueValues.push(node);
      } else if (node.operator === '!' && value === 1) {
        falseValues.push(node);
      }
    },
    StringLiteral({node, parent}) {
      // Only replace operands of comparisons. Keys, module specifiers
      // and switch labels should stay literal.
      const value = node.value;
      if (
        value.length < 4 ||
        parent.type !== 'BinaryExpression' ||
        !['===', '!==', '==', '!='].includes(parent.operator)
      ) {
        return;
      }
      let uses = strings.get(value);
      if (uses === undefined) {
        uses = [];
        strings.set(value, uses);
      }
      uses.push(node);
    },
  });
  function share(nodes, name, value) {
    if (nodes.length === 0 || names.has(name)) {
      return;
    }
    edits.push({start: 0, end: 0, text: `var ${name} = ${value};\n`});
    // Quotes and ! can touch the preceding keyword, and void(0)
    // can touch the following one.
    const prefix = value === 'null' || value === 'void 0' ? '' : ' ';
    const text = prefix + name + ' ';
    for (const {start, end} of nodes) {
      edits.push({start, end, text});
    }
  }
  share(nulls, 'nil', 'null');
  share(undefineds, 'undef', 'void 0');
  share(falseValues, 'no', '!1');
  share(trueValues, 'yes', '!0');
  // Rare strings cost more to declare than they save after compression.
  let index = 0;
  for (const [value, uses] of strings) {
    if (uses.length >= 20) {
      share(uses, 's$' + index++, JSON.stringify(value));
    }
  }
}

function compressVariables(isDOMClient, splitDOMClient) {
  // A shared binding in the client would keep otherwise independent
  // functions from moving to the helpers module.
  if (isDOMClient && splitDOMClient) {
    return null;
  }
  return {
    name: 'compress-variables',
    renderChunk(code) {
      const ast = parse(code, {sourceType: 'module'});
      const edits = [];
      if (isDOMClient) {
        // Keep local initializers in place. Hoisting their declarations
        // makes the parser read many names twice on startup.
        shareLiterals(ast, edits);
      } else {
        traverse(ast, {
          Function(functionPath) {
            moveDeclarations(functionPath, code, edits);
          },
        });
      }
      edits.sort((a, b) => a.start - b.start || a.end - b.end);
      let result = '';
      let position = 0;
      for (const {start, end, text} of edits) {
        result += code.slice(position, start) + text;
        position = end;
      }
      return {code: result + code.slice(position)};
    },
  };
}

module.exports = {groupFunctions, simplify, compressVariables};

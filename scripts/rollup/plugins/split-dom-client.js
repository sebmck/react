/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */
'use strict';

/* eslint-disable no-for-of-loops/no-for-of-loops */

const {parse} = require('@babel/parser');
const traverse = require('@babel/traverse').default;

// compileStartFunctionsEarly puts these before the first initializer that
// can call them. Moving a later assignment could change what a call sees.
function isEarlyDefinition(node) {
  if (node.type !== 'VariableDeclaration') {
    return false;
  }
  return node.declarations.every(
    ({id, init}) =>
      id.type === 'Identifier' &&
      ((node.kind === 'var' &&
        init?.type === 'FunctionExpression' &&
        init.extra?.parenthesized) ||
        (node.kind === 'const' && init?.type === 'StringLiteral'))
  );
}

// Only extract declarations that can live in a module with no imports.
// This keeps state and side effects together, with no cycle between files.
function splitDOMClient(code, specifier) {
  const ast = parse(code, {sourceType: 'module'});
  const kept = new Set();
  const dependents = new Map();
  let early = true;
  for (const node of ast.program.body) {
    dependents.set(node, new Set());
    if (node.type === 'FunctionDeclaration') {
      continue;
    }
    if (early && isEarlyDefinition(node)) {
      continue;
    }
    if (node.type !== 'ImportDeclaration') {
      early = false;
    }
    kept.add(node);
  }

  const declarations = new Map();
  let canSplit = true;
  traverse(ast, {
    Program(program) {
      function statement(path) {
        return path.find(parent => parent.parentPath === program).node;
      }
      for (const [name, binding] of Object.entries(program.scope.bindings)) {
        const node = statement(binding.path);
        declarations.set(name, node);
        if (!binding.constant) {
          kept.add(node);
        }
        const uses = dependents.get(node);
        for (const path of binding.referencePaths) {
          uses.add(statement(path));
        }
        for (const path of binding.constantViolations) {
          uses.add(statement(path));
        }
      }
    },
    // Dynamic references aren't in the dependency graph, and moving
    // import.meta would change which module it describes.
    CallExpression(path) {
      if (path.get('callee').isIdentifier({name: 'eval'})) {
        canSplit = false;
        path.stop();
      }
    },
    MetaProperty(path) {
      if (path.node.meta.name === 'import') {
        canSplit = false;
        path.stop();
      }
    },
  });
  if (!canSplit) {
    return null;
  }

  // Set iteration visits the newly added statements too. A function that
  // calls another one that needs renderer state also needs to stay.
  for (const node of kept) {
    for (const user of dependents.get(node)) {
      kept.add(user);
    }
  }
  const names = [];
  for (const [name, node] of declarations) {
    if (!kept.has(node)) {
      for (const user of dependents.get(node)) {
        if (kept.has(user)) {
          names.push(name);
          break;
        }
      }
    }
  }
  if (names.length === 0) {
    return null;
  }

  // Preserve the license and the exact function text, including the
  // parentheses that let V8 compile startup functions in the background.
  let end = ast.program.body[0].start;
  let client = code.slice(0, end);
  let helpers = client;
  for (const node of ast.program.body) {
    const text = code.slice(end, node.end);
    if (kept.has(node)) {
      client += text;
    } else {
      helpers += text;
    }
    end = node.end;
  }
  return {
    client:
      client +
      code.slice(end) +
      `\nimport { ${names.join(', ')} } from ${JSON.stringify(specifier)};\n`,
    helpers: helpers + `\nexport { ${names.join(', ')} };\n`,
  };
}

module.exports = {splitDOMClient};

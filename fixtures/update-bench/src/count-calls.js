'use strict';

// Loads a build with a counter in each function, branch and loop. The same steps
// always give the same numbers, so one run is enough to compare two builds.
//
// Calls alone aren't enough, because Closure puts the code of some functions into those
// that call them, and picks others in each build. So this also counts operations, like
// reading a property and comparing, which are the same then.

const fs = require('fs');
const path = require('path');
const esbuild = require('esbuild');
// This comes from the root of the repository.
const babel = require('@babel/core');
const {getLoadedFiles} = require('./loaded-files');

const BRANCHES = new Set([
  'IfStatement',
  'ForStatement',
  'ForInStatement',
  'ForOfStatement',
  'WhileStatement',
  'DoWhileStatement',
  'SwitchStatement',
  'TryStatement',
  'LabeledStatement',
]);
// Calls aren't here, because they'd make a function that's put into another one look
// like less work.
const OPERATIONS = new Set([
  'MemberExpression',
  'OptionalMemberExpression',
  'BinaryExpression',
  'UnaryExpression',
  'UpdateExpression',
  'AssignmentExpression',
  'LogicalExpression',
  'ConditionalExpression',
  'NewExpression',
  'ObjectExpression',
  'ArrayExpression',
  'ObjectProperty',
]);

async function loadCountedVersion(name, folder) {
  const functions = [];
  const blocks = [];
  const result = await esbuild.build({
    stdin: {
      contents: `module.exports = {
        React: require('react'),
        ReactDOM: require('react-dom'),
        ReactDOMClient: require('react-dom/client'),
        Scheduler: require('scheduler'),
      };`,
      resolveDir: folder,
    },
    alias: {
      react: path.join(folder, 'react'),
      'react-dom': path.join(folder, 'react-dom'),
      scheduler: path.join(folder, 'scheduler/unstable_mock.js'),
    },
    define: {'process.env.NODE_ENV': '"production"'},
    bundle: true,
    write: false,
    metafile: true,
    format: 'iife',
    globalName: 'version',
    plugins: [
      {
        name: 'counters',
        setup(build) {
          // Not the Scheduler, because it's a mock.
          const filter = /[\\/]cjs[\\/]react.*\.production\.js$/;
          build.onLoad({filter}, ({path: file}) => ({
            contents: addCounters(file, functions, blocks),
          }));
        },
      },
    ],
  });
  if (functions.length === 0) {
    throw new Error(`There's no production build in ${folder}`);
  }
  const code = result.outputFiles[0].text + '\nreturn version;';
  const calls = new Uint32Array(functions.length);
  const runs = new Uint32Array(blocks.length);
  const create = new Function('__calls', '__blocks', code);
  const reset = () => {
    calls.fill(0);
    runs.fill(0);
  };
  return {
    name,
    folder,
    files: getLoadedFiles(result.metafile, folder),
    createReact: () => create(calls, runs),
    reset,
    // The calls and operations of each function, by name. Those with the same name are
    // added up.
    take() {
      const counts = {};
      const total = {calls: 0, operations: 0};
      const add = (owner, key, count) => {
        const own = (counts[functions[owner]] ??= {calls: 0, operations: 0});
        own[key] += count;
        total[key] += count;
      };
      calls.forEach((count, i) => count > 0 && add(i, 'calls', count));
      runs.forEach((count, i) => {
        const {owner, size} = blocks[i];
        if (count > 0) {
          add(owner, 'operations', count * size);
        }
      });
      reset();
      return {...total, counts};
    },
  };
}

// Puts a counter at the start of each function and each block that doesn't always run
// after the code before it. `blocks` gets how many operations are in each.
function addCounters(file, functions, blocks) {
  const {types: t} = babel;
  const ast = babel.parseSync(fs.readFileSync(file, 'utf8'), {
    babelrc: false,
    configFile: false,
  });
  const count = (list, i) =>
    t.updateExpression(
      '++',
      t.memberExpression(t.identifier(list), t.numericLiteral(i), true)
    );
  const createBlock = owner => {
    const index = blocks.length;
    blocks.push({owner, size: 0});
    return {
      owner,
      index,
      statement: () => t.expressionStatement(count('__blocks', index)),
    };
  };

  function visitChildren(node, block) {
    for (const key of t.VISITOR_KEYS[node.type]) {
      const child = node[key];
      if (Array.isArray(child)) {
        child.forEach(item => item && visit(item, block, node));
      } else if (child) {
        visit(child, block, node);
      }
    }
  }
  function visitStatements(statements, firstBlock) {
    const result = [];
    let block = firstBlock;
    let isNew = true;
    for (const statement of statements) {
      if (isNew && block !== null) {
        result.push(block.statement());
      }
      isNew = false;
      visit(statement, block, null);
      result.push(statement);
      // These can return or break, so the rest doesn't always run.
      if (block !== null && BRANCHES.has(statement.type)) {
        block = createBlock(block.owner);
        isNew = true;
      }
    }
    return result;
  }
  const visitBranch = (node, key, {owner}) => {
    if (node[key]) {
      const block = createBlock(owner);
      const child = node[key];
      node[key] = t.blockStatement(
        visitStatements(t.isBlockStatement(child) ? child.body : [child], block)
      );
      return block;
    }
    return null;
  };
  const visitOperand = (node, key, {owner}) => {
    const block = createBlock(owner);
    visit(node[key], block, node);
    node[key] = t.sequenceExpression([
      count('__blocks', block.index),
      node[key],
    ]);
  };
  function visit(node, block, parent) {
    if (t.isFunction(node)) {
      const owner = functions.length;
      functions.push(getFunctionName(node, parent, block, functions));
      const body = createBlock(owner);
      if (!t.isBlockStatement(node.body)) {
        node.body = t.blockStatement([t.returnStatement(node.body)]);
        node.expression = false;
      }
      node.body.body = visitStatements(node.body.body, body);
      node.body.body.unshift(t.expressionStatement(count('__calls', owner)));
      return;
    }
    if (block === null) {
      // Only runs once, when the file is loaded.
      visitChildren(node, null);
      return;
    }
    if (OPERATIONS.has(node.type)) {
      blocks[block.index].size++;
    }
    switch (node.type) {
      case 'BlockStatement':
        node.body = visitStatements(node.body, createBlock(block.owner));
        break;
      case 'IfStatement':
        visit(node.test, block, node);
        visitBranch(node, 'consequent', block);
        visitBranch(node, 'alternate', block);
        break;
      case 'ForStatement':
      case 'WhileStatement':
      case 'DoWhileStatement': {
        if (node.init) {
          visit(node.init, block, node);
        }
        const body = visitBranch(node, 'body', block);
        for (const key of ['test', 'update']) {
          if (node[key]) {
            visit(node[key], body, node);
          }
        }
        break;
      }
      case 'ForInStatement':
      case 'ForOfStatement':
        visit(node.right, block, node);
        visitBranch(node, 'body', block);
        break;
      case 'SwitchCase': {
        if (node.test) {
          visit(node.test, block, node);
        }
        node.consequent = visitStatements(
          node.consequent,
          createBlock(block.owner)
        );
        break;
      }
      case 'LogicalExpression':
        visit(node.left, block, node);
        visitOperand(node, 'right', block);
        break;
      case 'ConditionalExpression':
        visit(node.test, block, node);
        visitOperand(node, 'consequent', block);
        visitOperand(node, 'alternate', block);
        break;
      default:
        visitChildren(node, block);
    }
  }
  visit(ast.program, null, null);
  return babel.transformFromAstSync(ast, undefined, {
    babelrc: false,
    configFile: false,
    compact: false,
  }).code;
}

function getFunctionName(node, parent, block, functions) {
  const own =
    node.id ?? node.key ?? parent?.id ?? parent?.key ?? parent?.left ?? null;
  if (own !== null) {
    // Closure adds numbers, which change with each build.
    return getSource(own).replace(/\$(jscomp\$)?\d+/g, '');
  }
  return block === null
    ? 'a function outside of others'
    : `a function in ${functions[block.owner]}`;
}

function getSource(node) {
  switch (node.type) {
    case 'Identifier':
      return node.name;
    case 'MemberExpression':
      return `${getSource(node.object)}.${getSource(node.property)}`;
    case 'ThisExpression':
      return 'this';
    default:
      return String(node.value ?? node.type);
  }
}

module.exports = {loadCountedVersion};

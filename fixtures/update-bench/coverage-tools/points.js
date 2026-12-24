'use strict';

// Finds each function and each branch of a file, and gives it a name that's the same in the
// production and the development file, as a CommonJS and as an ES module.

const {parse} = require('@babel/parser');
const traverse = require('@babel/traverse').default;
const {findRemovedCode} = require('./removed-code');

const PARSER_OPTIONS = {
  sourceType: 'unambiguous',
  allowReturnOutsideFunction: true,
};
// Bundlers and Babel add these. Closure removes what isn't used.
const HELPERS =
  /^(__copyProps|__export|__toCommonJS|__commonJS|__toESM|__require|__getOwn|_AsyncGenerator|_OverloadYield)/;

const removeSpaces = text => text.replace(/\/\*[^]*?\*\/|\/\/.*|\s+/g, '');

// Such as `useActionState > dispatch`.
function getFunctionName(code, path) {
  const names = [];
  for (
    let current = path.isFunction() ? path : path.getFunctionParent();
    current;
    current = current.getFunctionParent()
  ) {
    const {node, parent} = current;
    names.unshift(
      node.id?.name ??
        (parent.type === 'VariableDeclarator'
          ? parent.id.name
          : parent.type === 'AssignmentExpression'
            ? code.slice(parent.left.start, parent.left.end)
            : parent.type === 'ObjectProperty'
              ? (parent.key.name ?? parent.key.value)
              : (node.key?.name ?? '(anonymous)'))
    );
  }
  // Development files are inside of a function.
  return names.join(' > ').replace(/^\(anonymous\) > /, '') || '(file)';
}

// Numbers those that have the same name otherwise.
function createNumbering() {
  const counts = new Map();
  return name => {
    const count = counts.get(name) ?? 0;
    counts.set(name, count + 1);
    return `${name}|${count}`;
  };
}

function findPoints(code) {
  const ast = parse(code, PARSER_OPTIONS);
  const {isRemoved, alwaysTrue} = findRemovedCode(ast, traverse);
  const getKey = createNumbering();
  const points = [];

  // `node` is what runs, and `decision` what decides about it.
  function add(path, kind, node, decision) {
    const functionName = getFunctionName(code, path);
    const condition = decision
      ? removeSpaces(code.slice(decision.start, decision.end))
      : '';
    points.push({
      key: getKey(`${functionName}|${kind}|${condition}`),
      functionName,
      kind,
      condition,
      node,
      line: path.node.loc.start.line,
      isRemoved:
        HELPERS.test(functionName) ||
        isRemoved(node) ||
        (kind === 'no else' && alwaysTrue.has(path.node)),
    });
  }

  traverse(ast, {
    Function(path) {
      add(path, 'function', path.node.body);
    },
    IfStatement(path) {
      const {test, consequent, alternate} = path.node;
      if (alternate) {
        add(path, 'else', alternate, test);
      } else {
        // This comes first, so that it's behind what closes the `if`.
        add(path, 'no else', path.node, test);
      }
      add(path, 'if', consequent, test);
    },
    ConditionalExpression(path) {
      const {test, consequent, alternate} = path.node;
      add(path, '?', consequent, test);
      add(path, ':', alternate, test);
    },
    LogicalExpression(path) {
      const {operator, left, right} = path.node;
      add(path, operator, right, left);
    },
    SwitchCase(path) {
      add(path, 'case', path.node, path.node.test);
    },
    CatchClause(path) {
      add(path, 'catch', path.node.body);
    },
  });
  return {ast, points};
}

module.exports = {
  PARSER_OPTIONS,
  createNumbering,
  findPoints,
  getFunctionName,
  removeSpaces,
};

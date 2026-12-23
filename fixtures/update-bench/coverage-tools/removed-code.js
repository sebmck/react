'use strict';

// Finds what Closure removes from a build: branches whose condition is a constant in it, such
// as `supportsPersistence`, and functions that only those call. Nothing can reach them, so
// they'd only make the numbers look worse than they are.

const UNKNOWN = null;

function createEvaluator(program) {
  const constants = new Map();
  function evaluate(node) {
    switch (node?.type) {
      case 'BooleanLiteral':
      case 'NumericLiteral':
      case 'StringLiteral':
        return {value: node.value};
      case 'NullLiteral':
        return {value: null};
      case 'Identifier':
        return constants.get(node.name) ?? UNKNOWN;
      case 'UnaryExpression': {
        const argument = evaluate(node.argument);
        return argument !== UNKNOWN && node.operator === '!'
          ? {value: !argument.value}
          : UNKNOWN;
      }
      case 'BinaryExpression': {
        const left = evaluate(node.left);
        const right = evaluate(node.right);
        if (left === UNKNOWN || right === UNKNOWN) {
          return UNKNOWN;
        }
        return node.operator === '==='
          ? {value: left.value === right.value}
          : node.operator === '!=='
            ? {value: left.value !== right.value}
            : UNKNOWN;
      }
      case 'LogicalExpression': {
        const left = evaluate(node.left);
        if (left !== UNKNOWN) {
          return usesRight(node.operator, left.value)
            ? evaluate(node.right)
            : left;
        }
        // As a condition, `something && false` is always false.
        const right = evaluate(node.right);
        return right !== UNKNOWN &&
          ((node.operator === '&&' && !right.value) ||
            (node.operator === '||' && right.value))
          ? {value: Boolean(right.value), isOnlyForConditions: true}
          : UNKNOWN;
      }
      default:
        return UNKNOWN;
    }
  }
  // Some constants are another one.
  for (let i = 0; i < 4; i++) {
    for (const statement of program.body) {
      if (
        statement.type === 'VariableDeclaration' &&
        statement.kind === 'const'
      ) {
        for (const {id, init} of statement.declarations) {
          const result = evaluate(init);
          if (result !== UNKNOWN && !result.isOnlyForConditions) {
            constants.set(id.name, result);
          }
        }
      }
    }
  }
  return {evaluate, constants};
}

function usesRight(operator, left) {
  return operator === '&&'
    ? Boolean(left)
    : operator === '||'
      ? !left
      : left == null;
}

function findRemovedCode(ast, traverse) {
  const {evaluate, constants} = createEvaluator(ast.program);
  const ranges = [];
  // Conditions that are always true, so nothing ever goes past them.
  const alwaysTrue = new Set();
  let topScope;

  const isRemoved = ({start, end}) =>
    ranges.some(range => range.start <= start && end <= range.end);
  function isShadowed(path) {
    let result = false;
    const check = identifier => {
      const {name} = identifier.node;
      if (
        constants.has(name) &&
        identifier.scope.getBinding(name)?.scope !== topScope
      ) {
        result = true;
      }
    };
    if (path.isIdentifier()) {
      check(path);
    }
    path.traverse({Identifier: check});
    return result;
  }
  const evaluatePath = path =>
    isShadowed(path) ? UNKNOWN : evaluate(path.node);

  traverse(ast, {
    Program(path) {
      topScope = path.scope;
    },
    'IfStatement|ConditionalExpression'(path) {
      const {consequent, alternate} = path.node;
      const test = evaluatePath(path.get('test'));
      if (test === UNKNOWN) {
        return;
      }
      if (!test.value) {
        ranges.push(consequent);
      } else if (alternate) {
        ranges.push(alternate);
      } else {
        alwaysTrue.add(path.node);
      }
    },
    LogicalExpression(path) {
      const left = evaluatePath(path.get('left'));
      if (left !== UNKNOWN && !usesRight(path.node.operator, left.value)) {
        ranges.push(path.node.right);
      }
    },
  });

  let foundMore = true;
  while (foundMore) {
    foundMore = false;
    for (const {path, referencePaths} of Object.values(topScope.bindings)) {
      const {node} = path;
      if (
        path.isFunctionDeclaration() &&
        !isRemoved(node) &&
        referencePaths.every(
          reference =>
            isRemoved(reference.node) ||
            (node.start <= reference.node.start &&
              reference.node.end <= node.end)
        )
      ) {
        ranges.push(node);
        foundMore = true;
      }
    }
  }
  return {isRemoved, alwaysTrue};
}

module.exports = {findRemovedCode};

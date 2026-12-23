'use strict';

// Changes React's files so that they write down which of their functions and branches ran,
// into `globalThis.whatRan`. V8 can do that too, but it takes much longer to ask it after
// each step of an app.

const fs = require('fs');
const path = require('path');
// This comes from the root of the repository.
const babel = require('@babel/core');

function markBranches({types: t, template}, points, file) {
  const mark = template.expression('$ran[POINT] = 1', {
    placeholderPattern: /^POINT$/,
  });
  const add = (path, node, isFunction) => {
    let name = '(file)';
    const parent = isFunction ? path : path.getFunctionParent();
    if (parent) {
      const {id, key} = parent.node;
      const {id: variable, left} = parent.parent;
      name = (id ?? key ?? variable ?? left?.property ?? left)?.name ?? '?';
    }
    const line = node.loc?.start.line ?? 0;
    points.push({file, name, line, isFunction});
    return mark({POINT: t.numericLiteral(points.length - 1)});
  };
  const addToStatement = (path, key) => {
    const node = path.node[key];
    const statement = t.expressionStatement(add(path, node, false));
    path.node[key] = t.blockStatement(
      node.type === 'BlockStatement'
        ? [statement, ...node.body]
        : [statement, node]
    );
  };
  const addToExpression = (path, key) => {
    const node = path.node[key];
    path.node[key] = t.sequenceExpression([add(path, node, false), node]);
  };
  return {
    visitor: {
      Function(path) {
        path.ensureBlock();
        path.node.body.body.unshift(
          t.expressionStatement(add(path, path.node, true))
        );
      },
      IfStatement(path) {
        addToStatement(path, 'consequent');
        if (path.node.alternate === null) {
          path.node.alternate = t.blockStatement([]);
        }
        addToStatement(path, 'alternate');
      },
      ConditionalExpression(path) {
        addToExpression(path, 'consequent');
        addToExpression(path, 'alternate');
      },
      LogicalExpression(path) {
        addToExpression(path, 'right');
      },
      SwitchCase(path) {
        path.node.consequent.unshift(
          t.expressionStatement(add(path, path.node, false))
        );
      },
      CatchClause(path) {
        addToStatement(path, 'body');
      },
    },
  };
}

// Copies a build, and returns what each place in `whatRan` stands for.
function copyWithMarks(from, to, names) {
  const points = [];
  fs.rmSync(to, {recursive: true, force: true});
  fs.cpSync(from, to, {recursive: true});
  for (const name of names) {
    // Apps get the ES module, and that can be split. Servers and React today only have one
    // file.
    const file = ['esm', 'cjs']
      .flatMap(folder =>
        [`${name}.exports`, name].map(part =>
          path.join(to, 'react-dom', folder, `${part}.production.js`)
        )
      )
      .find(candidate => fs.existsSync(candidate));
    const {code} = babel.transformFileSync(file, {
      babelrc: false,
      configFile: false,
      compact: false,
      sourceType: 'unambiguous',
      plugins: [api => markBranches(api, points, name)],
    });
    fs.writeFileSync(file, `var $ran = globalThis.whatRan;\n${code}`);
  }
  if (points.length === 0) {
    throw new Error('There was nothing to mark in these files.');
  }
  return points;
}

module.exports = {copyWithMarks};

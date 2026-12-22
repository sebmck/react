'use strict';

/* eslint-disable no-for-of-loops/no-for-of-loops */

// Finds mistakes in which fields count as internal. Instead of shortening their names,
// it makes the bundle remember which objects React creates with such a field, and look
// at every access:
//
// - An internal field may only be read from one of those objects, so never from props,
//   events, DOM nodes, or anything else that an app or a browser made.
// - None of those objects may be read with a name that's only known when it runs, such
//   as `object[name]` or `for (name in object)`, because then it isn't renamed.
//
// Set CHECK_INTERNAL_FIELDS to a file, build, and run React's tests with that build.
// What's wrong is in the file afterwards.

const {parse} = require('@babel/parser');
const traverse = require('@babel/traverse').default;

const RUNTIME = file => `
var __ownObjects = new WeakSet(), __reported = new Set();
function __report(message) {
  if (__reported.has(message)) return;
  __reported.add(message);
  require('fs').appendFileSync(${JSON.stringify(file)}, message + '\\n');
}
function __own(object) { __ownObjects.add(object); return object; }
function __isObject(value) { return value !== null && (typeof value === 'object' || typeof value === 'function'); }
function __field(object, name, line) {
  if (__isObject(object) && !__ownObjects.has(object))
    __report('READ ' + name + ' of ' + Object.prototype.toString.call(object) + ' {' + Object.keys(object).slice(0, 8) + '} in line ' + line);
  return object;
}
function __dynamic(object, line) {
  if (__isObject(object) && __ownObjects.has(object))
    __report('DYNAMIC {' + Object.keys(object).slice(0, 8) + '} in line ' + line);
  return object;
}
`;

module.exports = function checkInternalFields(code, names, file) {
  const inserts = [];
  const wrap = (node, before, after) => {
    // Inner ones start later and end earlier.
    inserts.push({position: node.start, order: -node.end, text: before});
    inserts.push({position: node.end, order: node.start, text: after, isEnd: 1});
  };
  const wrapDynamic = node =>
    wrap(node, '__dynamic(', `, ${node.loc.start.line})`);
  const isInternal = (name, computed) => !computed && names.has(name);
  traverse(parse(code, {sourceType: 'unambiguous'}), {
    ObjectExpression({node}) {
      if (
        node.properties.some(
          ({key, computed}) => key && isInternal(key.name, computed)
        )
      ) {
        wrap(node, '__own(', ')');
      }
    },
    Function({node}) {
      const isConstructor =
        node.body.type === 'BlockStatement' &&
        node.body.body.some(
          ({type, expression}) =>
            type === 'ExpressionStatement' &&
            /\bthis\.(\w+) =/.test(code.slice(expression.start, expression.end)) &&
            names.has(
              /\bthis\.(\w+) =/.exec(
                code.slice(expression.start, expression.end)
              )[1]
            )
        );
      if (isConstructor) {
        const position = node.body.start + 1;
        inserts.push({position, order: 0, text: '__own(this);'});
      }
    },
    MemberExpression({node, parent}) {
      if (isInternal(node.property.name, node.computed)) {
        const {line} = node.loc.start;
        wrap(node.object, '__field(', `, "${node.property.name}", ${line})`);
      } else if (node.computed && node.property.type !== 'NumericLiteral') {
        wrapDynamic(node.object);
      }
    },
    ForInStatement({node}) {
      wrapDynamic(node.right);
    },
    BinaryExpression({node}) {
      if (node.operator === 'in') {
        wrapDynamic(node.right);
      }
    },
    CallExpression({node}) {
      const callee = code.slice(node.callee.start, node.callee.end);
      if (
        /(^|\.)(assign|keys|entries|values|freeze|stringify|hasOwnProperty\.call)$/.test(
          callee
        )
      ) {
        for (const argument of node.arguments) {
          if (argument.type !== 'ObjectExpression') {
            wrapDynamic(argument);
          }
        }
      }
    },
  });
  inserts.sort(
    (a, b) =>
      a.position - b.position ||
      (b.isEnd ?? 0) - (a.isEnd ?? 0) ||
      // Of those that end here, the one that started last ends first.
      (a.isEnd ? b.order - a.order : a.order - b.order)
  );
  let result = '';
  let position = 0;
  for (const insert of inserts) {
    result += code.slice(position, insert.position) + insert.text;
    position = insert.position;
  }
  return result + code.slice(position) + RUNTIME(file);
};

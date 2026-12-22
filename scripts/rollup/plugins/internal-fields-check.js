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
function __assign(assign) {
  return (target, ...sources) => {
    if (sources.some(source => __isObject(source) && __ownObjects.has(source))) __own(target);
    return assign(target, ...sources);
  };
}
function __dynamic(object, line, text) {
  if (__isObject(object) && __ownObjects.has(object))
    __report('DYNAMIC {' + Object.keys(object).slice(0, 8) + '} in line ' + line + ': ' + text);
  return object;
}
`;

module.exports = function checkInternalFields(code, names, file) {
  const inserts = [];
  const wrap = (node, before, after) => {
    // Inner ones start later and end earlier.
    inserts.push({position: node.start, order: -node.end, text: ' ' + before});
    inserts.push({
      position: node.end,
      order: node.start,
      text: after,
      isEnd: 1,
    });
  };
  const wrapDynamic = (node, access) => {
    const text = JSON.stringify(
      code.slice(access.start, access.end).slice(0, 60)
    );
    wrap(node, '__dynamic(', `, ${node.loc.start.line}, ${text})`);
  };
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
    MemberExpression({node}) {
      if (isInternal(node.property.name, node.computed)) {
        const {line} = node.loc.start;
        if (node.object.type === 'ThisExpression') {
          // Only React's own constructors use one of these with `this`.
          wrap(node.object, '__own(', ')');
        } else {
          wrap(node.object, '__field(', `, "${node.property.name}", ${line})`);
        }
      } else if (
        node.computed &&
        node.property.type !== 'NumericLiteral' &&
        // Random, such as __reactFiber$h2k1.
        !/^internal\w*Key$/.test(node.property.name)
      ) {
        wrapDynamic(node.object, node);
      }
    },
    ForInStatement({node}) {
      wrapDynamic(node.right, node);
    },
    BinaryExpression({node}) {
      if (node.operator === 'in') {
        wrapDynamic(node.right, node);
      }
    },
    CallExpression({node}) {
      const callee = code.slice(node.callee.start, node.callee.end);
      if (/(^|\.)assign$/.test(callee)) {
        // A copy of one of React's objects is another one.
        wrap(node.callee, '__assign(', ')');
        return;
      }
      if (
        /(^|\.)(keys|entries|values|freeze|stringify|hasOwnProperty\.call)$/.test(
          callee
        )
      ) {
        for (const argument of node.arguments) {
          if (argument.type !== 'ObjectExpression') {
            wrapDynamic(argument, node);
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
  return `'use strict';${RUNTIME(file)}${result}${code.slice(position)}`;
};

/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @emails react-core
 */

'use strict';

const shortFieldNames = require('../rollup/shortFieldNames.json');

// Production builds of React DOM have short names for these fields. A test that reads one by
// its long name gets undefined there, and can still pass. Tests have to look up the name with
// getFieldName. To ask which one a build has, with `'lanes' in fiber`, is fine.

// Names like `pendingLanes` are always about a fiber or a root. But `index`, `queue` or
// `isDeferred` can be anything. They only count if the object comes from a fiber or a root.
function isOnlyInReact(name) {
  return (
    /fiber/i.test(name) || (/[A-Z]/.test(name) && !/^(get|has|is)/.test(name))
  );
}

// These lead from anything to a fiber, a root or what they have.
const LEADS_TO_INTERNALS = new Set([
  '_internalRoot',
  '_reactInternals',
  'alternate',
  'memoizedState',
  'stateNode',
]);

// These call a function with an element of the list.
const CALLS_WITH_ELEMENT = new Set([
  'every',
  'filter',
  'find',
  'flatMap',
  'forEach',
  'map',
  'some',
]);

function getName(node) {
  return node.type === 'Identifier'
    ? node.name
    : node.type === 'Literal' && typeof node.value === 'string'
      ? node.value
      : null;
}

function getPropertyName({computed, key, property}) {
  const name = key || property;
  return computed && name.type === 'Identifier' ? null : getName(name);
}

function isFunction(node) {
  return (
    node.type === 'FunctionDeclaration' ||
    node.type === 'FunctionExpression' ||
    node.type === 'ArrowFunctionExpression'
  );
}

module.exports = {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      useGetFieldName:
        "Production builds have a short name for '{{name}}', so this is undefined there. " +
        "Use object[getFieldName(object, '{{name}}')], from internal-test-utils.",
    },
  },
  create(context) {
    const {scopeManager, text, visitorKeys} = context.getSourceCode();
    if (!/['"]react-dom\b/.test(text)) {
      // Other renderers don't have short names.
      return {};
    }

    function findVariable(identifier) {
      let node = identifier;
      let scope = null;
      while (node && !scope) {
        scope = scopeManager.acquire(node, true);
        node = node.parent;
      }
      while (scope) {
        const variable = scope.set.get(identifier.name);
        if (variable) {
          return variable;
        }
        scope = scope.upper;
      }
      return null;
    }

    function someNode(node, callback) {
      if (callback(node)) {
        return true;
      }
      return (visitorKeys[node.type] || []).some(key => {
        const children = Array.isArray(node[key]) ? node[key] : [node[key]];
        return children.some(child => child && someNode(child, callback));
      });
    }

    // Like the names of the properties of a DOM node that have its fiber, for example
    // Object.keys(node).find(name => name.startsWith('__reactFiber')).
    function isKeyOfInternals(node, seen = new Set()) {
      return someNode(node, child => {
        if (child.type === 'Literal') {
          return /^__react/.test(child.value);
        }
        if (child.type === 'TemplateElement') {
          return /^__react/.test(child.value.raw);
        }
        if (child.type !== 'Identifier' || seen.has(child.name)) {
          return false;
        }
        seen.add(child.name);
        const variable = findVariable(child);
        return (
          variable !== null &&
          variable.references.some(
            ({writeExpr}) => writeExpr && isKeyOfInternals(writeExpr, seen)
          )
        );
      });
    }

    function getFunction(node) {
      if (isFunction(node)) {
        return node;
      }
      const variable = node.type === 'Identifier' ? findVariable(node) : null;
      if (variable === null) {
        return null;
      }
      const {defs, references} = variable;
      const definition = defs.find(({type}) => type === 'FunctionName');
      if (definition) {
        return definition.node;
      }
      const written = references.find(
        ({writeExpr}) => writeExpr && isFunction(writeExpr)
      );
      return written ? written.writeExpr : null;
    }

    function getCalls(fn) {
      const id =
        fn.id || (fn.parent.type === 'VariableDeclarator' && fn.parent.id);
      const variable = id && id.type === 'Identifier' ? findVariable(id) : null;
      return variable === null
        ? []
        : variable.references
            .map(({identifier}) => identifier)
            .filter(
              identifier =>
                identifier.parent.type === 'CallExpression' &&
                identifier.parent.callee === identifier
            )
            .map(({parent}) => parent);
    }

    function returnsInternals(fn, seen) {
      if (fn.body.type !== 'BlockStatement') {
        return isInternal(fn.body, seen);
      }
      const visit = node => {
        if (isFunction(node)) {
          return false;
        }
        if (node.type === 'ReturnStatement') {
          return node.argument !== null && isInternal(node.argument, seen);
        }
        return (visitorKeys[node.type] || []).some(key => {
          const children = Array.isArray(node[key]) ? node[key] : [node[key]];
          return children.some(child => child && visit(child));
        });
      };
      return visit(fn.body);
    }

    function isInternalParameter(fn, name, seen) {
      const index = fn.params.indexOf(name);
      if (index < 0) {
        return false;
      }
      const {parent} = fn;
      if (
        index === 0 &&
        parent.type === 'CallExpression' &&
        parent.arguments[0] === fn &&
        parent.callee.type === 'MemberExpression' &&
        CALLS_WITH_ELEMENT.has(getPropertyName(parent.callee))
      ) {
        return isInternal(parent.callee.object, seen);
      }
      return getCalls(fn).some(
        call => call.arguments[index] && isInternal(call.arguments[index], seen)
      );
    }

    function isInternalVariable(variable, seen) {
      if (seen.has(variable)) {
        return false;
      }
      seen.add(variable);
      return (
        variable.references.some(
          ({writeExpr}) => writeExpr && isInternal(writeExpr, seen)
        ) ||
        variable.defs.some(({type, name, node}) => {
          if (type === 'Parameter') {
            return isInternalParameter(node, name, seen);
          }
          const loop = type === 'Variable' && node.parent.parent;
          return (
            loop &&
            loop.type === 'ForOfStatement' &&
            loop.left === node.parent &&
            isInternal(loop.right, seen)
          );
        })
      );
    }

    // Whether this is a fiber, a root, or something that's in one of them.
    function isInternal(node, seen = new Set()) {
      switch (node.type) {
        case 'Identifier': {
          if (/fiber/i.test(node.name)) {
            return true;
          }
          const variable = findVariable(node);
          return variable !== null && isInternalVariable(variable, seen);
        }
        case 'MemberExpression':
        case 'OptionalMemberExpression':
          return (
            LEADS_TO_INTERNALS.has(getPropertyName(node)) ||
            isShortened(getPropertyName(node), isOnlyInReact) ||
            (node.computed && isKeyOfInternals(node.property)) ||
            isInternal(node.object, seen)
          );
        case 'CallExpression': {
          const {callee} = node;
          if (callee.type === 'MemberExpression') {
            // For example fibers.pop().
            return isInternal(callee.object, seen);
          }
          const fn = getFunction(callee);
          return fn !== null && !seen.has(fn)
            ? returnsInternals(fn, new Set(seen).add(fn))
            : false;
        }
        case 'ArrayExpression':
          return node.elements.some(child => child && isInternal(child, seen));
        case 'ConditionalExpression':
          return (
            isInternal(node.consequent, seen) ||
            isInternal(node.alternate, seen)
          );
        case 'LogicalExpression':
          return isInternal(node.left, seen) || isInternal(node.right, seen);
        case 'AssignmentExpression':
          return isInternal(node.right, seen);
        case 'AwaitExpression':
        case 'SpreadElement':
          return isInternal(node.argument, seen);
        default:
          return false;
      }
    }

    function isShortened(name, condition) {
      return (
        name !== null &&
        Object.prototype.hasOwnProperty.call(shortFieldNames, name) &&
        condition(name)
      );
    }

    function check(node, name, object) {
      if (
        isShortened(
          name,
          () => isOnlyInReact(name) || (object && isInternal(object))
        )
      ) {
        context.report({node, messageId: 'useGetFieldName', data: {name}});
      }
    }

    return {
      MemberExpression(node) {
        check(node.property, getPropertyName(node), node.object);
      },
      ObjectPattern(node) {
        const {parent} = node;
        const object =
          parent.type === 'VariableDeclarator'
            ? parent.init
            : parent.type === 'AssignmentExpression'
              ? parent.right
              : null;
        node.properties.forEach(property => {
          if (property.type === 'Property') {
            check(property.key, getPropertyName(property), object);
          }
        });
      },
      // Object.defineProperty(fiber, 'lanes') and the like.
      CallExpression({callee, arguments: [object, name]}) {
        if (
          name &&
          name.type === 'Literal' &&
          callee.type === 'MemberExpression' &&
          (callee.object.name === 'Object' || callee.object.name === 'Reflect')
        ) {
          check(name, getName(name), object);
        }
      },
    };
  },
};

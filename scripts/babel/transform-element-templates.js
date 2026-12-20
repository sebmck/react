/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

'use strict';

// Prototype. Turns the JSX that a function returns into a template and its values,
// see shared/ReactElementTemplate. Runs before the JSX transform.

const SPECIAL_TYPES = new Set(
  (
    'audio base body details dialog embed form head html iframe img image input ' +
    'link meta noscript object option script select source style svg math ' +
    'template textarea title track video foreignObject'
  ).split(' ')
);
const SPECIAL_PROPS = new Set(
  (
    'autoFocus contentEditable dangerouslySetInnerHTML formAction is ' +
    'onBeforeInput onBeforeInputCapture onBeforeToggle onChange ' +
    'onChangeCapture onLoad onError onMouseEnter onMouseLeave onPointerEnter ' +
    'onPointerLeave onScroll onScrollCapture onScrollEnd onScrollEndCapture ' +
    'onSelect onSelectCapture onToggle popover ref children ' +
    'suppressHydrationWarning suppressContentEditableWarning innerHTML'
  ).split(' ')
);
const TEXT_CONTENT = 0;
const TEXT_NODE = 1;
const ATTRIBUTE = 2;
const HANDLER = 3;

module.exports = function (babel, options) {
  const t = babel.types;

  function isStatic(node) {
    return (
      t.isStringLiteral(node) ||
      t.isNumericLiteral(node) ||
      t.isBooleanLiteral(node) ||
      t.isNullLiteral(node)
    );
  }

  // Returns the element with its values replaced, or null if it can't be one.
  function convert(node, path, isRoot, found) {
    const name = node.openingElement.name;
    if (
      !t.isJSXIdentifier(name) ||
      !/^[a-z][a-zA-Z0-9]*$/.test(name.name) ||
      SPECIAL_TYPES.has(name.name)
    ) {
      return null;
    }
    const type = name.name;
    const addHole = (kind, propName, value) => {
      const index = found.values.length;
      found.values.push(value);
      found.holes.push({path: [...path], kind, type, propName});
      return t.jsxExpressionContainer(
        t.memberExpression(t.identifier('v'), t.numericLiteral(index), true)
      );
    };
    const attributes = [];
    const {attributes: allAttributes} = node.openingElement;
    for (let i = 0; i < allAttributes.length; i++) {
      const attribute = allAttributes[i];
      if (!t.isJSXAttribute(attribute) || !t.isJSXIdentifier(attribute.name)) {
        return null;
      }
      const propName = attribute.name.name;
      let value = attribute.value;
      if (SPECIAL_PROPS.has(propName)) {
        return null;
      }
      if (propName === 'key') {
        if (!isRoot) {
          return null;
        }
        found.key = t.isJSXExpressionContainer(value)
          ? value.expression
          : value;
        continue;
      }
      if (
        t.isJSXExpressionContainer(value) &&
        !(isStatic(value.expression) && !/^on/.test(propName))
      ) {
        value = addHole(
          /^on[A-Z]/.test(propName) ? HANDLER : ATTRIBUTE,
          propName,
          value.expression
        );
      } else if (/^on/.test(propName)) {
        return null;
      }
      attributes.push(t.jsxAttribute(t.jsxIdentifier(propName), value));
    }
    if (isRoot) {
      attributes.push(
        t.jsxAttribute(
          t.jsxIdentifier('key'),
          t.jsxExpressionContainer(t.identifier('k'))
        )
      );
    }
    const children = [];
    const all = t.react.buildChildren(node);
    let position = 0;
    const siblings = {count: 0};
    for (let i = 0; i < all.length; i++) {
      const child = all[i];
      if (t.isJSXElement(child)) {
        const converted = convert(
          child,
          [...path, {position: position++, siblings}],
          false,
          found
        );
        if (converted === null) {
          return null;
        }
        found.elements++;
        children.push(converted);
      } else if (t.isStringLiteral(child) || t.isNumericLiteral(child)) {
        if (child.value !== '') {
          position++;
        }
        children.push(t.jsxExpressionContainer(child));
      } else if (isStatic(child)) {
        children.push(t.jsxExpressionContainer(child));
      } else if (
        t.isExpression(child) &&
        !t.isJSXFragment(child) &&
        !t.isArrayExpression(child)
      ) {
        if (all.length === 1) {
          children.push(addHole(TEXT_CONTENT, '', child));
        } else {
          path.push({position: position++, siblings});
          children.push(addHole(TEXT_NODE, '', child));
          path.pop();
        }
      } else {
        return null;
      }
    }
    siblings.count = position;
    return t.jsxElement(
      t.jsxOpeningElement(t.jsxIdentifier(type), attributes, false),
      t.jsxClosingElement(t.jsxIdentifier(type)),
      children,
      false
    );
  }

  function createHole({path, kind, type, propName}) {
    // Each level is the position of the node, and how many there are.
    const numbers = [];
    path.forEach(({position, siblings}) => {
      numbers.push(
        t.numericLiteral(position),
        t.numericLiteral(siblings.count)
      );
    });
    return t.arrayExpression([
      t.arrayExpression(numbers),
      t.numericLiteral(kind),
      t.stringLiteral(type),
      t.stringLiteral(propName),
    ]);
  }

  function isReturned(path) {
    let parent = path.parentPath;
    while (
      parent.isParenthesizedExpression() ||
      parent.isConditionalExpression()
    ) {
      parent = parent.parentPath;
    }
    return parent.isReturnStatement() || parent.isArrowFunctionExpression();
  }

  return {
    visitor: {
      Program(program) {
        const templates = [];
        let create = null;
        program.traverse({
          JSXElement(path) {
            if (!isReturned(path)) {
              return;
            }
            const found = {values: [], holes: [], elements: 0, key: null};
            const element = convert(path.node, [], true, found);
            if (element === null || found.elements === 0) {
              return;
            }
            if (create === null) {
              create = program.scope.generateUidIdentifier('createTemplate');
            }
            const id = program.scope.generateUidIdentifier('template');
            templates.push(
              t.variableDeclaration('const', [
                t.variableDeclarator(
                  id,
                  t.callExpression(create, [
                    t.stringLiteral(path.node.openingElement.name.name),
                    t.arrowFunctionExpression(
                      [t.identifier('v'), t.identifier('k')],
                      element
                    ),
                    t.arrayExpression(found.holes.map(createHole)),
                  ])
                ),
              ])
            );
            path.replaceWith(
              t.callExpression(id, [
                found.key === null ? t.identifier('undefined') : found.key,
                t.arrayExpression(found.values),
              ])
            );
          },
        });
        if (create !== null) {
          program.unshiftContainer('body', [
            options.useImport
              ? t.importDeclaration(
                  [t.importSpecifier(create, t.identifier('createTemplate'))],
                  t.stringLiteral('react/jsx-runtime')
                )
              : t.variableDeclaration('const', [
                  t.variableDeclarator(
                    create,
                    t.memberExpression(
                      t.callExpression(t.identifier('require'), [
                        t.stringLiteral('shared/ReactElementTemplate'),
                      ]),
                      t.identifier('createTemplate')
                    )
                  ),
                ]),
            ...templates,
          ]);
        }
      },
    },
  };
};

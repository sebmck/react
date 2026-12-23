/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @emails react-core
 */

'use strict';

const rule = require('../no-internal-field-names');
const {RuleTester} = require('eslint');
const ruleTester = new RuleTester({
  parserOptions: {ecmaVersion: 2020},
});

const inTest = code =>
  `const ReactDOMClient = require('react-dom/client');\n${code}`;

const getFiber = `
  function getFiber(node) {
    const key = Object.keys(node).find(name => name.startsWith('__reactFiber'));
    return node[key];
  }
`;

const invalid = (code, ...names) => ({
  code: inTest(code),
  errors: names.map(name => ({messageId: 'useGetFieldName', data: {name}})),
});

ruleTester.run('eslint-rules/no-internal-field-names', rule, {
  valid: [
    // Looks up the name.
    "expect(fiber[getFieldName(fiber, 'lanes')]).toBe(0)",
    "const name = getFieldName(root, 'pendingLanes'); root[name];",
    // Asks which name a build has.
    "if ('memoizedProps' in fiber) {}",
    // These keep their names.
    'fiber.memoizedState.next; fiber.return.child.sibling.stateNode; fiber.type;',
    // Something else that has the same name.
    'for (let i = 0; i < items.length; i++) { items[i].index; }',
    'const {queue, last} = createScheduler(); queue.last;',
    'items.forEach(item => item.flags);',
    'node.isDeferred ? {defer: true} : null',
    'const index = 1; const flags = {index};',
    'function find(item) { return item.previous; } find(document.body);',
  ]
    .map(inTest)
    // Only React DOM has short names.
    .concat(
      "const ReactNoop = require('react-noop-renderer'); root.pendingLanes;"
    ),
  invalid: [
    invalid('root._internalRoot.pendingLanes', 'pendingLanes'),
    invalid("anything['memoizedProps'].title", 'memoizedProps'),
    invalid('const {updateQueue, child} = anything;', 'updateQueue'),
    invalid('fiber.childLanes = 0', 'childLanes'),
    invalid('list.fibers', 'fibers'),
    // Words that can be anything count if the object is a fiber or a root.
    invalid(`${getFiber} getFiber(node).index`, 'index'),
    invalid(
      `${getFiber}
      const row = getFiber(node);
      let last = row.sibling;
      last.flags;`,
      'flags'
    ),
    invalid(
      `${getFiber}
      function count(item) { return item.lanes; }
      count(getFiber(node));`,
      'lanes'
    ),
    invalid(
      `${getFiber}
      const list = [getFiber(node)];
      while (list.length) { list.pop().lanes; }`,
      'lanes'
    ),
    invalid(
      `${getFiber}
      const list = [getFiber(node)];
      list.forEach(item => item.queue);`,
      'queue'
    ),
    invalid(
      `${getFiber}
      for (const item of [getFiber(node)]) { const {deletions} = item; }`,
      'deletions'
    ),
    invalid(
      `${getFiber}
      let row;
      beforeEach(() => { row = getFiber(node); });
      row.dependencies;`,
      'dependencies'
    ),
    invalid(
      `${getFiber}
      Object.defineProperty(getFiber(node), 'dependencies', {});`,
      'dependencies'
    ),
    invalid("container['__reactContainer$' + id].index", 'index'),
  ],
});

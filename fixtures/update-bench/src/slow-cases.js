'use strict';

// Small apps where an update needed more work than with React today, or did in one of our
// builds. find-slow.js found most of them, and this counts all of them:
//
//   CASES=1 yarn find-slow <build of React today> <build>

const node = (id, kind, children = [], options = {}) => ({
  id,
  kind,
  children,
  ...options,
});
const createCase = (name, children, step) => ({
  name,
  app: {
    tree: node('root', 'state', children),
    steps: [{do: 'mount'}, step],
  },
});
const update = (id, how = 'sync') => ({do: 'update', ids: [id], how});
const dispatch = (name, at) => ({do: 'event', name, at});
const change = operation => ({do: 'list', id: 1, operation});
const list = (count, row) => node(1, 'list', [], {count, row, hasKeys: true});
const chain = count => node(1, 'chain', [], {count});

module.exports = [
  createCase('1. one element, flushSync', [], update('root')),
  createCase('1. one element', [], update('root', 'default')),
  createCase('2. show other elements', [node(1, 'toggle')], update(1)),
  createCase('3. swap two of 3 rows', [list(3, 'li')], change('swap')),
  createCase('3. swap two of 40 rows', [list(40, 'li')], change('swap')),
  createCase(
    '3. move the last of 3 memo rows',
    [list(3, 'memo')],
    change('move last to first')
  ),
  createCase('4. Activity', [node(1, 'activity')], update(1)),
  createCase(
    '5. the mouse enters an element',
    [node(1, 'element', [node(2, 'svg')])],
    dispatch('mouseover', 4)
  ),
  createCase('6. 10 components in each other', [chain(10)], update('root')),
  createCase('6. 40 components in each other', [chain(40)], update('root')),
  createCase('7. Suspense with new data', [node(1, 'suspense')], update(1)),
  createCase('8. click in 100 rows', [list(100, 'li')], dispatch('click', 50)),
  createCase(
    '8. selectionchange in 100 rows',
    [list(100, 'li')],
    dispatch('selectionchange', 50)
  ),
  createCase(
    '8. scroll in 100 rows',
    [list(100, 'li')],
    dispatch('scroll', 50)
  ),
  createCase('9. form action', [node(1, 'action')], dispatch('submit', 2)),
  createCase('10. remove a root and add it again', [], {do: 'remount'}),
  createCase(
    '11. 100 rows of memo with a comparison, all change',
    [list(100, 'compared')],
    update(1)
  ),
  // Slow in a build that compares the whole page before it notices the dialog.
  createCase(
    '12. a dialog opens while 100 rows change',
    [list(100, 'component'), node(2, 'toggle', [node(3, 'portal')])],
    {do: 'update', ids: [1, 2], how: 'sync'}
  ),
  // Slow in a build where a component that updates itself needs a fiber again, because
  // something in it needed one before.
  {
    name: '24. a component updates after something in it waited',
    app: {
      tree: node('root', 'state', [node(1, 'reducer', [node(2, 'suspense')])]),
      steps: [{do: 'mount'}, {do: 'resolve'}, update(1)],
    },
  },
  createCase(
    '25. a component with a deferred value',
    [node(1, 'deferred')],
    update(1, 'default')
  ),
];

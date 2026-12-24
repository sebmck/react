/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @emails react-core
 */

'use strict';

// Whether the check that looks at the tree after each commit finds contexts with an old value.
describe('checkFiberTree', () => {
  let React;
  let ReactDOMClient;
  let act;
  let checkFiberTree;
  let getFieldName;
  let Theme;

  let permanentFiber;

  beforeEach(() => {
    jest.resetModules();
    React = require('react');
    ReactDOMClient = require('react-dom/client');
    permanentFiber = require('react-reconciler/src/ReactFiberPermanentFiber');
    ({act, getFieldName} = require('internal-test-utils'));
    ({checkFiberTree} = require('../../../../scripts/shared/checkFiberTree'));
    Theme = React.createContext('default');
  });

  const read = (object, name) => {
    if (
      object !== null &&
      typeof object === 'object' &&
      'tag' in object &&
      'mode' in object &&
      'alternate' in object
    ) {
      if (name === 'dependencies') {
        return permanentFiber.getFiberDependencies(object);
      }
      if (name === 'updateQueue') {
        return permanentFiber.getFiberUpdateQueue(object);
      }
      if (name === 'ref') {
        return permanentFiber.getFiberRef(object);
      }
      if (name === 'type') {
        return permanentFiber.getFiberType(object);
      }
    }
    return object[getFieldName(object, name)];
  };

  function getFiber(node) {
    return node[
      Object.keys(node).find(name => name.startsWith('__reactFiber'))
    ];
  }

  function check(fiber) {
    let root = fiber;
    while (root.return !== null) {
      root = root.return;
    }
    return checkFiberTree(root, read).missing;
  }

  // As if it had missed the last change.
  function keepOldValue(fiber) {
    const item = read(read(fiber, 'dependencies'), 'firstContext');
    item[getFieldName(item, 'memoizedValue')] = 'old';
  }

  async function render(children) {
    const container = document.createElement('div');
    const root = ReactDOMClient.createRoot(container);
    const update = next =>
      act(() => root.render(<Theme value="light">{next}</Theme>));
    await update(children);
    return {container, update};
  }

  it('finds an old value in an element with a context as its child', async () => {
    const {container} = await render(<p>{Theme}</p>);
    expect(container.textContent).toBe('light');
    const fiber = getFiber(container.firstChild);
    expect(check(fiber)).toEqual([]);
    keepOldValue(fiber);
    expect(check(fiber)).toEqual(['<p> has an old value of a context']);
  });

  it('finds an old value if the context is next to other children', async () => {
    const {container} = await render(
      <p>
        <>
          {'theme '}
          {Theme}
        </>
      </p>,
    );
    expect(container.textContent).toBe('theme light');
    const fiber = getFiber(container.firstChild);
    keepOldValue(fiber);
    expect(check(fiber)).toEqual(['<p> has an old value of a context']);
  });

  it('finds an old value in a component', async () => {
    function Reader() {
      return <b>{React.useContext(Theme)}</b>;
    }
    const {container} = await render(<Reader />);
    expect(container.textContent).toBe('light');
    const fiber = getFiber(container.firstChild).return;
    expect(check(fiber)).toEqual([]);
    keepOldValue(fiber);
    expect(check(fiber)).toEqual(['<Reader> has an old value of a context']);
  });

  it('finds an old value wherever a context can be a child', async () => {
    const Value = React.createContext('value');
    const element = document.createElement('div');
    const other = document.createElement('div');
    const {createPortal} = require('react-dom');
    const thenable = Promise.resolve(Theme);
    const LazyTheme = React.lazy(() => Promise.resolve({default: Theme}));
    const kinds = {
      // The value of a context can be another one.
      'a context in a context': [
        () => <Value value={Theme}>{<p>{Value}</p>}</Value>,
      ],
      'a context in a list in a context': [
        () => <Value value={['x ', Theme]}>{<p>{Value}</p>}</Value>,
      ],
      'a portal': [() => createPortal(Theme, element), element],
      'a list in a portal': [() => createPortal(['x ', Theme], other), other],
      'a promise': [() => <p>{thenable}</p>],
      'a promise in a list': [() => <p>{['x ', thenable]}</p>],
      'something lazy': [() => <p>{LazyTheme}</p>],
      'an iterator': [
        () => (
          <p>
            {(function* () {
              yield Theme;
            })()}
          </p>
        ),
      ],
      'a set': [() => <p>{new Set(['x ', Theme])}</p>],
    };
    // React warns about iterators.
    spyOnDev(console, 'error').mockImplementation(() => {});
    for (const name in kinds) {
      const [create, target] = kinds[name];
      const {container} = await render(create());
      const node = target || container;
      expect([name, node.textContent.replace('x ', '')]).toEqual([
        name,
        'light',
      ]);
      const readers = [];
      let root = getFiber(target ? target.firstChild : container.firstChild);
      if (root === undefined) {
        // Texts have none in a production build.
        continue;
      }
      while (root.return !== null) {
        root = root.return;
      }
      const visit = fiber => {
        for (let child = fiber; child !== null; child = child.sibling) {
          if (read(child, 'dependencies') !== null) {
            readers.push(child);
          }
          visit(child.child);
        }
      };
      visit(root);
      expect([name, check(root)]).toEqual([name, []]);
      expect([name, readers.length > 0]).toEqual([name, true]);
      readers.forEach(keepOldValue);
      expect([name, check(root).length]).toEqual([name, readers.length]);
      await act(() => {});
    }
  });

  it('ignores a context that is not a child anymore', async () => {
    const {container, update} = await render(<p>{Theme}</p>);
    const fiber = getFiber(container.firstChild);
    keepOldValue(fiber);
    await update(<p />);
    expect(container.innerHTML).toBe('<p></p>');
    expect(read(fiber, 'dependencies')).not.toBe(null);
    expect(check(fiber)).toEqual([]);
    // The inner fragment has a fiber, and that reads the context.
    const others = [
      'text',
      <b />,
      [['x'], <b key="b" />],
      ['x', new Set(['y'])],
      <>
        <>{Theme}</>
      </>,
      <React.Fragment ref={() => {}}>{Theme}</React.Fragment>,
    ];
    for (let i = 0; i < others.length; i++) {
      await update(<p>{others[i]}</p>);
      expect([i, check(fiber)]).toEqual([i, []]);
    }
  });
});

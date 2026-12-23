/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

import type Store from 'react-devtools-shared/src/devtools/store';

import {getVersionedRenderImplementation} from './utils';

// Rows that only move have no fiber for their parent, so React has to say that its children
// changed. Random apps rarely notice if it doesn't, because in most of their updates, the
// parent changes in another way too.
const hooks = {
  'a development build': hook => {},
  // DevTools read the fibers themselves then.
  'a production build': hook => {
    const inject = hook.inject;
    hook.connect = undefined;
    hook.inject = internals =>
      // The fields of this build have their long names, like those of other renderers.
      inject({
        ...internals,
        bundleType: 0,
        rendererPackageName: 'with-long-names',
      });
  },
  // Without this, the others could compare a tree with itself.
  'a build that does not say what moved': hook => {
    const connect = hook.connect;
    hook.connect = renderer =>
      connect({
        ...renderer,
        readTree(root, isKnown, withContent, callback) {
          renderer.readTree(root, isKnown, withContent, info =>
            callback(isKnown === null ? info : {...info, children: null}),
          );
        },
      });
  },
};

describe.each(Object.keys(hooks))('rows that move in %s', build => {
  let React;
  let printStore;
  let store: Store;
  let utils;

  beforeEach(() => {
    // Before React connects to it.
    hooks[build](global.__REACT_DEVTOOLS_GLOBAL_HOOK__);
    utils = require('./utils');
    store = global.store;
    store.collapseNodesByDefault = false;
    React = require('react');
    printStore = require('react-devtools-shared/src/devtools/utils').printStore;
  });

  const {render} = getVersionedRenderImplementation();

  const Leaf = ({value}) => <b>{value}</b>;
  const Row = ({id, value}) => (
    <li>
      {id}
      <Leaf value={value} />
    </li>
  );
  const Stateful = ({id}) => <Leaf value={React.useState(id)[0]} />;

  const lists = {
    components: (order, value) => (
      <ul>
        {order.map(id => (
          <Row key={id} id={id} value={0} />
        ))}
      </ul>
    ),
    'components that also change': (order, value) => (
      <ul>
        {order.map(id => (
          <Row key={id} id={id} value={value} />
        ))}
      </ul>
    ),
    'components with state': order => (
      <ul>
        {order.map(id => (
          <Stateful key={id} id={id} />
        ))}
      </ul>
    ),
    elements: order => (
      <ul>
        {order.map(id => (
          <li key={id}>
            <Leaf value={0} />
          </li>
        ))}
      </ul>
    ),
    'elements in a fragment': order => (
      <ul>
        <li>first</li>
        <>
          {order.map(id => (
            <li key={id}>{id}</li>
          ))}
        </>
      </ul>
    ),
  };

  // Moves rows many times. Returns how often DevTools had another tree than the one that
  // they read from scratch.
  function countWrongTrees(create, filters) {
    let seed = 1;
    const random = max => (seed = (seed * 48271) % 2147483647) % max;
    let order = [0, 1, 2, 3, 4, 5, 6];
    let step = 0;
    let update;
    function App() {
      const [, setStep] = React.useState(0);
      // DevTools calls this again to look at its hooks, and those don't update it.
      update = update || setStep;
      return create(order, step);
    }
    utils.act(() => render(<App />));
    const setFilters = nextFilters =>
      utils.act(() => {
        store.componentFilters = nextFilters;
      });
    setFilters(filters);
    let wrong = 0;
    while (step < 20) {
      step++;
      order = order.slice();
      if (random(4) === 0) {
        order.reverse();
      } else {
        const [moved] = order.splice(random(7), 1);
        order.splice(random(7), 0, moved);
      }
      utils.act(() => update(step));
      const tree = printStore(store);
      expect(tree).toContain('key="6"');
      // DevTools forget what they had if the filters change.
      setFilters([...filters, utils.createDisplayNameFilter('^Nothing$')]);
      setFilters(filters);
      if (printStore(store) !== tree) {
        wrong++;
      }
    }
    return wrong;
  }

  const expectRightTrees = wrong => {
    if (build === 'a build that does not say what moved') {
      expect(wrong).toBeGreaterThan(10);
    } else {
      expect(wrong).toBe(0);
    }
  };

  Object.keys(lists).forEach(name => {
    // @reactVersion >= 19.3
    it(`compares ${name} with a tree that is read again`, () => {
      expectRightTrees(countWrongTrees(lists[name], []));
    });
  });

  // @reactVersion >= 19.3
  it('compares components if elements are hidden', () => {
    expectRightTrees(countWrongTrees(lists.components, store.componentFilters));
  });
});

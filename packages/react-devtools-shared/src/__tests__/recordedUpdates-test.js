/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

import type Store from 'react-devtools-shared/src/devtools/store';

import {ElementTypeMemo} from 'react-devtools-shared/src/frontend/types';
import {getVersionedRenderImplementation} from './utils';

// With one permanent tree, DevTools can't find out what an update did by comparing two of them.
// It still has to show everything that rendered, was added or was removed.
describe('updates of one permanent tree', () => {
  let React;
  let printStore;
  let Scheduler;
  let store: Store;
  let utils;
  let set;

  beforeEach(() => {
    utils = require('./utils');
    utils.beforeEachProfiling();
    store = global.store;
    store.collapseNodesByDefault = false;
    store.recordChangeDescriptions = true;
    React = require('react');
    printStore = require('react-devtools-shared/src/devtools/utils').printStore;
    Scheduler = require('scheduler');
  });

  const {render, getContainer} = getVersionedRenderImplementation();

  function createApp(create) {
    set = null;
    function App() {
      const [value, setValue] = React.useState(0);
      // DevTools calls this again to look at its hooks, and those don't update it.
      set = set || setValue;
      return create(value);
    }
    return <App />;
  }

  function mount(create) {
    utils.act(() => render(createApp(create)));
  }

  // The name of each component that rendered in the last commit, with what's recorded.
  function profile(callback) {
    utils.act(() => store.profilerStore.startProfiling());
    utils.act(callback);
    utils.act(() => store.profilerStore.stopProfiling());
    const root = store.profilerStore.getDataForRoot(store.roots[0]);
    expect(root.commitData).toHaveLength(1);
    const commit = root.commitData[0];
    const result = {};
    commit.fiberActualDurations.forEach((duration, id) => {
      const change = commit.changeDescriptions.get(id);
      result[store.getElementByID(id).displayName] = {
        actual: duration,
        self: commit.fiberSelfDurations.get(id),
        props: change.props,
        state: change.state,
        didHooksChange: change.didHooksChange,
      };
    });
    return result;
  }

  // @reactVersion >= 18.0
  it('records which components rendered, how long that took, and why', () => {
    const Leaf = ({value}) => {
      Scheduler.unstable_advanceTime(1);
      return <i>{value}</i>;
    };
    const Wrapper = ({value}) => {
      Scheduler.unstable_advanceTime(10);
      const memoized = React.useMemo(() => ({value}), [value]);
      return (
        <p>
          <b title={memoized.value}>
            <Leaf value={value} />
          </b>
        </p>
      );
    };
    class Class extends React.Component<any, any> {
      state: any = {derived: null};
      static getDerivedStateFromProps(props) {
        return {derived: props.value};
      }
      render() {
        Scheduler.unstable_advanceTime(100);
        return <u>{this.state.derived}</u>;
      }
    }
    const Same = React.memo(() => {
      Scheduler.unstable_advanceTime(1000);
      return <s>same</s>;
    });
    mount(value => (
      <div>
        <Wrapper value={value} />
        <Class value={value} />
        <Same />
      </div>
    ));
    const rendered = profile(() => set(1));
    expect(Object.keys(rendered).sort()).toEqual([
      'App',
      'Class',
      'Leaf',
      'Wrapper',
    ]);
    expect(rendered.Leaf).toEqual({
      actual: 1,
      self: 1,
      props: ['value'],
      state: null,
      didHooksChange: false,
    });
    expect(rendered.Wrapper.actual).toBe(11);
    expect(rendered.Wrapper.self).toBe(10);
    expect(rendered.Wrapper.props).toEqual(['value']);
    expect(rendered.Class.actual).toBe(100);
    expect(rendered.Class.props).toEqual(['value']);
    expect(rendered.Class.state).toEqual(['derived']);
    expect(rendered.App.actual).toBe(111);
    expect(rendered.App.self).toBe(0);
  });

  // @reactVersion >= 18.0
  it('records a memo component that rendered', () => {
    const Memo = React.memo(
      function Compared({value}) {
        Scheduler.unstable_advanceTime(1);
        return <i>{value}</i>;
      },
      (previous, next) => previous.value === next.value,
    );
    mount(value => (
      <div>
        <Memo value={value} />
        <Memo value="same" />
      </div>
    ));
    const ids = Array.from({length: store.numElements}, (_, i) =>
      store.getElementAtIndex(i),
    )
      // The component inside of each is there too.
      .filter(element => element.type === ElementTypeMemo)
      .map(element => element.id);
    for (let i = 1; i < 4; i++) {
      utils.act(() => store.profilerStore.startProfiling());
      utils.act(() => set(i));
      utils.act(() => store.profilerStore.stopProfiling());
      const {commitData} = store.profilerStore.getDataForRoot(store.roots[0]);
      expect(commitData).toHaveLength(1);
      expect(commitData[0].fiberActualDurations.get(ids[0])).toBe(1);
      expect(commitData[0].fiberActualDurations.has(ids[1])).toBe(false);
    }
  });

  // @reactVersion >= 18.0
  it('shows components that were added and how long they took', () => {
    const Leaf = () => {
      Scheduler.unstable_advanceTime(1);
      return <i>leaf</i>;
    };
    const Added = () => {
      Scheduler.unstable_advanceTime(10);
      return (
        <b>
          <Leaf />
        </b>
      );
    };
    const Row = ({value}) => {
      Scheduler.unstable_advanceTime(100);
      return <p>{value % 2 === 1 ? <Added /> : null}</p>;
    };
    mount(value => <Row value={value} />);
    const before = printStore(store);
    expect(before).not.toContain('<Added>');
    const rendered = profile(() => set(1));
    expect(printStore(store)).toContain('<Added>');
    expect(printStore(store)).toContain('<Leaf>');
    expect(rendered.Row.actual).toBe(111);
    expect(rendered.Row.self).toBe(100);
    expect(rendered.Added.actual).toBe(11);
    expect(rendered.Added.self).toBe(10);
    expect(rendered.Leaf.actual).toBe(1);
    utils.act(() => set(2));
    expect(printStore(store)).toBe(before);
  });

  // @reactVersion >= 18.0
  it('shows elements that were added and removed', () => {
    const Leaf = () => 'leaf';
    // Elements are only shown without the filter for them.
    store.componentFilters = [];
    mount(value => (
      <section>
        <div title={value}>
          {value % 2 === 1 ? <b>added</b> : null}
          <Leaf />
        </div>
      </section>
    ));
    const before = printStore(store);
    expect(before).not.toContain('<b>');
    for (let i = 1; i < 5; i++) {
      utils.act(() => set(i));
      const after = printStore(store);
      if (i % 2 === 1) {
        expect(after).toContain('<b>');
        expect(after.indexOf('<b>')).toBeLessThan(after.indexOf('<Leaf>'));
      } else {
        expect(after).toBe(before);
      }
    }
  });

  // @reactVersion >= 18.0
  it('shows elements, and keeps them if something is added next to them', () => {
    store.componentFilters = [];
    const Leaf = () => 'leaf';
    mount(value => (
      <section>
        <div>
          <b title={value}>text</b>
          <i>
            <u /> text
          </i>
          {value > 1 ? <Leaf /> : null}
        </div>
      </section>
    ));
    const before = printStore(store);
    expect(before).toContain('<b>');
    expect(before).toContain('<u>');
    const getElements = () =>
      Array.from({length: store.numElements}, (_, i) =>
        store.getElementAtIndex(i),
      ).filter(element => element.displayName !== 'Leaf');
    const getIDs = () => getElements().map(element => element.id);
    const ids = getIDs();
    const getTitle = () => {
      const {id} = getElements().find(({displayName}) => displayName === 'b');
      const {rendererInterfaces} = global.__REACT_DEVTOOLS_GLOBAL_HOOK__;
      const renderer = Array.from(rendererInterfaces.values())[0];
      return renderer.inspectElement(1, id, null, true).value.props.data.title;
    };
    expect(getTitle()).toBe(0);
    utils.act(() => set(1));
    expect(printStore(store)).toBe(before);
    expect(getIDs()).toEqual(ids);
    expect(getTitle()).toBe(1);
    utils.act(() => set(2));
    expect(printStore(store)).toContain('<Leaf>');
    expect(getIDs()).toEqual(ids);
    expect(getTitle()).toBe(2);
  });

  // @reactVersion >= 19.0
  it('updates what is inside of a Suspense boundary', () => {
    const Leaf = ({value}) => <i>{value}</i>;
    mount(value => (
      <div>
        <React.Suspense name="boundary" fallback={null}>
          <Leaf value={value} />
          {value % 2 === 1 ? <Leaf key="added" value={value} /> : null}
        </React.Suspense>
      </div>
    ));
    const before = printStore(store);
    for (let i = 1; i < 6; i++) {
      utils.act(() => set(i));
      const after = printStore(store);
      if (i % 2 === 1) {
        expect(after).toContain('<Leaf key="added">');
      } else {
        expect(after).toBe(before);
      }
    }
  });

  // @reactVersion >= 19.0
  it('shows a boundary that suspends again next to one that only updates', async () => {
    const resolvers = [];
    const promises = [0, 1].map(
      i => new Promise(resolve => (resolvers[i] = () => resolve('data'))),
    );
    const Data = ({value}) => React.use(promises[value >> 1]);
    const Leaf = ({value}) => <i>{value}</i>;
    const app = createApp(value => (
      <div>
        <React.Suspense name="suspends" fallback={<em />}>
          <Data value={value} />
        </React.Suspense>
        <React.Suspense name="updates" fallback={null}>
          <Leaf value={value} />
        </React.Suspense>
      </div>
    ));
    await utils.actAsync(() => render(app));
    await utils.actAsync(() => resolvers[0]());
    const before = printStore(store);
    expect(before).toContain('<Data>');
    expect(before).toContain('<Leaf>');
    await utils.actAsync(() => set(1));
    expect(printStore(store)).toBe(before);
    await utils.actAsync(() => set(2));
    expect(printStore(store)).not.toContain('<Data>');
    expect(printStore(store)).toContain('<Leaf>');
    await utils.actAsync(() => resolvers[1]());
    expect(printStore(store)).toBe(before);
    await utils.actAsync(() => set(3));
    expect(printStore(store)).toBe(before);
  });

  // @reactVersion >= 18.0
  it('keeps what is inside of a hidden element if only its props changed', () => {
    const Same = React.memo(function Same() {
      return <i />;
    });
    // Elements are filtered by default.
    mount(value => (
      <section>
        <p title={value}>
          <Same />
          <Same />
        </p>
      </section>
    ));
    const before = printStore(store);
    const ids = [1, 2].map(i => store.getElementAtIndex(i).id);
    for (let i = 1; i < 4; i++) {
      utils.act(() => set(i));
      expect(printStore(store)).toBe(before);
      expect([1, 2].map(j => store.getElementAtIndex(j).id)).toEqual(ids);
    }
  });

  // @reactVersion >= 18.0
  it('keeps elements next to something that is added and removed', () => {
    const Leaf = ({value}) => <i>{value}</i>;
    // Elements are filtered by default.
    mount(value => (
      <section>
        <p>
          <b>
            <u /> text
          </b>
          text
        </p>
        <Leaf value={value} />
        {value > 1 ? <Leaf key="added" value={value} /> : null}
      </section>
    ));
    const before = printStore(store);
    utils.act(() => set(1));
    expect(printStore(store)).toBe(before);
    utils.act(() => set(2));
    expect(printStore(store)).toContain('<Leaf key="added">');
    utils.act(() => set(3));
    expect(printStore(store)).toContain('<Leaf key="added">');
    utils.act(() => set(0));
    expect(printStore(store)).toBe(before);
  });

  // @reactVersion >= 18.0
  it('finds the component of elements that were added', () => {
    const App = ({value}) => (
      <section>
        {value > 0 ? <b title={value} /> : null}
        <p>
          {value > 1 ? (
            <i>
              <u />
            </i>
          ) : null}
        </p>
      </section>
    );
    for (let i = 0; i < 4; i++) {
      utils.act(() => render(<App value={i} />));
      const app = store.getElementAtIndex(0).id;
      getContainer()
        .querySelectorAll('*')
        .forEach(node => {
          expect(global.agent.getIDForHostInstance(node)?.id).toBe(app);
        });
    }
    utils.act(() => render(null));
    expect(store.numElements).toBe(0);
    // Without any component.
    utils.act(() => render(<p title="p" />));
    expect(store.roots).toHaveLength(1);
    utils.act(() => render(null));
    expect(store.roots).toHaveLength(0);
  });

  // @reactVersion >= 18.0
  it('shows what is in elements after their filter was turned off', () => {
    mount(value => (
      <section>
        <p title={value}>
          <b>
            <u>{value}</u>
          </b>
        </p>
      </section>
    ));
    utils.act(() => set(1));
    const getComponentOf = node => {
      const match = global.agent.getIDForHostInstance(node);
      return store.getElementByID(match.id).displayName;
    };
    const element = getContainer().querySelector('u');
    expect(printStore(store)).not.toContain('<u>');
    expect(getComponentOf(element)).toBe('App');

    const filters = store.componentFilters;
    utils.act(() => {
      store.componentFilters = [];
    });
    expect(printStore(store)).toContain('<u>');
    expect(getComponentOf(element)).toBe('u');
    utils.act(() => set(2));
    expect(printStore(store)).toContain('<u>');

    utils.act(() => {
      store.componentFilters = filters;
    });
    expect(printStore(store)).not.toContain('<u>');
    utils.act(() => set(3));
    expect(getComponentOf(element)).toBe('App');
  });

  // @reactVersion >= 18.0
  it('shows a component that was added to an element', () => {
    const Leaf = ({value}) => <i>{value}</i>;
    mount(value => (
      <section>
        <p>
          <b title={value}>
            <u />
            <a>{value > 1 ? <Leaf value={value} /> : null}</a>
          </b>
          text
        </p>
      </section>
    ));
    const before = printStore(store);
    [1, 2, 3, 0, 1, 2].forEach(value => {
      utils.act(() => set(value));
      if (value > 1) {
        expect(printStore(store)).toContain('<Leaf>');
      } else {
        expect(printStore(store)).toBe(before);
      }
    });
  });

  it('adds time from separate branches below unchanged components', () => {
    const setters = [];
    const Counter = ({index}) => {
      const [value, update] = React.useState(0);
      setters[index] = update;
      Scheduler.unstable_advanceTime(index + 1);
      return <b>{value}</b>;
    };
    const Wrapper = ({children}) => <div>{children}</div>;
    const children = (
      <Wrapper>
        <Wrapper>
          <Counter index={0} />
          <Counter index={1} />
        </Wrapper>
        <Wrapper>
          <Counter index={2} />
        </Wrapper>
      </Wrapper>
    );
    mount(value => {
      Scheduler.unstable_advanceTime(10);
      return <section title={value}>{children}</section>;
    });
    const rendered = profile(() => {
      set(1);
      setters.forEach(update => update(1));
    });
    expect(Object.keys(rendered).sort()).toEqual(['App', 'Counter']);
    expect(rendered.App.actual).toBe(16);
    expect(rendered.App.self).toBe(10);
    expect(getContainer().textContent).toBe('111');
  });

  // @reactVersion >= 18.0
  it('records an update inside of components that have nothing to do', () => {
    const Added = () => {
      Scheduler.unstable_advanceTime(2);
      return <i />;
    };
    const Counter = () => {
      const [value, setValue] = React.useState(0);
      set = set || setValue;
      Scheduler.unstable_advanceTime(1);
      return <b title={value}>{value % 2 === 1 ? <Added /> : null}</b>;
    };
    const Unchanged = ({children}) => {
      Scheduler.unstable_advanceTime(10);
      return <p>{children}</p>;
    };
    set = null;
    utils.act(() =>
      render(
        <section>
          <Unchanged>
            <div>
              <Unchanged>
                <Counter />
              </Unchanged>
            </div>
            <Unchanged />
          </Unchanged>
        </section>,
      ),
    );
    const before = printStore(store);
    expect(before).not.toContain('<Added>');
    for (let value = 1; value < 5; value++) {
      const rendered = profile(() => set(value));
      const isAdded = value % 2 === 1;
      expect(Object.keys(rendered).sort()).toEqual(
        isAdded ? ['Added', 'Counter'] : ['Counter'],
      );
      expect(rendered.Counter.didHooksChange).toBe(true);
      expect(rendered.Counter.self).toBe(1);
      expect(rendered.Counter.actual).toBe(isAdded ? 3 : 1);
      if (isAdded) {
        expect(printStore(store)).toContain('<Added>');
      } else {
        expect(printStore(store)).toBe(before);
      }
    }
  });
});

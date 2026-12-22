/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @emails react-core
 * @jest-environment node
 */

'use strict';

let React;
let ReactNoop;
let Scheduler;
let act;
let ContinuousEventPriority;
let IdleEventPriority;

// Random apps that read two stores, and random updates to them. Next to the components
// that read the stores, one has the same state in useReducer, and gets the same updates
// at the same time. So on every page it says what the others have to show.
//
// CONCURRENT_STORES_FUZZ_SEED runs a single case, and CONCURRENT_STORES_FUZZ_COUNT more
// of them.
const FIRST_SEED = +(process.env.CONCURRENT_STORES_FUZZ_SEED || 0);
const COUNT = process.env.CONCURRENT_STORES_FUZZ_SEED
  ? 1
  : +(process.env.CONCURRENT_STORES_FUZZ_COUNT || 150);
const CHUNK = 25;

describe('ReactConcurrentStoresFuzz', () => {
  beforeEach(() => {
    jest.resetModules();
    React = require('react');
    ReactNoop = require('react-noop-renderer');
    Scheduler = require('scheduler');
    ({act} = require('internal-test-utils'));
    ({
      ContinuousEventPriority,
      IdleEventPriority,
    } = require('react-reconciler/constants'));
  });

  function createRandom(seed) {
    let state = (seed + 1) * 2654435761;
    return max => {
      state = (state + 0x6d2b79f5) | 0;
      let t = Math.imul(state ^ (state >>> 15), 1 | state);
      t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
      return ((t ^ (t >>> 14)) >>> 0) % max;
    };
  }

  // The order matters, and some of them don't change some of the selections.
  function reducer(state, action) {
    const value = state[action.key];
    const next =
      action.type === 'add'
        ? (value + action.by) % 1000
        : (value * action.by) % 1000;
    return next === value ? state : {...state, [action.key]: next};
  }

  function createStore(isReplayable) {
    let state = {a: 1, b: 1};
    const listeners = new Set();
    return {
      getState: () => state,
      reducer: isReplayable ? reducer : undefined,
      dispatch(action) {
        state = reducer(state, action);
        listeners.forEach(listener => listener(action));
      },
      subscribe(listener) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      listeners,
    };
  }

  const selectors = {
    all: state => state.a + ',' + state.b,
    a: state => state.a,
    b: state => state.b,
    isEven: state => state.a % 2 === 0,
    // Two updates can change this together if neither does on its own.
    isLarge: state => state.a % 10 >= 5,
    // Listens to the store, but never has to render.
    nothing: state => null,
  };

  async function run(callback) {
    Scheduler.unstable_clearLog();
    await act(callback);
    Scheduler.unstable_clearLog();
  }

  async function runCase(seed, stats) {
    const random = createRandom(seed);
    const isReplayable = random(4) !== 0;
    const isStrict = random(4) === 0;
    const alwaysReads = isReplayable && random(2) === 0 ? 'nothing' : 'state';
    const stores = [createStore(isReplayable), createStore(isReplayable)];
    const {
      Activity,
      StrictMode,
      Suspense,
      memo,
      useInsertionEffect,
      useReducer,
      useState,
      unstable_useStore: useStore,
    } = React;

    const dispatchToModel = [];
    function Model({index}) {
      const [state, dispatch] = useReducer(reducer, {a: 1, b: 1});
      dispatchToModel[index] = dispatch;
      Scheduler.log('model');
      return <model prop={JSON.stringify([index, state])} />;
    }

    const pending = new Map();
    const loaded = new Map();
    function load(key) {
      const promise = loaded.get(key);
      if (promise !== undefined) {
        React.use(promise);
        return;
      }
      let entry = pending.get(key);
      if (entry === undefined) {
        entry = {};
        entry.promise = new Promise(resolve => (entry.resolve = resolve));
        pending.set(key, entry);
      }
      stats.suspended++;
      React.use(entry.promise);
    }

    const setters = {};
    const Reader = memo(function Reader({id, index, name, isInline, suspends}) {
      const selector = selectors[name];
      const value = useStore(
        stores[index],
        name === 'state'
          ? undefined
          : isInline
            ? state => selector(state)
            : selector,
      );
      Scheduler.log('reader');
      if (suspends) {
        load(id + ':' + String(name === 'state' ? value.a : value));
      }
      return <reader prop={JSON.stringify([index, name, value])} />;
    });

    const names = ['state', 'all', 'a', 'b', 'isEven', 'isLarge'];
    let lastId = 0;
    function createNode(depth) {
      const id = ++lastId;
      const kind = depth > 3 ? 0 : random(6);
      if (kind <= 1) {
        const props = {
          id,
          index: random(2),
          name: names[random(names.length)],
          isInline: random(2) === 0,
          suspends: random(4) === 0,
        };
        return <Reader key={id} {...props} />;
      }
      const children = [];
      for (let i = random(3) + 1; i > 0; i--) {
        children.push(createNode(depth + 1));
      }
      if (kind === 2) {
        return (
          <Suspense key={id} fallback={createNode(4)}>
            {children}
          </Suspense>
        );
      }
      // Switches between three things: another selector or store, nothing, and children.
      const other = [createNode(depth + 1), null, children];
      const isActivity = kind === 3;
      const Switch = function () {
        const [state, setState] = useState(random(3));
        useInsertionEffect(() => {
          setters[id] = setState;
          return () => {
            delete setters[id];
          };
        }, []);
        if (isActivity) {
          return (
            <Activity mode={state === 0 ? 'hidden' : 'visible'}>
              {children}
            </Activity>
          );
        }
        return other[state];
      };
      return <Switch key={id} />;
    }

    const root = ReactNoop.createRoot();
    let app = (
      <>
        <Model index={0} />
        <Model index={1} />
        {[0, 1].map(index => (
          <Reader key={index} id={index} index={index} name={alwaysReads} />
        ))}
        <Suspense fallback={null}>{createNode(0)}</Suspense>
        <Suspense fallback={null}>{createNode(0)}</Suspense>
      </>
    );
    if (isStrict) {
      app = <StrictMode>{app}</StrictMode>;
    }

    const steps = [];
    function check() {
      const models = [];
      const readers = [];
      const visit = node => {
        if (Array.isArray(node)) {
          node.forEach(visit);
        } else if (node !== null && typeof node === 'object') {
          if (node.props.hidden) {
            return;
          }
          if (node.type === 'model') {
            const [index, state] = JSON.parse(node.props.prop);
            models[index] = state;
          } else if (node.type === 'reader') {
            readers.push(JSON.parse(node.props.prop));
          }
          visit(node.props.children);
        }
      };
      visit(root.getChildrenAsJSX());
      // Without a reducer, an urgent update shows the pending ones too. Then they only
      // have to agree with each other.
      const expected = isReplayable ? models : [];
      if (!isReplayable) {
        readers.forEach(([index, name, value]) => {
          if (name === 'state') {
            expected[index] = value;
          }
        });
      }
      readers.forEach(([index, name, value]) => {
        const state = expected[index];
        const expectedValue = name === 'state' ? state : selectors[name](state);
        stats.checked++;
        if (JSON.stringify(value) !== JSON.stringify(expectedValue)) {
          throw new Error(
            `Seed ${seed}: ${name} of store ${index} is ` +
              `${JSON.stringify(value)}, expected ` +
              `${JSON.stringify(expectedValue)}, after:\n${steps.join('\n')}`,
          );
        }
      });
      if (
        readers.length > 0 &&
        JSON.stringify(models[0]) !== JSON.stringify(stores[0].getState())
      ) {
        stats.behind++;
      }
    }

    function update() {
      switch (random(4)) {
        case 0: {
          const ids = Object.keys(setters);
          if (ids.length > 0) {
            const id = ids[random(ids.length)];
            const value = random(3);
            steps.push(`  set ${id} to ${value}`);
            setters[id](value);
          }
          break;
        }
        default: {
          const index = random(2);
          const action = {
            type: random(2) === 0 ? 'add' : 'multiply',
            key: random(2) === 0 ? 'a' : 'b',
            by: random(4),
          };
          steps.push(`  store ${index}: ${JSON.stringify(action)}`);
          stores[index].dispatch(action);
          dispatchToModel[index](action);
        }
      }
    }
    function updateSeveral() {
      for (let i = random(3) + 1; i > 0; i--) {
        update();
      }
    }

    const actions = [];
    async function finishActions() {
      actions.forEach(resolve => resolve());
      actions.length = 0;
      await null;
      await null;
    }

    await run(() => root.render(app));
    check();

    await run(async () => {
      for (let i = 0; i < 25; i++) {
        const kind = random(12);
        steps.push(
          [
            'transition',
            'transition',
            'sync',
            'default',
            'continuous',
            'some work',
            'some work',
            'resolve',
            'all work',
            'idle',
            'action',
            'finish actions',
          ][kind],
        );
        switch (kind) {
          case 0:
          case 1:
            React.startTransition(updateSeveral);
            break;
          case 2:
            ReactNoop.flushSync(updateSeveral);
            break;
          case 3:
            updateSeveral();
            break;
          case 4:
            ReactNoop.unstable_runWithPriority(
              ContinuousEventPriority,
              updateSeveral,
            );
            break;
          case 5:
          case 6:
            await null;
            Scheduler.unstable_flushNumberOfYields(random(4) + 1);
            break;
          case 7: {
            const keys = Array.from(pending.keys());
            if (keys.length > 0) {
              const key = keys[random(keys.length)];
              const entry = pending.get(key);
              loaded.set(key, entry.promise);
              entry.resolve();
              pending.delete(key);
              await null;
            }
            break;
          }
          case 8:
            await null;
            Scheduler.unstable_flushAllWithoutAsserting();
            break;
          case 9:
            ReactNoop.unstable_runWithPriority(
              IdleEventPriority,
              updateSeveral,
            );
            break;
          case 10:
            stats.actions++;
            React.startTransition(async () => {
              updateSeveral();
              await new Promise(resolve => actions.push(resolve));
              React.startTransition(updateSeveral);
            });
            break;
          case 11:
            await finishActions();
        }
        check();
      }
    });
    check();
    steps.push('resolve all');
    await run(finishActions);
    check();
    for (let i = 0; pending.size > 0; i++) {
      if (i > 100) {
        throw new Error(`Seed ${seed}: doesn't finish`);
      }
      await run(() => {
        pending.forEach((entry, key) => {
          loaded.set(key, entry.promise);
          entry.resolve();
        });
        pending.clear();
      });
      check();
    }
    // Everything is shown in the end.
    stores.forEach((store, index) => {
      const shown = root
        .getChildrenAsJSX()
        .props.children.filter(child => child.type === 'model')
        .map(child => JSON.parse(child.props.prop))
        .find(model => model[0] === index);
      if (JSON.stringify(shown[1]) !== JSON.stringify(store.getState())) {
        throw new Error(`Seed ${seed}: an update to store ${index} is missing`);
      }
      if (store.listeners.size !== 1) {
        throw new Error(`Seed ${seed}: ${store.listeners.size} listeners`);
      }
    });
    await run(() => root.render(null));
    stores.forEach(store => {
      if (store.listeners.size !== 0) {
        throw new Error(`Seed ${seed}: still listens to the store`);
      }
    });
  }

  for (let start = 0; start < COUNT; start += CHUNK) {
    // @gate enableConcurrentStores
    it(`shows the same as useReducer, from ${FIRST_SEED + start}`, async () => {
      const stats = {checked: 0, behind: 0, suspended: 0, actions: 0};
      for (let i = start; i < Math.min(start + CHUNK, COUNT); i++) {
        await runCase(FIRST_SEED + i, stats);
      }
      if (COUNT > 1) {
        // Otherwise this doesn't test anything.
        expect(stats.checked).toBeGreaterThan(1000);
        expect(stats.behind).toBeGreaterThan(50);
        expect(stats.actions).toBeGreaterThan(20);
        expect(stats.suspended).toBeGreaterThan(20);
      }
    }, 60000);
  }
});

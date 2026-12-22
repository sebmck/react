/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @emails react-core
 */

'use strict';

// Moves random components to random places, and compares with a model that only has these
// rules:
//
// - Something keeps its state and its node for as long as each update has it somewhere.
// - Its effects are connected if it isn't in a hidden Activity, and only run if that
//   changes.
// - It reads the context of the place where it is now.
//
// More seeds: MOVABLE_SEEDS=1-1000 node scripts/jest/jest-cli.js ReactDOMMovableFuzz

// It's not in the stable builds.
const isSupported = require('react').unstable_Movable !== undefined;

const [firstSeed, lastSeed] = (process.env.MOVABLE_SEEDS || '1-40')
  .split('-')
  .map(Number);
const SLOTS = 3;
const STEPS = 12;
const NAMES = ['a', 'b', 'c', 'd', 'e'];

(isSupported ? describe : describe.skip)('ReactDOMMovable (random)', () => {
  let React;
  let ReactDOM;
  let ReactDOMClient;
  let Scheduler;
  let act;
  let container;

  beforeEach(() => {
    jest.resetModules();
    React = require('react');
    ReactDOM = require('react-dom');
    ReactDOMClient = require('react-dom/client');
    Scheduler = require('scheduler');
    const internalAct = require('internal-test-utils').act;
    act = async callback => {
      Scheduler.unstable_clearLog();
      await internalAct(callback);
      Scheduler.unstable_clearLog();
    };
    container = document.createElement('div');
    document.body.appendChild(container);
  });

  afterEach(() => {
    delete Element.prototype.moveBefore;
    document.body.removeChild(container);
    expect(document.body.childNodes.length).toBe(0);
  });

  function createRandom(seed) {
    let state = Math.imul(seed, 2654435761);
    const next = () => {
      state = (state + 0x6d2b79f5) | 0;
      let t = Math.imul(state ^ (state >>> 15), 1 | state);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    return {
      chance: probability => next() < probability,
      int: max => Math.floor(next() * max),
    };
  }

  // The names that are left are used once each.
  function createNodes(random, names, depth, canHide) {
    const nodes = [];
    const count = depth > 3 ? 0 : random.int(4);
    for (let i = 0; i < count; i++) {
      const key = 'k' + random.int(6);
      if (nodes.some(node => node.key === key)) {
        continue;
      }
      if (names.length > 0 && random.chance(0.4)) {
        const [name] = names.splice(random.int(names.length), 1);
        const children = createNodes(random, names, depth + 1, canHide);
        nodes.push({type: 'movable', key, name, children});
        continue;
      }
      const type = [
        'div',
        'article',
        'component',
        'fragment',
        'theme',
        'activity',
      ][random.int(6)];
      nodes.push({
        type,
        key,
        value: random.int(3),
        hidden: canHide && random.chance(0.4),
        children: createNodes(random, names, depth + 1, canHide),
      });
    }
    return nodes;
  }

  async function run(seed, {duplicates, preserve, strict}) {
    const random = createRandom(seed);
    const {
      unstable_Movable: Movable,
      Activity,
      Suspense,
      memo,
      use,
      useContext,
      useEffect,
      useLayoutEffect,
      useState,
      startTransition,
    } = React;
    if (preserve) {
      Element.prototype.moveBefore = function (node, before) {
        if (!this.isConnected || !node.isConnected) {
          throw new Error('HierarchyRequestError');
        }
        this.insertBefore(node, before);
      };
    }
    const Theme = React.createContext('none');
    // What the effects say, by name.
    const layout = {};
    const passive = {};
    let runs = 0;
    const setters = {};
    const setSlots = [];

    const Reader = memo(() => {
      Scheduler.log('render');
      return <u>{useContext(Theme)}</u>;
    });
    const Counter = ({name, children}) => {
      Scheduler.log('render');
      const [count, setCount] = useState(0);
      useLayoutEffect(() => {
        runs++;
        setters[name] = setCount;
        layout[name] = (layout[name] || 0) + 1;
        return () => {
          layout[name]--;
        };
      }, [name]);
      useEffect(() => {
        runs++;
        passive[name] = (passive[name] || 0) + 1;
        return () => {
          passive[name]--;
        };
      }, [name]);
      return (
        <b id={name}>
          {count}
          <Reader />
          {children}
        </b>
      );
    };
    const Component = ({children}) => {
      Scheduler.log('render');
      return children;
    };
    const Data = ({promise}) => {
      use(promise);
      return null;
    };
    // Often the element is the same as before.
    const cache = new Map();
    const toElements = nodes => {
      const id = JSON.stringify(nodes);
      if (!cache.has(id)) {
        cache.set(id, nodes.map(toElement));
      }
      return cache.get(id);
    };
    const toElement = ({type, key, name, value, hidden, children}) => {
      const content = toElements(children);
      switch (type) {
        case 'movable':
          return (
            <Movable key={key} name={name}>
              <Counter name={name}>{content}</Counter>
            </Movable>
          );
        case 'component':
          return <Component key={key}>{content}</Component>;
        case 'fragment':
          return <React.Fragment key={key}>{content}</React.Fragment>;
        case 'theme':
          return (
            <Theme key={key} value={value}>
              {content}
            </Theme>
          );
        case 'activity':
          return (
            <Activity key={key} mode={hidden ? 'hidden' : 'visible'}>
              {content}
            </Activity>
          );
        default:
          return React.createElement(type, {key}, content);
      }
    };
    const Slot = memo(({index}) => {
      const [content, setContent] = useState(null);
      setSlots[index] = setContent;
      return <section>{content}</section>;
    });

    const root = ReactDOMClient.createRoot(container, {
      unstable_strictMode: strict,
    });
    await act(() =>
      root.render(
        <main>
          {Array.from({length: SLOTS}, (_, index) => (
            <Slot key={index} index={index} />
          ))}
        </main>,
      ),
    );

    // The model.
    let counts = {};
    let elements = {};
    const toHTML = (nodes, theme, isHidden, isNodeHidden, places) =>
      nodes
        .map(({type, name, value, hidden, children}) => {
          const attribute = isNodeHidden ? ' hidden' : '';
          switch (type) {
            case 'movable':
              places[name] = {isHidden};
              return (
                `<b id="${name}"${attribute}>${counts[name] || 0}<u>${theme}</u>` +
                `${toHTML(children, theme, isHidden, false, places)}</b>`
              );
            case 'theme':
              return toHTML(children, value, isHidden, isNodeHidden, places);
            case 'activity':
              return toHTML(
                children,
                theme,
                isHidden || hidden,
                isNodeHidden || hidden,
                places,
              );
            case 'component':
            case 'fragment':
              return toHTML(children, theme, isHidden, isNodeHidden, places);
            default:
              return (
                `<${type}${attribute}>` +
                `${toHTML(children, theme, isHidden, false, places)}</${type}>`
              );
          }
        })
        .join('');

    let slots = Array.from({length: SLOTS}, () => []);
    let previousPlaces = {};
    for (let step = 0; step < STEPS; step++) {
      const isTransition = random.chance(0.5);
      const isInterrupted = isTransition && random.chance(0.6);
      // If a new place is hidden and also suspends, nothing knows about it. See
      // checkMoves.
      const isSuspended = isTransition && random.chance(0.3);
      const names = duplicates ? NAMES.concat(NAMES) : NAMES.slice();
      const nextSlots = slots.map(() => null);
      for (let i = 0; i < SLOTS; i++) {
        const index = (i + step) % SLOTS;
        nextSlots[index] = createNodes(random, names, 0, !isSuspended);
      }
      let resolve;
      const promise = new Promise(r => (resolve = r));
      const update = () =>
        nextSlots.forEach((nodes, index) => {
          if (JSON.stringify(nodes) !== JSON.stringify(slots[index])) {
            const content = toElements(nodes);
            setSlots[index](
              isSuspended ? (
                <Suspense key="suspense" fallback="Loading">
                  {content}
                  <Data promise={promise} />
                </Suspense>
              ) : (
                content
              ),
            );
          }
        });
      const visible = Object.keys(previousPlaces).filter(
        name => !previousPlaces[name].isHidden,
      );
      const increment = () => {
        if (visible.length > 0 && !duplicates) {
          const name = visible[random.int(visible.length)];
          counts[name] = (counts[name] || 0) + 1;
          ReactDOM.flushSync(() => setters[name](count => count + 1));
        }
      };
      const runsBefore = runs;

      if (isTransition) {
        if (isInterrupted) {
          const wasActEnvironment = global.IS_REACT_ACT_ENVIRONMENT;
          global.IS_REACT_ACT_ENVIRONMENT = false;
          startTransition(update);
          await null;
          Scheduler.unstable_flushNumberOfYields(1 + random.int(8));
          increment();
          await null;
          Scheduler.unstable_flushNumberOfYields(1 + random.int(4));
          increment();
          global.IS_REACT_ACT_ENVIRONMENT = wasActEnvironment;
        } else {
          await act(() => startTransition(update));
        }
        await act(() => {});
        await act(() => resolve());
        await act(() => {});
      } else {
        await act(update);
      }

      const places = {};
      toHTML([].concat(...nextSlots), 'none', false, false, places);
      // It forgets what isn't there anymore.
      const nextCounts = {};
      Object.keys(places).forEach(name => {
        nextCounts[name] = name in previousPlaces ? counts[name] || 0 : 0;
      });
      counts = nextCounts;
      const expected = nextSlots
        .map(
          nodes =>
            `<section>${toHTML(nodes, 'none', false, false, {})}</section>`,
        )
        .join('');
      const actual = container.firstChild.innerHTML
        .replace(/ style="display: none;"/g, ' hidden')
        .replace(/ style=""/g, '');
      const where = `seed ${seed}, step ${step}: `;
      if (duplicates) {
        // Which one of them has the state isn't a part of the model.
        console.error.mockClear();
        expect(where + actual.replace(/>\d+<u>/g, '>0<u>')).toBe(
          where + expected.replace(/>\d+<u>/g, '>0<u>'),
        );
      } else {
        expect(where + actual).toBe(where + expected);
        let expectedRuns = 0;
        const nextElements = {};
        NAMES.forEach(name => {
          const isVisible = name in places && !places[name].isHidden;
          const wasVisible =
            name in previousPlaces && !previousPlaces[name].isHidden;
          const effects = `${name} ${isVisible ? 1 : 0}`;
          expect(`${where}layout ${name} ${layout[name] || 0}`).toBe(
            `${where}layout ${effects}`,
          );
          expect(`${where}passive ${name} ${passive[name] || 0}`).toBe(
            `${where}passive ${effects}`,
          );
          if (isVisible && !wasVisible) {
            expectedRuns += 2;
          }
          const element = document.getElementById(name);
          if (name in places && name in previousPlaces) {
            const isSame = element === elements[name];
            expect(`${where}${name} ${isSame}`).toBe(`${where}${name} true`);
          }
          nextElements[name] = element;
        });
        elements = nextElements;
        if (!strict) {
          expect(`${where}effects ${runs - runsBefore}`).toBe(
            `${where}effects ${expectedRuns}`,
          );
        }
      }
      slots = nextSlots;
      previousPlaces = places;
      const mounted = Object.keys(places).filter(
        name => !places[name].isHidden,
      );
      if (mounted.length > 0 && !duplicates && random.chance(0.5)) {
        const name = mounted[random.int(mounted.length)];
        counts[name]++;
        await act(() => setters[name](count => count + 1));
      }
    }
    await act(() => root.unmount());
    NAMES.forEach(name => {
      expect(layout[name] || 0).toBe(0);
      expect(passive[name] || 0).toBe(0);
    });
    if (duplicates) {
      console.error.mockClear();
    }
  }

  for (let seed = firstSeed; seed <= lastSeed; seed++) {
    it(`moves like the model, seed ${seed}`, async () => {
      await run(seed, {preserve: seed % 2 === 0, strict: seed % 5 === 0});
    });
    if (seed % 4 === 0) {
      it(`renders the same with duplicate names, seed ${seed}`, async () => {
        const previousError = console.error;
        console.error = jest.fn();
        try {
          await run(seed, {duplicates: true});
        } finally {
          console.error = previousError;
        }
      });
    }
  }
});

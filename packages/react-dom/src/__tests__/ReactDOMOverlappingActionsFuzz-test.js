/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @emails react-core
 */

'use strict';

// Runs random overlapping Actions, and after every step compares the page with
// a simple model of the rules. Set SEED to look at one case, or SEEDS to try more.
describe('ReactDOMOverlappingActionsFuzz', () => {
  const QUEUES = ['p', 'q', 'r'];
  const HOOKS = ['a', 'b', 'c'];
  // If all the lanes are in use, a new transition has to share one. Every event with
  // something that still waits uses a lane.
  const MAX_LANES = 10;

  let React;
  let ReactDOMClient;
  let act;
  let container;

  function setup() {
    jest.resetModules();
    global.IS_REACT_ACT_ENVIRONMENT = true;
    React = require('react');
    ReactDOMClient = require('react-dom/client');
    act = require('internal-test-utils').act;
    container = document.createElement('div');
    document.body.appendChild(container);
  }

  function createRandom(seed) {
    let state = Math.imul(seed, 2654435761);
    const next = () => {
      state = (state + 0x6d2b79f5) | 0;
      let t = Math.imul(state ^ (state >>> 15), 1 | state);
      t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    return {
      chance: probability => next() < probability,
      pick: array => array[Math.floor(next() * array.length)],
      upTo: max => Math.floor(next() * (max + 1)),
    };
  }

  // Updates that have to be shown together are in a group. A group is shown once
  // none of its Actions is running.
  function createModel() {
    let groups = [];
    let isInEvent = false;
    let currentGroup = null;
    const updates = new Map(QUEUES.map(name => [name, []]));
    const optimisticUpdates = new Map(QUEUES.map(name => [name, []]));
    const hooks = new Map(
      HOOKS.map(name => [name, {starts: [], hasFailed: false}]),
    );

    function resolve(group) {
      return group.mergedInto === null ? group : resolve(group.mergedInto);
    }
    const isRunning = group => resolve(group).running > 0;
    function merge(list) {
      const target = resolve(list[0]);
      list.forEach(item => {
        const group = resolve(item);
        if (group !== target) {
          target.running += group.running;
          group.mergedInto = target;
        }
      });
      return target;
    }
    function groupOfUpdate() {
      if (currentGroup === null && !isInEvent) {
        // It could be a part of anything that is running.
        const running = groups.filter(isRunning);
        if (running.length > 0) {
          return merge(running);
        }
      }
      if (currentGroup === null) {
        currentGroup = {running: 0, mergedInto: null};
        groups.push(currentGroup);
      }
      return currentGroup;
    }
    function add(list, update) {
      // Updates of the same state are shown in order, so it has to wait for the
      // earlier ones.
      const earlier = list
        .filter(({group}) => group !== null && isRunning(group))
        .map(({group}) => group);
      if (earlier.length > 0) {
        merge([update.group, ...earlier]);
      }
      list.push(update);
    }
    const isShown = ({group}) => group === null || !isRunning(group);

    return {
      areAllLanesInUse() {
        return groups.filter(isRunning).length >= MAX_LANES;
      },
      event(fn) {
        isInEvent = true;
        currentGroup = null;
        fn();
        isInEvent = false;
        currentGroup = null;
      },
      // Something that isn't an event: a timer, or the rest of an Action.
      task(fn) {
        currentGroup = null;
        fn();
        currentGroup = null;
      },
      // With a hook, it continues the Action that the hook has started. The
      // function returns the Action that it starts, if any.
      transition(hookName, fn) {
        const prevGroup = currentGroup;
        const hook = hookName === null ? null : hooks.get(hookName);
        let continuedStart;
        if (hook !== null && !isInEvent && prevGroup === null) {
          continuedStart = hook.starts.find(({group}) => isRunning(group));
          if (continuedStart !== undefined) {
            currentGroup = continuedStart.group;
          }
        }
        // The hook updates its pending state. Without a hook, it only matters what
        // the function updates.
        const group = hook === null ? null : groupOfUpdate();
        const action = fn();
        if (hook !== null && !hook.hasFailed) {
          if (continuedStart === undefined || action !== null) {
            add(hook.starts, {group, action});
          }
        }
        if (continuedStart !== undefined) {
          currentGroup = prevGroup;
        }
      },
      startAction() {
        const group = groupOfUpdate();
        resolve(group).running++;
        return {group, hasFailed: false};
      },
      finishAction(action, hasFailed) {
        action.hasFailed = hasFailed;
        resolve(action.group).running--;
      },
      update(queue, value) {
        add(updates.get(queue), {value, group: groupOfUpdate()});
      },
      urgentUpdate(queue, value) {
        updates.get(queue).push({value, group: null});
      },
      optimisticUpdate(queue, value) {
        optimisticUpdates.get(queue).push({value, group: groupOfUpdate()});
      },
      getPage() {
        groups = groups.filter(isRunning);
        const lines = QUEUES.map(name => {
          const shown = updates.get(name).filter(isShown);
          const optimistic = optimisticUpdates
            .get(name)
            .filter(update => !isShown(update));
          const print = list => list.map(({value}) => value).join(' ');
          return (
            `${name}: ${print(shown)} | ` + print([...shown, ...optimistic])
          );
        });
        hooks.forEach((hook, name) => {
          const shown = hook.starts.filter(isShown);
          const last = shown[shown.length - 1];
          if (last !== undefined && last.action !== null) {
            hook.hasFailed = hook.hasFailed || last.action.hasFailed;
          }
          const status = hook.hasFailed
            ? 'failed'
            : shown.length < hook.starts.length
              ? 'pending'
              : 'idle';
          lines.push(`${name}: ${status}`);
        });
        return lines.join('\n');
      },
    };
  }

  async function runSeed(seed) {
    setup();
    const random = createRandom(seed);
    const model = createModel();
    const log = [];
    // The Actions that wait for a response, by name.
    const waiting = new Map();
    const setters = {};
    const starts = {};
    let onClick;
    let count = 0;

    class ErrorBoundary extends React.Component {
      state = {hasFailed: false};
      static getDerivedStateFromError() {
        return {hasFailed: true};
      }
      render() {
        return this.state.hasFailed ? 'failed' : this.props.children;
      }
    }
    function Hook({name}) {
      const [isPending, start] = React.useTransition();
      starts[name] = start;
      return isPending ? 'pending' : 'idle';
    }
    const append = (list, value) => [...list, value];
    function Queue({name}) {
      const [list, setList] = React.useState([]);
      const [optimisticList, addOptimistic] = React.useOptimistic(list, append);
      setters[name] = {
        update: value => setList(prev => append(prev, value)),
        optimisticUpdate: addOptimistic,
      };
      return `${list.join(' ')} | ${optimisticList.join(' ')}`;
    }
    const root = ReactDOMClient.createRoot(container, {onCaughtError() {}});
    await act(() =>
      root.render(
        <>
          <button onClick={() => onClick()} />
          {QUEUES.map(name => (
            <p key={name}>
              {name + ': '}
              <Queue name={name} />
            </p>
          ))}
          {HOOKS.map(name => (
            <p key={name}>
              {name + ': '}
              <ErrorBoundary>
                <Hook name={name} />
              </ErrorBoundary>
            </p>
          ))}
        </>,
      ),
    );

    function check() {
      const page = Array.from(container.querySelectorAll('p'))
        .map(p => p.textContent)
        .join('\n');
      const expected = model.getPage();
      if (page !== expected) {
        throw new Error(
          `Seed ${seed}\n\nExpected:\n${expected}\n\nReceived:\n${page}\n\n${log.join('\n')}`,
        );
      }
    }

    // Everything below does the same thing in React and in the model.
    function update(kind) {
      const queue = random.pick(QUEUES);
      const value = String(++count);
      log.push(`    ${kind} ${queue} ${value}`);
      if (kind === 'urgent') {
        model.urgentUpdate(queue, value);
        setters[queue].update(value);
      } else if (kind === 'optimistic') {
        model.optimisticUpdate(queue, value);
        setters[queue].optimisticUpdate(value);
      } else {
        model.update(queue, value);
        setters[queue].update(value);
      }
    }
    function updates(canBeOptimistic) {
      for (let i = random.upTo(2); i > 0; i--) {
        update(canBeOptimistic && random.chance(0.4) ? 'optimistic' : 'set');
      }
    }
    function transition(hook, fn) {
      log.push(
        `  ${hook === null ? 'React.startTransition' : 'start ' + hook}`,
      );
      model.transition(hook, () => {
        let result = null;
        (hook === null ? React.startTransition : starts[hook])(() => {
          result = fn();
          return result === null ? undefined : result.promise;
        });
        return result === null ? null : result.action;
      });
    }
    function pickHook() {
      return random.chance(0.25) ? null : random.pick(HOOKS);
    }
    function startAction(hook) {
      const name = 'action ' + ++count;
      transition(hook, () => {
        log.push(`    ${name}`);
        updates(true);
        const action = model.startAction();
        return {action, promise: runAction(name, hook, action)};
      });
    }
    async function runAction(name, hook, action) {
      for (let i = random.upTo(2); i >= 0; i--) {
        await new Promise(resolve => waiting.set(name, resolve));
        model.task(() => {
          if (random.chance(0.8)) {
            // Most code uses the function that it was started with.
            transition(random.chance(0.75) ? hook : pickHook(), () => {
              updates(true);
              return null;
            });
          }
          if (random.chance(0.2)) {
            update('urgent');
          }
          if (random.chance(0.1)) {
            startAction(pickHook());
          }
        });
      }
      // An error of React.startTransition is reported globally.
      const hasFailed = hook !== null && random.chance(0.15);
      log.push(`  ${hasFailed ? 'fails' : 'finishes'}`);
      model.finishAction(action, hasFailed);
      if (hasFailed) {
        throw new Error(name);
      }
    }
    async function respond() {
      const name = random.pick(Array.from(waiting.keys()));
      log.push(`respond to ${name}`);
      const resolve = waiting.get(name);
      waiting.delete(name);
      await act(() => resolve());
      check();
    }
    function transitionOrUrgentUpdate() {
      if (random.chance(0.3)) {
        update('urgent');
      } else {
        transition(pickHook(), () => {
          updates(false);
          return null;
        });
      }
    }

    check();
    for (let step = 0; step < 25; step++) {
      if (
        waiting.size > 0 &&
        (model.areAllLanesInUse() || random.chance(0.5))
      ) {
        await respond();
      } else if (random.chance(0.75)) {
        log.push('event');
        onClick = () =>
          model.event(() => {
            for (let i = random.chance(0.15) ? 2 : 1; i > 0; i--) {
              if (random.chance(0.7)) {
                startAction(pickHook());
              } else {
                transitionOrUrgentUpdate();
              }
            }
          });
        await act(() => container.querySelector('button').click());
        check();
      } else {
        log.push('timer');
        await act(() => model.task(transitionOrUrgentUpdate));
        check();
      }
    }
    while (waiting.size > 0) {
      await respond();
    }
    await act(() => root.unmount());
    document.body.removeChild(container);
  }

  it('shows the same as the model', async () => {
    const firstSeed = parseInt(process.env.SEED, 10) || 1;
    const lastSeed =
      firstSeed +
      (parseInt(process.env.SEEDS, 10) || (process.env.SEED ? 1 : 50)) -
      1;
    for (let seed = firstSeed; seed <= lastSeed; seed++) {
      await runSeed(seed);
    }
  }, 300000);
});

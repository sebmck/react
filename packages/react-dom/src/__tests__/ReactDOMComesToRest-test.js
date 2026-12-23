/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @emails react-core
 * @jest-environment ./scripts/jest/ReactDOMServerIntegrationEnvironment
 */

'use strict';

let React;
let ReactDOMClient;
let Scheduler;
let Suspense;
let SuspenseList;

// While data is missing, React retries boundaries to request what comes after the part that
// suspended. If such a retry causes another one each time, it renders again and again until
// the data arrives. The page looks right, but it takes all of the processor.
describe('ReactDOMComesToRest', () => {
  const MAX_TASKS = 60;

  beforeEach(() => {
    jest.resetModules();
    jest.mock('scheduler', () => require('scheduler/unstable_mock'));
    // Nothing here waits for everything to finish, like act does.
    global.IS_REACT_ACT_ENVIRONMENT = false;
    React = require('react');
    ReactDOMClient = require('react-dom/client');
    Scheduler = require('scheduler');
    Suspense = React.Suspense;
    SuspenseList = React.SuspenseList;
    // Some of the lists have rows without a key.
    jest.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    console.error.mockRestore();
  });

  // What waits. `load` returns a promise that never resolves.
  const COMPONENTS = {
    'use and an initial value': load =>
      React.use(load(React.useDeferredValue('final', 'initial'))),
    'a thrown promise and an initial value': load => {
      throw load(React.useDeferredValue('final', 'initial'));
    },
    'use and a deferred value': load =>
      React.use(load(React.useDeferredValue('final'))),
    'only an initial value': () => React.useDeferredValue('final', 'initial'),
    use: load => React.use(load('data')),
    'a thrown promise': load => {
      throw load('data');
    },
    nothing: () => 'text',
  };

  // What's around two of those.
  const CONTAINERS = {
    'a boundary': (first, second) => (
      <Suspense fallback="Loading">
        <div>{first}</div>
        {second}
      </Suspense>
    ),
    'two boundaries': (first, second) => (
      <div>
        <Suspense fallback="Loading">{first}</Suspense>
        <Suspense fallback="Loading">{second}</Suspense>
      </div>
    ),
    'a list': (first, second) => (
      <SuspenseList revealOrder="forwards" tail="collapsed">
        <b>{first}</b>
        <b>{second}</b>
      </SuspenseList>
    ),
    'a list of boundaries': (first, second) => (
      <SuspenseList revealOrder="forwards" tail="visible">
        <Suspense fallback="Loading">{first}</Suspense>
        <Suspense fallback="Loading">{second}</Suspense>
      </SuspenseList>
    ),
    'a list in a boundary in a list': (first, second) => (
      <SuspenseList revealOrder="forwards" tail="visible">
        <Suspense fallback="Loading">
          <SuspenseList revealOrder="together">
            <b>{first}</b>
            <b>{second}</b>
          </SuspenseList>
          {second}
        </Suspense>
        <i>row</i>
      </SuspenseList>
    ),
  };

  async function countTasks() {
    let tasks = 0;
    while (tasks < MAX_TASKS) {
      for (let i = 0; i < 6; i++) {
        await null;
      }
      if (!Scheduler.unstable_hasPendingWork()) {
        break;
      }
      Scheduler.unstable_flushUntilNextPaint();
      tasks++;
    }
    return tasks;
  }

  Object.keys(CONTAINERS).forEach(containerName => {
    it(`comes to rest if something in ${containerName} waits`, async () => {
      if (containerName.includes('list') && !gate('enableSuspenseList')) {
        return;
      }
      const endless = [];
      const names = Object.keys(COMPONENTS);
      const outerNames = ['use', 'a thrown promise'];
      for (let i = 0; i < names.length * names.length * 4; i++) {
        const firstName = names[i % names.length];
        const secondName = names[Math.floor(i / names.length) % names.length];
        const variant = Math.floor(i / (names.length * names.length));
        const outerName = outerNames[variant % 2];
        const isOuterFirst = variant >= 2;

        const requests = {};
        const load = key =>
          requests[key] || (requests[key] = new Promise(() => {}));
        const First = () => COMPONENTS[firstName](load);
        const Second = () => COMPONENTS[secondName](load);
        const Outer = () => COMPONENTS[outerName](key => load('outer ' + key));
        const content = CONTAINERS[containerName](<First />, <Second />);
        const root = ReactDOMClient.createRoot(document.createElement('div'));
        root.render(
          <Suspense fallback="Loading everything">
            {isOuterFirst ? <Outer /> : null}
            {content}
            {isOuterFirst ? null : <Outer />}
          </Suspense>,
        );
        let tasks = await countTasks();
        // A retry can wait until the fallback was there for long enough.
        Scheduler.unstable_advanceTime(1000);
        jest.advanceTimersByTime(1000);
        tasks = Math.max(tasks, await countTasks());
        if (tasks === MAX_TASKS) {
          endless.push(
            `${firstName}, then ${secondName}, ${
              isOuterFirst ? 'after' : 'before'
            } ${outerName}`,
          );
        }
        root.unmount();
        await countTasks();
      }
      expect(endless).toEqual([]);
    });
  });
});

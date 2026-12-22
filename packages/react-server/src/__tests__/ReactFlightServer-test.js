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

if (typeof Blob === 'undefined') {
  global.Blob = require('buffer').Blob;
}
if (typeof File === 'undefined' || typeof FormData === 'undefined') {
  global.File = require('undici').File;
  global.FormData = require('undici').FormData;
}

function normalizeCodeLocInfo(str) {
  return (
    str &&
    str.replace(/^ +(?:at|in) ([\S]+)[^\n]*/gm, function (m, name) {
      const dot = name.lastIndexOf('.');
      if (dot !== -1) {
        name = name.slice(dot + 1);
      }
      return '    in ' + name + (/\d/.test(m) ? ' (at **)' : '');
    })
  );
}

let ReactServer;
let ReactNoopFlightServer;
let Scheduler;
let advanceTimersByTime;
let assertLog;
let assertConsoleErrorDev;

describe('ReactFlight', () => {
  beforeEach(() => {
    // Mock performance.now for timing tests
    let time = 0;
    advanceTimersByTime = timeMS => {
      time += timeMS;
      jest.advanceTimersByTime(timeMS);
    };
    jest.spyOn(performance, 'timeOrigin', 'get').mockReturnValue(time);
    jest.spyOn(performance, 'now').mockImplementation(() => {
      return time++;
    });

    jest.resetModules();
    jest.mock('react', () => require('react/react.react-server'));
    ReactServer = require('react');
    ReactNoopFlightServer = require('react-noop-renderer/flight-server');
    Scheduler = require('scheduler');
    const InternalTestUtils = require('internal-test-utils');
    assertLog = InternalTestUtils.assertLog;
    assertConsoleErrorDev = InternalTestUtils.assertConsoleErrorDev;
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  // Builds call the owner of what's cut off something else.
  // @gate __DEV__ && source
  it('resets the owner stack limit periodically', async () => {
    function App({siblingsBeforeStackOne, timeout}) {
      if (siblingsBeforeStackOne > 0) {
        // Owner stacks are cut off after 10,000. Rendering that many takes too long, so
        // this pretends that all but 500 of them exist already, and the one of App.
        ReactServer.__SERVER_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE.recentlyCreatedOwnerStacks =
          10000 - 500 + 1;
      }
      const children = [];
      for (
        let i = 0;
        i <
        siblingsBeforeStackOne -
          // <App /> callsite
          1 -
          // Stop so that OwnerStackOne will be right before cutoff
          1;
        i++
      ) {
        children.push(ReactServer.createElement(Component, {key: i}));
      }
      children.push(
        ReactServer.createElement(OwnerStackOne, {key: 'stackOne'}),
      );
      children.push(
        ReactServer.createElement(OwnerStackDelayed, {
          key: 'stackTwo',
          timeout,
        }),
      );

      return children;
    }

    function Component() {
      return null;
    }

    let stackOne;
    function OwnerStackOne() {
      Scheduler.log('render OwnerStackOne');
      stackOne = ReactServer.captureOwnerStack();
    }

    let stackTwo;
    function OwnerStackTwo() {
      Scheduler.log('render OwnerStackTwo');
      stackTwo = ReactServer.captureOwnerStack();
    }
    function OwnerStackDelayed({timeout}) {
      Scheduler.log('render OwnerStackDelayed');

      // Owner Stacks start fresh after `await`.
      // We need to sync delay to observe the reset limit behavior.
      // TODO: Is that the right behavior? If you do stack + Ownst Stack you'd get `OwnerStackTwo` twice.
      jest.advanceTimersByTime(timeout);

      return ReactServer.createElement(OwnerStackTwo, {});
    }

    ReactNoopFlightServer.render(
      ReactServer.createElement(App, {
        key: 'one',
        siblingsBeforeStackOne: 500,
        // Must be greater or equal then the reset interval
        timeout: 1000,
      }),
    );

    assertLog([
      'render OwnerStackOne',
      'render OwnerStackDelayed',
      'render OwnerStackTwo',
    ]);

    expect({
      pendingTimers: jest.getTimerCount(),
      stackOne: normalizeCodeLocInfo(stackOne),
      stackTwo: normalizeCodeLocInfo(stackTwo),
    }).toEqual({
      pendingTimers: 0,
      stackOne: '\n    in App (at **)',
      stackTwo:
        // Didn't advance timers yet to reset
        '\n    in UnknownOwner (at **)' + '\n    in UnknownOwner (at **)',
    });

    // Ensure we reset the limit after the timeout
    advanceTimersByTime(1000);
    ReactNoopFlightServer.render(
      ReactServer.createElement(App, {
        key: 'two',
        siblingsBeforeStackOne: 0,
        timeout: 0,
      }),
    );

    expect({
      pendingTimers: jest.getTimerCount(),
      stackOne: normalizeCodeLocInfo(stackOne),
      stackTwo: normalizeCodeLocInfo(stackTwo),
    }).toEqual({
      pendingTimers: 0,
      stackOne: '\n    in App (at **)',
      stackTwo: '\n    in OwnerStackDelayed (at **)' + '\n    in App (at **)',
    });
  });

  it('logs an error when prod elements are rendered', async () => {
    const element = ReactServer.createElement('span', {
      key: 'one',
      children: 'Free!',
    });
    ReactNoopFlightServer.render(
      // bad clone
      {...element},
    );

    assertConsoleErrorDev([
      'Attempted to render <span key="one"> without development properties. This is not supported. It can happen if:' +
        '\n- The element is created with a production version of React but rendered in development.' +
        '\n- The element was cloned with a custom function instead of `React.cloneElement`.\n' +
        "The props of this element may help locate this element: { children: 'Free!', [key]: [Getter] }",
      "TypeError: Cannot read properties of undefined (reading 'stack')" +
        '\n    in <stack>',
    ]);
  });

  it('can render code from the compiler', async () => {
    // Simulate the condition resolution
    const {c} = require('react/compiler-runtime.react-server');
    function App({name}) {
      const $ = c(2);
      let t0;
      if ($[0] !== name) {
        t0 = 'Hello ' + name;
        $[0] = name;
        $[1] = t0;
      } else {
        t0 = $[1];
      }
      return t0;
    }
    const errors = [];
    const transport = ReactNoopFlightServer.render(
      ReactServer.createElement(App, {name: 'Seb'}),
      {
        onError(error) {
          errors.push(error);
        },
      },
    );
    expect(errors).toEqual([]);
    expect(
      transport.map(chunk => Buffer.from(chunk).toString()).join(''),
    ).toContain('"Hello Seb"');
  });

  // @gate experimental
  it('can call startTransition', () => {
    const calls = [];
    function App() {
      ReactServer.startTransition(() => {
        calls.push('outer');
        ReactServer.startTransition(async () => {
          calls.push('inner');
        });
      });
      return 'done';
    }
    const errors = [];
    ReactNoopFlightServer.render(ReactServer.createElement(App), {
      onError(error) {
        errors.push(error);
      },
    });
    expect(errors).toEqual([]);
    expect(calls).toEqual(['outer', 'inner']);
  });
});

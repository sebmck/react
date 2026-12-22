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
let useEffect;
let useState;
let startTransition;
let act;
let waitForAll;
let waitForPaint;

// Apps can rely on this: nothing else runs between the passive effects of a commit.
describe('ReactPassiveEffectsAreAtomic', () => {
  beforeEach(() => {
    jest.resetModules();
    React = require('react');
    ReactNoop = require('react-noop-renderer');
    Scheduler = require('scheduler');
    ({useEffect, useState, startTransition} = React);
    ({act, waitForAll, waitForPaint} = require('internal-test-utils'));
  });

  // Continues with the test as soon as the effects let go of the main thread.
  async function startPassiveEffects(update) {
    startTransition(update);
    await waitForPaint([]);
    Scheduler.unstable_flushNumberOfYields(1);
    Scheduler.unstable_clearLog();
  }

  it('a microtask of a child sees the effect of its parent', async () => {
    const seen = [];
    const parent = {isReady: false};
    function Child() {
      useEffect(() => {
        Promise.resolve().then(() => seen.push(parent.isReady));
        Scheduler.log('Child');
      }, []);
      return null;
    }
    function Parent() {
      useEffect(() => {
        parent.isReady = true;
        Scheduler.log('Parent');
      }, []);
      return <Child />;
    }
    const root = ReactNoop.createRoot();
    await startPassiveEffects(() => root.render(<Parent />));
    await null;
    expect(seen).toEqual([true]);
  });

  it('no event is missed between a cleanup and the next effect', async () => {
    const listeners = new Set();
    const received = [];
    function App({id}) {
      useEffect(() => {
        const listener = event => received.push(event + ' ' + id);
        listeners.add(listener);
        Scheduler.log('Subscribe ' + id);
        return () => {
          listeners.delete(listener);
          Scheduler.log('Unsubscribe ' + id);
        };
      }, [id]);
      return null;
    }
    const root = ReactNoop.createRoot();
    startTransition(() => root.render(<App id={1} />));
    await waitForAll(['Subscribe 1']);
    await startPassiveEffects(() => root.render(<App id={2} />));
    listeners.forEach(listener => listener('event'));
    expect(received).toEqual(['event 2']);
  });

  it('an update waits for all of the effects', async () => {
    const seen = [];
    let ran = 0;
    let setStep;
    function Child() {
      useEffect(() => {
        ran++;
        Scheduler.log('Child');
      }, []);
      return null;
    }
    function App() {
      const [step, _setStep] = useState(0);
      setStep = _setStep;
      seen.push([step, ran]);
      return [<Child key="a" />, <Child key="b" />, <Child key="c" />];
    }
    const root = ReactNoop.createRoot();
    await startPassiveEffects(() => root.render(<App />));
    await act(() => ReactNoop.flushSync(() => setStep(1)));
    Scheduler.unstable_clearLog();
    expect(seen).toEqual([
      [0, 0],
      [1, 3],
    ]);
  });
});

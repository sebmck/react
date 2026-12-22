/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @emails react-core
 */

'use strict';

let React;
let ReactDOMClient;
let Scheduler;
let act;
let container;
let frameCallbacks;
let renders;
let list;

describe('ReactDOMBeforePaint', () => {
  let originalRequestAnimationFrame;

  beforeEach(async () => {
    jest.resetModules();
    originalRequestAnimationFrame = global.requestAnimationFrame;
    frameCallbacks = [];
    global.requestAnimationFrame = callback => frameCallbacks.push(callback);
    React = require('react');
    ReactDOMClient = require('react-dom/client');
    Scheduler = require('scheduler');
    act = require('internal-test-utils').act;
    container = document.createElement('div');
    document.body.appendChild(container);

    function List() {
      const [top, setTop] = React.useState(0);
      const [x, setX] = React.useState(0);
      renders++;
      return (
        <div
          onScroll={() => setTop(current => current + 1)}
          onMouseMove={() => setX(current => current + 1)}>
          {top + ',' + x}
        </div>
      );
    }
    await act(() => ReactDOMClient.createRoot(container).render(<List />));
    list = container.firstChild;
    renders = 0;
  });

  afterEach(() => {
    document.body.removeChild(container);
    global.requestAnimationFrame = originalRequestAnimationFrame;
  });

  async function dispatch(type) {
    list.dispatchEvent(new MouseEvent(type, {bubbles: type !== 'scroll'}));
    await null;
    await null;
  }

  function runFrame() {
    frameCallbacks.splice(0).forEach(callback => callback());
  }

  // Regression test for https://github.com/react/react/issues/27524
  it('shows the update of a scroll event in the same frame', async () => {
    await dispatch('scroll');
    expect(list.textContent).toBe('0,0');
    runFrame();
    expect(list.textContent).toBe('1,0');
    Scheduler.unstable_flushAllWithoutAsserting();
    expect(renders).toBe(1);

    await dispatch('scroll');
    runFrame();
    expect(list.textContent).toBe('2,0');
    expect(renders).toBe(2);
  });

  it('renders once for all events of a frame', async () => {
    await dispatch('mousemove');
    await dispatch('mousemove');
    await dispatch('scroll');
    expect(frameCallbacks.length).toBe(1);
    runFrame();
    expect(list.textContent).toBe('1,2');
    Scheduler.unstable_flushAllWithoutAsserting();
    expect(renders).toBe(1);
  });

  it('does not need a frame, because there are none while the page is hidden', async () => {
    await dispatch('scroll');
    Scheduler.unstable_flushAllWithoutAsserting();
    expect(list.textContent).toBe('1,0');
    // Later, there's nothing left to do.
    runFrame();
    expect(renders).toBe(1);

    // The next update can still be the first of the two.
    await dispatch('scroll');
    runFrame();
    expect(list.textContent).toBe('2,0');
  });

  // @gate __DEV__
  it('does not wait for a frame in act', async () => {
    global.IS_REACT_ACT_ENVIRONMENT = true;
    await React.act(() => dispatch('scroll'));
    global.IS_REACT_ACT_ENVIRONMENT = false;
    expect(list.textContent).toBe('1,0');
    expect(frameCallbacks.length).toBe(0);
  });

  // @gate __DEV__
  it('leaves updates in act to act, also if a frame was requested before it', async () => {
    await dispatch('scroll');
    expect(frameCallbacks.length).toBe(1);
    global.IS_REACT_ACT_ENVIRONMENT = true;
    await React.act(async () => {
      await dispatch('scroll');
      runFrame();
      expect(list.textContent).toBe('0,0');
    });
    global.IS_REACT_ACT_ENVIRONMENT = false;
    expect(list.textContent).toBe('2,0');
    expect(renders).toBe(1);
  });
});

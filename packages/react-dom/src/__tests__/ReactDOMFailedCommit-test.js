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
let ReactDOM;
let ReactDOMClient;
let act;
let container;
let root;
let otherContainer;
let otherRoot;
let events;

function throwError() {
  throw new Error('Not today');
}

describe('ReactDOMFailedCommit', () => {
  beforeEach(async () => {
    jest.resetModules();
    React = require('react');
    ReactDOM = require('react-dom');
    ReactDOMClient = require('react-dom/client');
    act = require('internal-test-utils').act;

    container = document.createElement('div');
    otherContainer = document.createElement('div');
    document.body.append(container, otherContainer);
    root = ReactDOMClient.createRoot(container, {onUncaughtError() {}});
    otherRoot = ReactDOMClient.createRoot(otherContainer);
    events = [];
    await act(() =>
      otherRoot.render(
        <button onClick={() => events.push('click')}>
          <img onLoad={() => events.push('load')} />
        </button>,
      ),
    );
  });

  afterEach(() => {
    container.remove();
    otherContainer.remove();
  });

  async function expectThatThePageStillWorks() {
    // The click comes first. While events are off, a load event waits until they're on
    // again, so the test would hang.
    otherContainer.querySelector('button').click();
    expect(events).toEqual(['click']);
    otherContainer.querySelector('img').dispatchEvent(new Event('load'));
    expect(events).toEqual(['click', 'load']);
    await act(() =>
      ReactDOM.flushSync(() => otherRoot.render('Updated right away')),
    );
    expect(otherContainer.textContent).toBe('Updated right away');
    await act(() => otherRoot.render('Updated'));
    expect(otherContainer.textContent).toBe('Updated');
  }

  // Elements lose the focus when they move, but JSDOM keeps it.
  async function loseFocusOnMove(callback) {
    const insertBefore = Node.prototype.insertBefore;
    const appendChild = Node.prototype.appendChild;
    const blur = node => {
      if (node.contains(document.activeElement)) {
        document.activeElement.blur();
      }
    };
    Node.prototype.insertBefore = function (node, before) {
      blur(node);
      return insertBefore.call(this, node, before);
    };
    Node.prototype.appendChild = function (node) {
      blur(node);
      return appendChild.call(this, node);
    };
    try {
      await callback();
    } finally {
      Node.prototype.insertBefore = insertBefore;
      Node.prototype.appendChild = appendChild;
    }
  }

  it('keeps events working if a view transition throws before the page changes', async () => {
    // JSDOM has neither of them.
    expect(typeof CSS).toBe('undefined');
    document.startViewTransition = throwError;
    try {
      const ViewTransition = React.ViewTransition;
      await act(() =>
        root.render(<ViewTransition name="title">Before</ViewTransition>),
      );
      await act(() =>
        root.render(
          <ViewTransition name="title">
            <h1>Before</h1>
          </ViewTransition>,
        ),
      );
      await expect(
        act(() =>
          React.startTransition(() =>
            root.render(
              <ViewTransition name="title">
                <h1>After</h1>
              </ViewTransition>,
            ),
          ),
        ),
      ).rejects.toThrow('CSS is not defined');
    } finally {
      delete document.startViewTransition;
    }
    await expectThatThePageStillWorks();
  });

  it('keeps events working if focus() of an element throws', async () => {
    const renderList = keys =>
      root.render(
        keys.map(key =>
          key === 'input' ? <input key={key} /> : <p key={key}>{key}</p>,
        ),
      );
    await act(() => renderList(['input', 'a', 'b']));
    const input = container.querySelector('input');
    input.focus();
    input.focus = throwError;
    await loseFocusOnMove(() =>
      expect(act(() => renderList(['b', 'a', 'input']))).rejects.toThrow(
        'Not today',
      ),
    );
    await expectThatThePageStillWorks();
  });

  it('keeps rendering if focus() throws after an update of one component', async () => {
    let setKeys;
    function List() {
      const [keys, _setKeys] = React.useState(['input', 'a', 'b']);
      setKeys = _setKeys;
      return keys.map(key =>
        key === 'input' ? <input key={key} /> : <p key={key}>{key}</p>,
      );
    }
    await act(() => root.render(<List />));
    const input = container.querySelector('input');
    input.focus();
    input.focus = throwError;
    await loseFocusOnMove(() =>
      expect(act(() => setKeys(['b', 'a', 'input']))).rejects.toThrow(
        'Not today',
      ),
    );
    await expectThatThePageStillWorks();
  });

  it('keeps rendering if focus() throws after an urgent update', async () => {
    const renderList = keys =>
      root.render(
        keys.map(key =>
          key === 'input' ? <input key={key} /> : <p key={key}>{key}</p>,
        ),
      );
    await act(() => renderList(['input', 'a', 'b']));
    const input = container.querySelector('input');
    input.focus();
    input.focus = throwError;
    await loseFocusOnMove(() =>
      act(() => {
        expect(() =>
          ReactDOM.flushSync(() => renderList(['b', 'a', 'input'])),
        ).toThrow('Not today');
      }),
    );
    await expectThatThePageStillWorks();
  });

  it('keeps events working if the selection of a field throws', async () => {
    await act(() =>
      root.render(
        <div>
          <input />
          <p key="before">Before</p>
        </div>,
      ),
    );
    const input = container.querySelector('input');
    // This comes later, and React reads the selection for it.
    const didChangeSelection = new Promise(resolve =>
      document.addEventListener('selectionchange', resolve, {once: true}),
    );
    input.focus();
    await didChangeSelection;
    Object.defineProperty(input, 'selectionStart', {
      configurable: true,
      get: throwError,
    });
    await expect(
      act(() =>
        root.render(
          <div>
            <input />
            <p key="after">After</p>
          </div>,
        ),
      ),
    ).rejects.toThrow('Not today');
    // Otherwise React's onSelect throws as well.
    delete input.selectionStart;
    await expectThatThePageStillWorks();
  });
});

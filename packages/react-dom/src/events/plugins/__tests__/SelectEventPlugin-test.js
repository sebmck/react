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
let act;

describe('SelectEventPlugin', () => {
  let container;

  beforeEach(() => {
    React = require('react');
    ReactDOMClient = require('react-dom/client');
    act = require('internal-test-utils').act;
    container = document.createElement('div');
    document.body.appendChild(container);
  });

  afterEach(() => {
    document.body.removeChild(container);
    container = null;
  });

  // See https://github.com/react/react/pull/3639 for details.
  it('does not get confused when dependent events are registered independently', async () => {
    const select = jest.fn();
    const onSelect = event => {
      expect(typeof event).toBe('object');
      expect(event.type).toBe('select');
      expect(event.target).toBe(node);
      select(event.currentTarget);
    };

    const root = ReactDOMClient.createRoot(container);
    const node = await (async function () {
      await act(() => {
        // Pass `onMouseDown` so React registers a top-level listener.
        root.render(<input type="text" onMouseDown={function () {}} />);
      });
      return container.firstChild;
    })();

    // Trigger `mousedown` and `mouseup`. Note that
    // React is not currently listening to `mouseup`.
    node.dispatchEvent(
      new MouseEvent('mousedown', {
        bubbles: true,
        cancelable: true,
      }),
    );
    node.dispatchEvent(
      new MouseEvent('mouseup', {
        bubbles: true,
        cancelable: true,
      }),
    );

    await act(() => {
      // Now subscribe to `onSelect`
      root.render(<input type="text" onSelect={onSelect} />);
    });
    node.focus();

    // This triggers a `select` event in our polyfill.
    node.dispatchEvent(
      new KeyboardEvent('keydown', {bubbles: true, cancelable: true}),
    );

    // Verify that it doesn't get "stuck" waiting for
    // a `mouseup` event that it has "missed" because
    // a top-level listener didn't exist yet.
    expect(select).toHaveBeenCalledTimes(1);
  });

  it('should fire `onSelect` when a listener is present', async () => {
    const select = jest.fn();
    const onSelect = event => {
      expect(typeof event).toBe('object');
      expect(event.type).toBe('select');
      expect(event.target).toBe(node);
      select(event.currentTarget);
    };

    const node = await (async function () {
      const root = ReactDOMClient.createRoot(container);
      await act(() => {
        root.render(<input type="text" onSelect={onSelect} />);
      });
      return container.firstChild;
    })();

    node.focus();

    let nativeEvent = new MouseEvent('focus', {
      bubbles: true,
      cancelable: true,
    });
    node.dispatchEvent(nativeEvent);
    expect(select).toHaveBeenCalledTimes(0);

    nativeEvent = new MouseEvent('mousedown', {
      bubbles: true,
      cancelable: true,
    });
    node.dispatchEvent(nativeEvent);
    expect(select).toHaveBeenCalledTimes(0);

    nativeEvent = new MouseEvent('mouseup', {bubbles: true, cancelable: true});
    node.dispatchEvent(nativeEvent);
    expect(select).toHaveBeenCalledTimes(1);
  });

  it('should fire `onSelectCapture` when a listener is present', async () => {
    const select = jest.fn();
    const onSelectCapture = event => {
      expect(typeof event).toBe('object');
      expect(event.type).toBe('select');
      expect(event.target).toBe(node);
      select(event.currentTarget);
    };

    const node = await (async function () {
      const root = ReactDOMClient.createRoot(container);
      await act(() => {
        root.render(<input type="text" onSelectCapture={onSelectCapture} />);
      });
      return container.firstChild;
    })();

    node.focus();

    let nativeEvent = new MouseEvent('focus', {
      bubbles: true,
      cancelable: true,
    });
    node.dispatchEvent(nativeEvent);
    expect(select).toHaveBeenCalledTimes(0);

    nativeEvent = new MouseEvent('mousedown', {
      bubbles: true,
      cancelable: true,
    });
    node.dispatchEvent(nativeEvent);
    expect(select).toHaveBeenCalledTimes(0);

    nativeEvent = new MouseEvent('mouseup', {bubbles: true, cancelable: true});
    node.dispatchEvent(nativeEvent);
    expect(select).toHaveBeenCalledTimes(1);
  });

  // Regression test for https://github.com/react/react/issues/11379
  it('should not wait for `mouseup` after receiving `dragend`', async () => {
    const select = jest.fn();
    const onSelect = event => {
      expect(typeof event).toBe('object');
      expect(event.type).toBe('select');
      expect(event.target).toBe(node);
      select(event.currentTarget);
    };

    const node = await (async function () {
      const root = ReactDOMClient.createRoot(container);
      await act(() => {
        root.render(<input type="text" onSelect={onSelect} />);
      });
      return container.firstChild;
    })();

    node.focus();

    let nativeEvent = new MouseEvent('focus', {
      bubbles: true,
      cancelable: true,
    });
    node.dispatchEvent(nativeEvent);
    expect(select).toHaveBeenCalledTimes(0);

    nativeEvent = new MouseEvent('mousedown', {
      bubbles: true,
      cancelable: true,
    });
    node.dispatchEvent(nativeEvent);
    expect(select).toHaveBeenCalledTimes(0);

    nativeEvent = new MouseEvent('dragend', {bubbles: true, cancelable: true});
    node.dispatchEvent(nativeEvent);
    expect(select).toHaveBeenCalledTimes(1);
  });

  it('should handle selectionchange events', async function () {
    const onSelect = jest.fn();

    const node = await (async function () {
      const root = ReactDOMClient.createRoot(container);
      await act(() => {
        root.render(<input type="text" onSelect={onSelect} />);
      });
      return container.firstChild;
    })();

    node.focus();

    // Make sure the event was not called before we emit the selection change event
    expect(onSelect).toHaveBeenCalledTimes(0);

    // This is dispatched e.g. when using CMD+a on macOS
    document.dispatchEvent(
      new Event('selectionchange', {bubbles: false, cancelable: false}),
    );

    expect(onSelect).toHaveBeenCalledTimes(1);
  });

  async function renderIntoDocument(onSelect) {
    const doc = document.implementation.createHTMLDocument();
    const iframe = document.createElement('iframe');
    container.appendChild(iframe);
    const iframeDocument = iframe.contentDocument;
    iframeDocument.replaceChild(
      iframeDocument.importNode(doc.documentElement, true),
      iframeDocument.documentElement,
    );
    const root = ReactDOMClient.createRoot(iframeDocument);
    await act(() => {
      root.render(
        <html>
          <head />
          <body>
            <input type="text" defaultValue="hello" onSelect={onSelect} />
          </body>
        </html>,
      );
    });
    return iframeDocument;
  }

  // https://github.com/react/react/issues/37695
  it('handles selectionchange if the root is the document', async () => {
    const onSelect = jest.fn();
    const doc = await renderIntoDocument(onSelect);
    doc.querySelector('input').focus();
    expect(onSelect).toHaveBeenCalledTimes(0);

    doc.dispatchEvent(new Event('selectionchange'));
    expect(onSelect).toHaveBeenCalledTimes(1);
  });

  it('handles selectionchange that starts at the input', async () => {
    const onSelect = jest.fn();
    const root = ReactDOMClient.createRoot(container);
    await act(() => {
      root.render(<input type="text" onSelect={onSelect} />);
    });
    const node = container.firstChild;
    node.focus();

    // Browsers fire it at the text control, from where it bubbles to the document.
    node.dispatchEvent(new Event('selectionchange', {bubbles: true}));
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect.mock.calls[0][0].target).toBe(node);
  });

  // https://github.com/react/react/issues/38176
  ['open', 'closed'].forEach(mode => {
    it(`works inside of a shadow root that is ${mode}`, async () => {
      const onSelect = jest.fn();
      const shadowRoot = container.attachShadow({mode});
      const root = ReactDOMClient.createRoot(shadowRoot);
      await act(() => {
        root.render(
          <input type="text" defaultValue="hello" onSelect={onSelect} />,
        );
      });
      const node = shadowRoot.firstChild;
      node.focus();
      node.setSelectionRange(0, 1);
      node.dispatchEvent(
        new KeyboardEvent('keyup', {bubbles: true, composed: true}),
      );
      expect(onSelect).toHaveBeenCalledTimes(1);

      // Nothing was selected since then.
      node.dispatchEvent(
        new KeyboardEvent('keyup', {bubbles: true, composed: true}),
      );
      expect(onSelect).toHaveBeenCalledTimes(1);
    });
  });

  // https://github.com/react/react/issues/29813
  it('works if only plain text can be edited', async () => {
    const onSelect = jest.fn();
    const root = ReactDOMClient.createRoot(container);
    await act(() => {
      root.render(
        <div
          contentEditable="plaintext-only"
          tabIndex={0}
          onSelect={onSelect}
        />,
      );
    });
    const node = container.firstChild;
    // JSDOM doesn't have this property.
    node.contentEditable = 'plaintext-only';
    node.focus();
    node.dispatchEvent(new KeyboardEvent('keyup', {bubbles: true}));
    expect(onSelect).toHaveBeenCalledTimes(1);
  });

  // https://github.com/react/react/issues/26165
  it('works again after the mouse was released over an iframe', async () => {
    const onSelect = jest.fn();
    const root = ReactDOMClient.createRoot(container);
    await act(() => {
      root.render(
        <input type="text" defaultValue="hello" onSelect={onSelect} />,
      );
    });
    const node = container.firstChild;
    const press = key => {
      node.dispatchEvent(new KeyboardEvent('keydown', {bubbles: true, key}));
      node.dispatchEvent(new KeyboardEvent('keyup', {bubbles: true, key}));
    };
    node.focus();
    node.dispatchEvent(new MouseEvent('mousedown', {bubbles: true}));
    node.setSelectionRange(0, 2);
    // Someone can hold this while they drag.
    press('Shift');
    expect(onSelect).toHaveBeenCalledTimes(0);
    // There's no mouseup event.
    press('ArrowLeft');
    expect(onSelect).toHaveBeenCalledTimes(1);
  });

  it('ignores a new selection while nothing has the focus', async () => {
    const onSelect = jest.fn();
    const root = ReactDOMClient.createRoot(container);
    await act(() => {
      root.render(
        <input type="text" defaultValue="hello" onSelect={onSelect} />,
      );
    });
    const node = container.firstChild;
    const changeSelection = () => {
      const event = new Event('selectionchange', {bubbles: true});
      const getTarget = jest.fn(() => node);
      Object.defineProperty(event, 'target', {get: getTarget});
      node.dispatchEvent(event);
      return getTarget.mock.calls.length > 0;
    };
    // Something from another test may still have the focus.
    node.focus();
    node.blur();

    // Chromium dispatches this for each new field with a value. The rest of the event
    // system isn't needed then, and a page with fields would have to compile it to open.
    expect(changeSelection()).toBe(false);
    expect(onSelect).toHaveBeenCalledTimes(0);

    node.focus();
    expect(changeSelection()).toBe(true);
    expect(onSelect).toHaveBeenCalledTimes(1);

    node.blur();
    expect(changeSelection()).toBe(false);
  });
});

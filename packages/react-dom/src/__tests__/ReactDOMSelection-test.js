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

describe('ReactDOMSelection', () => {
  beforeEach(() => {
    React = require('react');
    ReactDOM = require('react-dom');
    ReactDOMClient = require('react-dom/client');
    act = require('internal-test-utils').act;
  });

  // https://github.com/react/react/issues/38081
  describe('in a shadow root', () => {
    let host;
    beforeEach(() => {
      host = document.createElement('div');
      document.body.appendChild(host);
    });
    afterEach(() => {
      document.body.removeChild(host);
    });

    async function testReorder(shadowRoot, root) {
      const render = keys =>
        act(() => {
          root.render(
            keys.map(key => <input key={key} id={key} defaultValue="text" />),
          );
        });
      await render(['a', 'b']);
      const input = shadowRoot.querySelector('#a');
      input.focus();
      input.setSelectionRange(1, 3, 'backward');
      // Moving a focused element blurs it in browsers. This isn't the case in jsdom.
      const insertBefore = Node.prototype.insertBefore;
      Node.prototype.insertBefore = function (node, before) {
        if (node.contains(input)) {
          input.blur();
        }
        return insertBefore.call(this, node, before);
      };
      const appendChild = Node.prototype.appendChild;
      Node.prototype.appendChild = function (node) {
        if (node.contains(input)) {
          input.blur();
        }
        return appendChild.call(this, node);
      };
      try {
        await render(['b', 'c', 'a']);
        await render(['a', 'c', 'b']);
        await render(['b', 'c', 'a']);
      } finally {
        Node.prototype.insertBefore = insertBefore;
        Node.prototype.appendChild = appendChild;
      }
      expect(shadowRoot.querySelector('#a')).toBe(input);
      expect(shadowRoot.activeElement).toBe(input);
      expect([input.selectionStart, input.selectionEnd]).toEqual([1, 3]);
      expect(input.selectionDirection).toBe('backward');
    }

    ['open', 'closed'].forEach(mode => {
      it(`keeps the focus and selection if it is ${mode}`, async () => {
        const shadowRoot = host.attachShadow({mode});
        await testReorder(shadowRoot, ReactDOMClient.createRoot(shadowRoot));
      });

      it(`keeps the focus and selection if it is ${mode} and in another one`, async () => {
        const outer = host.attachShadow({mode: 'open'});
        const innerHost = document.createElement('div');
        outer.appendChild(innerHost);
        const shadowRoot = innerHost.attachShadow({mode});
        const container = document.createElement('div');
        shadowRoot.appendChild(container);
        await testReorder(shadowRoot, ReactDOMClient.createRoot(container));
      });
    });

    it('keeps the focus and selection in a portal', async () => {
      const shadowRoot = host.attachShadow({mode: 'open'});
      const root = ReactDOMClient.createRoot(document.createElement('div'));
      await testReorder(shadowRoot, {
        render(children) {
          root.render(ReactDOM.createPortal(children, shadowRoot));
        },
      });
    });
  });

  // Browsers move the caret to the end when a field gets another value. The same for an
  // element that can be edited is in check-forms, because jsdom doesn't know those.
  it.each([
    ['input', 'before', 1],
    ['textarea', 'before', 1],
    ['input', 'during', 1],
    ['input', 'during', 2],
  ])(
    'keeps the selection in an %s focused %s a commit that edits %i other fields and moves it',
    async (type, when, count) => {
      const container = document.createElement('div');
      document.body.appendChild(container);
      let move;
      // Its own component, because that can update before anything moves.
      const Field = ({value}) =>
        React.createElement(type, {value, onChange() {}});
      function App() {
        const [isMoved, setIsMoved] = React.useState(false);
        move = () => setIsMoved(true);
        const field = (
          <Field key="field" value={isMoved ? 'abcde' : 'abcdef'} />
        );
        const line = <hr key="line" />;
        return (
          <div>
            {Array.from({length: count}, (_, i) => (
              <input
                key={i}
                value={isMoved ? 'after' : 'before'}
                readOnly={true}
              />
            ))}
            {isMoved ? [line, field] : [field, line]}
          </div>
        );
      }
      const root = ReactDOMClient.createRoot(container);
      await act(() => root.render(<App />));
      const field = container.firstChild.children[count];
      function focus() {
        field.focus();
        field.setSelectionRange(1, 3);
      }
      if (when === 'before') {
        focus();
      } else {
        // A native setter can move focus without React hearing about it.
        document.addEventListener('focusin', event => event.stopPropagation(), {
          capture: true,
          once: true,
        });
        // The first write invalidates the lookup. A later write can change
        // focus after React has started reusing the lookup.
        const previous = field.previousSibling;
        const {set} = Object.getOwnPropertyDescriptor(previous, 'value');
        Object.defineProperty(previous, 'value', {
          set(value) {
            set.call(this, value);
            focus();
          },
        });
      }
      await act(() => ReactDOM.flushSync(move));
      expect(container.firstChild.lastChild).toBe(field);
      expect(field.value).toBe('abcde');
      expect(document.activeElement).toBe(field);
      expect([field.selectionStart, field.selectionEnd]).toEqual([1, 3]);
      await act(() => root.unmount());
      container.remove();
    },
  );

  it('does not subscribe to focus for a single unfocused field update', async () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = ReactDOMClient.createRoot(container);
    const render = value =>
      act(() => root.render(<input value={value} readOnly={true} />));
    await render('before');
    const addEventListener = document.addEventListener;
    let subscriptions = 0;
    document.addEventListener = function (type, ...rest) {
      if (type === 'focus') {
        subscriptions++;
      }
      return addEventListener.call(this, type, ...rest);
    };
    try {
      await render('after');
      expect(container.firstChild.value).toBe('after');
      expect(subscriptions).toBe(0);
    } finally {
      document.addEventListener = addEventListener;
      await act(() => root.unmount());
      container.remove();
    }
  });

  // Asking the browser for it is slow, and a form can have many fields.
  it('looks for the focus as often for many fields as for a few', async () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    let setText;
    function Form({count}) {
      const [text, set] = React.useState('a');
      setText = set;
      return Array.from({length: count}, (_, i) => (
        <input
          key={i}
          value={i === count - 1 ? text : 'same'}
          onChange={() => {}}
        />
      ));
    }
    const root = ReactDOMClient.createRoot(container);
    const {get} = Object.getOwnPropertyDescriptor(
      Document.prototype,
      'activeElement',
    );
    const countReads = async count => {
      await act(() => root.render(<Form key={count} count={count} />));
      container.lastChild.focus();
      let reads = 0;
      Object.defineProperty(document, 'activeElement', {
        configurable: true,
        get() {
          reads++;
          return get.call(this);
        },
      });
      try {
        await act(() => setText('b'));
      } finally {
        delete document.activeElement;
      }
      expect(container.lastChild.value).toBe('b');
      return reads;
    };
    expect(await countReads(100)).toBeLessThan(20);
    await act(() => root.unmount());
    container.remove();
  });

  it('does not restore a selection in an iframe that was removed', async () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = ReactDOMClient.createRoot(container);
    await act(() => root.render(<iframe tabIndex={0} />));
    const iframe = container.firstChild;

    // jsdom also clears the page of an iframe that's removed. In a browser, only its
    // window is gone.
    const page = document.implementation.createHTMLDocument('');
    page.body.textContent = 'lorem ipsum';
    page.body.contentEditable = 'true';
    const text = page.body.firstChild;
    const pageWindow = {
      document: page,
      location: {href: 'about:srcdoc'},
      HTMLIFrameElement,
      getSelection: () => ({
        rangeCount: 1,
        anchorNode: text,
        anchorOffset: 8,
        focusNode: text,
        focusOffset: 2,
      }),
    };
    page.getSelection = pageWindow.getSelection;
    Object.defineProperty(iframe, 'contentWindow', {value: pageWindow});
    Object.defineProperty(page, 'defaultView', {
      get: () => (iframe.isConnected ? pageWindow : null),
    });
    iframe.focus();
    expect(document.activeElement).toBe(iframe);
    const selection = document.getSelection();
    selection.selectAllChildren(document.body);

    // Browsers throw if this uses the selection of the outer page instead. jsdom only
    // loses that selection.
    await act(() => root.render(<p>removed</p>));
    expect(container.innerHTML).toBe('<p>removed</p>');
    expect(selection.rangeCount).toBe(1);
    document.body.removeChild(container);
  });
});

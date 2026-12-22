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
      input.setSelectionRange(1, 3);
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
});

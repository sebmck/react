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
let ReactDOMSelection;
let act;

let getModernOffsetsFromPoints;

describe('ReactDOMSelection', () => {
  beforeEach(() => {
    React = require('react');
    ReactDOM = require('react-dom');
    ReactDOMClient = require('react-dom/client');
    ReactDOMSelection = require('react-dom-bindings/src/client/ReactDOMSelection');
    act = require('internal-test-utils').act;

    ({getModernOffsetsFromPoints} = ReactDOMSelection);
  });

  // Simple implementation to compare correctness. React's old implementation of
  // this logic used DOM Range objects and is available for manual testing at
  // https://gist.github.com/sophiebits/2e6d571f4f10f33b62ea138a6e9c265c.
  function simpleModernOffsetsFromPoints(
    outerNode,
    anchorNode,
    anchorOffset,
    focusNode,
    focusOffset,
  ) {
    let start;
    let end;
    let length = 0;

    function traverse(node) {
      if (node.nodeType === Node.TEXT_NODE) {
        if (node === anchorNode) {
          start = length + anchorOffset;
        }
        if (node === focusNode) {
          end = length + focusOffset;
        }
        length += node.nodeValue.length;
        return;
      }

      for (let i = 0; true; i++) {
        if (node === anchorNode && i === anchorOffset) {
          start = length;
        }
        if (node === focusNode && i === focusOffset) {
          end = length;
        }
        if (i === node.childNodes.length) {
          break;
        }
        const n = node.childNodes[i];
        traverse(n);
      }
    }
    traverse(outerNode);

    if (start === null || end === null) {
      throw new Error('Provided anchor/focus nodes were outside of root.');
    }
    return {start, end};
  }

  // Complicated example derived from a real-world DOM tree. Has a bit of
  // everything.
  async function getFixture() {
    const container = document.createElement('div');
    const root = ReactDOMClient.createRoot(container);
    await act(() => {
      root.render(
        <div>
          <div>
            <div>
              <div>xxxxxxxxxxxxxxxxxxxx</div>
            </div>
            x
            <div>
              <div>
                x
                <div>
                  <div>
                    <div>xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx</div>
                    <div />
                    <div />
                    <div>xxxxxxxxxxxxxxxxxx</div>
                  </div>
                </div>
              </div>
            </div>
            <div />
          </div>
          <div>
            <div>
              <div>
                <div>xxxx</div>
                <div>xxxxxxxxxxxxxxxxxxx</div>
              </div>
            </div>
            <div>xxx</div>
            <div>xxxxx</div>
            <div>xxx</div>
            <div>
              <div>
                <div>
                  <div>{['x', 'x', 'xxx']}</div>
                </div>
              </div>
            </div>
          </div>
          <div>
            <div>xxxxxx</div>
          </div>
        </div>,
      );
    });
    return container.firstChild;
  }

  it('returns correctly for base case', () => {
    const node = document.createElement('div');
    expect(getModernOffsetsFromPoints(node, node, 0, node, 0)).toEqual({
      start: 0,
      end: 0,
    });
    expect(simpleModernOffsetsFromPoints(node, node, 0, node, 0)).toEqual({
      start: 0,
      end: 0,
    });
  });

  it('returns correctly for fuzz test', async () => {
    const fixtureRoot = await getFixture();
    const allNodes = [fixtureRoot].concat(
      Array.from(fixtureRoot.querySelectorAll('*')),
    );
    expect(allNodes.length).toBe(27);
    allNodes.slice().forEach(element => {
      // Add text nodes.
      allNodes.push(
        ...Array.from(element.childNodes).filter(n => n.nodeType === 3),
      );
    });
    expect(allNodes.length).toBe(41);

    function randomNode() {
      return allNodes[(Math.random() * allNodes.length) | 0];
    }
    function randomOffset(node) {
      return (
        (Math.random() *
          (1 +
            (node.nodeType === 3 ? node.nodeValue : node.childNodes).length)) |
        0
      );
    }

    for (let i = 0; i < 2000; i++) {
      const anchorNode = randomNode();
      const anchorOffset = randomOffset(anchorNode);
      const focusNode = randomNode();
      const focusOffset = randomOffset(focusNode);

      const offsets1 = getModernOffsetsFromPoints(
        fixtureRoot,
        anchorNode,
        anchorOffset,
        focusNode,
        focusOffset,
      );
      const offsets2 = simpleModernOffsetsFromPoints(
        fixtureRoot,
        anchorNode,
        anchorOffset,
        focusNode,
        focusOffset,
      );
      if (JSON.stringify(offsets1) !== JSON.stringify(offsets2)) {
        throw new Error(
          JSON.stringify(offsets1) +
            ' does not match ' +
            JSON.stringify(offsets2) +
            ' for anchorNode=allNodes[' +
            allNodes.indexOf(anchorNode) +
            '], anchorOffset=' +
            anchorOffset +
            ', focusNode=allNodes[' +
            allNodes.indexOf(focusNode) +
            '], focusOffset=' +
            focusOffset,
        );
      }
    }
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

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

const SEEDS = parseInt(process.env.PLAIN_ELEMENTS_SEEDS, 10) || 60;

// Renders random elements that change in random ways, and compares the result
// with a new root that renders the same. Also clicks on random elements, and
// interrupts some of the updates.
describe('ReactDOMPlainElementsFuzz', () => {
  beforeEach(() => {
    jest.resetModules();
    React = require('react');
    ReactDOM = require('react-dom');
    ReactDOMClient = require('react-dom/client');
    ({act} = require('internal-test-utils'));
  });

  function createRandom(seed) {
    let state = seed * 7919 + 1;
    return max => {
      state = (state * 48271) % 2147483647;
      return state % max;
    };
  }

  const TYPES = ['div', 'section', 'article', 'aside', 'main', 'span'];
  const KINDS = ['stateful', 'input', 'svg', 'ref', 'fragment', 'portal'];

  function createNode(random, depth, create) {
    const roll = random(20);
    if (depth > 0 && roll < 5) {
      return roll === 0
        ? {text: ''}
        : roll === 1
          ? {nothing: random(2) === 0 ? null : false}
          : {text: roll === 2 ? random(5) : 'text' + random(5)};
    }
    if (depth > 0 && roll === 5) {
      return {kind: KINDS[random(KINDS.length)], id: create(), n: random(3)};
    }
    const count = depth > 3 ? 0 : random(4);
    return {
      type: TYPES[random(TYPES.length)],
      key: random(3) === 0 ? 'key' + random(4) : null,
      title: random(2) === 0 ? 'title' + random(3) : null,
      onClick: random(3) === 0 ? 'handler' + random(3) : null,
      stops: random(8) === 0,
      single: count === 1 && random(2) === 0,
      children: Array.from({length: count}, () =>
        createNode(random, depth + 1, create),
      ),
    };
  }

  // Returns a tree with some differences. Most of them don't change its shape.
  function change(random, node, depth, create) {
    if (random(12) === 0) {
      return createNode(random, depth, create);
    }
    if (node.children === undefined) {
      return node.kind !== undefined
        ? {...node, n: random(3)}
        : random(2) === 0
          ? node
          : typeof node.text === 'string' && node.text !== ''
            ? {text: 'text' + random(5)}
            : node;
    }
    const children = node.children.map(child =>
      random(3) === 0 ? child : change(random, child, depth + 1, create),
    );
    if (node.single && random(3) === 0) {
      // A text without siblings isn't a node of its own.
      children[0] =
        random(2) === 0
          ? {text: ['', 'only', 'text'][random(3)]}
          : {type: 'span', key: null, children: []};
    }
    if (random(10) === 0) {
      children.reverse();
    } else if (random(12) === 0) {
      children.push(createNode(random, depth + 1, create));
    } else if (random(12) === 0) {
      children.pop();
    }
    return {
      ...node,
      title: random(4) === 0 ? 'title' + random(3) : node.title,
      onClick: random(4) === 0 ? 'handler' + random(3) : node.onClick,
      stops: random(8) === 0,
      single: children.length === 1 && node.single,
      children,
    };
  }

  for (let seed = 1; seed <= SEEDS; seed++) {
    it(`renders the same as a new root (${seed})`, async () => {
      const random = createRandom(seed);
      let lastId = 0;
      const create = () => 'id' + ++lastId;
      const portal = document.createElement('div');
      const attached = new Map();

      function Stateful({id, n}) {
        const [first] = React.useState(id);
        return (
          <u title={first}>
            <b>{n}</b>
          </u>
        );
      }
      function build(node, index, log, isFirst) {
        if ('nothing' in node) {
          return node.nothing;
        }
        if ('text' in node) {
          return node.text;
        }
        const {kind, id, n} = node;
        switch (kind) {
          case 'stateful':
            return <Stateful key={id} id={id} n={n} />;
          case 'input':
            return <input key={id} value={'value' + n} onChange={() => {}} />;
          case 'svg':
            return (
              <svg key={id}>
                <g>
                  <circle r={n} />
                </g>
              </svg>
            );
          case 'ref':
            return (
              <b
                key={id}
                id={id}
                ref={element => {
                  if (isFirst) {
                    attached.set(id, element);
                    return () => attached.delete(id);
                  }
                }}>
                <i>{n}</i>
              </b>
            );
          case 'fragment':
            return (
              <React.Fragment key={id}>
                <b>{n}</b>
                <i />
              </React.Fragment>
            );
          case 'portal':
            return isFirst
              ? ReactDOM.createPortal(<em>{n}</em>, portal, id)
              : null;
        }
        const Type = node.type;
        const keys = new Set();
        const children = node.children.map((child, i) => {
          let element = build(child, i, log, isFirst);
          // An only child often has no key, for example `{isOpen ? <b /> : 'text'}`.
          if (!node.single && element !== null && typeof element === 'object') {
            let key = element.key;
            if (key === null || keys.has(key)) {
              key = 'index' + i;
            }
            keys.add(key);
            if (element.key !== key && element.type !== undefined) {
              element = React.cloneElement(element, {key});
            }
          }
          return element;
        });
        return (
          <Type
            key={node.key}
            title={node.title}
            onClick={
              node.onClick === null
                ? undefined
                : event => {
                    log.push(node.onClick + ' ' + event.currentTarget.tagName);
                    if (node.stops) {
                      event.stopPropagation();
                    }
                  }
            }>
            {node.single ? children[0] : children}
          </Type>
        );
      }

      const log = [];
      const expectedLog = [];
      let setTree;
      let setOther;
      const Other = React.memo(function Other() {
        const [n, _setOther] = React.useState(0);
        setOther = _setOther;
        return (
          <p>
            <b>{n}</b>
          </p>
        );
      });
      function App({initial, isFirst, appLog}) {
        const [tree, _setTree] = React.useState(initial);
        if (isFirst) {
          setTree = _setTree;
        }
        return build(tree, 0, appLog, isFirst);
      }
      const container = document.createElement('div');
      document.body.appendChild(container);
      const root = ReactDOMClient.createRoot(container);
      let tree = createNode(random, 0, create);
      await act(() =>
        root.render(
          <>
            <App initial={tree} isFirst={true} appLog={log} />
            <Other />
          </>,
        ),
      );
      for (let step = 0; step < 8; step++) {
        const nextTree = change(random, tree, 0, create);
        const isInterrupted = random(3) === 0;
        await act(async () => {
          if (isInterrupted) {
            const between = change(random, tree, 0, create);
            React.startTransition(() => setTree(between));
            ReactDOM.flushSync(() => setOther(step));
            React.startTransition(() => setTree(nextTree));
          } else {
            setTree(nextTree);
            setOther(step);
          }
        });
        tree = nextTree;

        const expected = document.createElement('div');
        document.body.appendChild(expected);
        const expectedRoot = ReactDOMClient.createRoot(expected);
        await act(() =>
          expectedRoot.render(
            <App initial={tree} isFirst={false} appLog={expectedLog} />,
          ),
        );
        const html = container.innerHTML;
        const other = `<p><b>${step}</b></p>`;
        expect(html.endsWith(other)).toBe(true);
        expect(html.slice(0, -other.length)).toBe(expected.innerHTML);
        attached.forEach((element, id) => {
          expect(element.id).toBe(id);
          expect(container.contains(element)).toBe(true);
        });

        const elements = container.querySelectorAll('*');
        const expectedElements = expected.querySelectorAll('*');
        for (let i = 0; i < 4 && expectedElements.length > 0; i++) {
          const target = random(expectedElements.length);
          if (elements[target].click && expectedElements[target].click) {
            elements[target].click();
            expectedElements[target].click();
          }
        }
        expect(log).toEqual(expectedLog);
        await act(() => expectedRoot.unmount());
        document.body.removeChild(expected);
      }
      await act(() => root.unmount());
      expect(container.innerHTML).toBe('');
      expect(attached.size).toBe(0);
      document.body.removeChild(container);
    });
  }
});

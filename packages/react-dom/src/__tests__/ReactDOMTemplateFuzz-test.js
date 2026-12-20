/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @emails react-core
 */

'use strict';

const babel = require('@babel/core');

let React;
let ReactDOM;
let ReactDOMClient;
let ReactDOMServer;
let act;

const SEEDS = parseInt(process.env.TEMPLATE_SEEDS, 10) || 40;

// Compiles random JSX to templates, and compares what it renders with the same JSX
// without templates, while its values change in random ways.
describe('ReactDOMTemplateFuzz', () => {
  beforeEach(() => {
    jest.resetModules();
    React = require('react');
    ReactDOM = require('react-dom');
    ReactDOMClient = require('react-dom/client');
    ReactDOMServer = require('react-dom/server');
    ({act} = require('internal-test-utils'));
  });

  function createRandom(seed) {
    let state = seed * 7919 + 1;
    return max => {
      state = (state * 48271) % 2147483647;
      return state % max;
    };
  }

  const TYPES = ['div', 'section', 'article', 'main', 'span', 'u'];

  // Values are in `p`, with a kind for each.
  function createSource(random, kinds, depth) {
    const type = TYPES[random(TYPES.length)];
    const addValue = kind => `{p[${kinds.push(kind) - 1}]}`;
    let attributes = '';
    if (random(3) === 0) {
      attributes += ` title=${random(2) === 0 ? '"static"' : addValue('title')}`;
    }
    if (random(3) === 0) {
      attributes += ` className=${addValue('title')}`;
    }
    if (random(4) === 0) {
      attributes += ` style=${addValue('style')}`;
    }
    if (random(4) === 0) {
      attributes += ` data-empty`;
    }
    if (random(3) === 0) {
      attributes += ` onClick=${addValue('handler')}`;
    }
    let children = '';
    const count = depth > 3 ? 0 : random(4) + (depth === 0 ? 1 : 0);
    for (let i = 0; i < count; i++) {
      switch (random(5)) {
        case 0:
          children += 'static text ';
          break;
        case 1:
          children += addValue('child');
          break;
        case 2:
          children += '{null}{"static"}';
          break;
        default:
          children += createSource(random, kinds, depth + 1);
      }
    }
    return `<${type}${attributes}>${children}</${type}>`;
  }

  // The server separates text with comments, and writes styles without spaces.
  function removeServerDifferences(node) {
    Array.from(node.childNodes).forEach(child => {
      if (child.nodeType === 8) {
        child.remove();
      } else {
        if (child.nodeType === 1 && child.hasAttribute('style')) {
          child.style.cssText = String(child.style.cssText);
        }
        removeServerDifferences(child);
      }
    });
  }

  function createValue(random, kind, log) {
    switch (kind) {
      case 'title':
        return [undefined, null, 'a', 'b', 3][random(5)];
      case 'style':
        return [undefined, {color: 'red'}, {width: random(3)}][random(3)];
      case 'handler':
        return random(4) === 0
          ? undefined
          : event => log.push(event.currentTarget.nodeName, event.type);
      default:
        switch (random(16)) {
          case 0:
            return null;
          case 1:
            return '';
          case 2:
            return <i key="i">{random(3)}</i>;
          case 3:
            return [<i key="1" />, 'text'];
          case 4:
            return false;
          default:
            return random(2) === 0 ? random(5) : 'text' + random(5);
        }
    }
  }

  function compile(source, withTemplates) {
    const {code} = babel.transformSync(source, {
      configFile: false,
      babelrc: false,
      parserOpts: {plugins: ['jsx']},
      plugins: [
        ...(withTemplates
          ? [
              require.resolve(
                '../../../../scripts/babel/transform-element-templates',
              ),
            ]
          : []),
        require.resolve('@babel/plugin-transform-modules-commonjs'),
        [
          require.resolve('@babel/plugin-transform-react-jsx'),
          {runtime: 'classic'},
        ],
      ],
    });
    const exported = {};
    // eslint-disable-next-line no-new-func
    new Function('require', 'exports', 'React', code)(
      name => jest.requireActual(name),
      exported,
      React,
    );
    return exported.default;
  }

  async function run(seed) {
    const random = createRandom(seed);
    const kindsOfAll = [];
    const cases = [];
    for (let i = 0; i < 3; i++) {
      const kinds = [];
      cases.push(`case ${i}: return ${createSource(random, kinds, 0)};`);
      kindsOfAll.push(kinds);
    }
    const source = `export default function Row({n, p}) { switch (n) {${cases.join('\n')}} }`;
    const Row = compile(source, true);
    const ExpectedRow = compile(source, false);

    const log = [];
    const container = document.createElement('div');
    const expectedContainer = document.createElement('div');
    document.body.append(container, expectedContainer);
    let root = ReactDOMClient.createRoot(container);
    const expectedRoot = ReactDOMClient.createRoot(expectedContainer);
    let values = [];
    let ns = [];
    for (let step = 0; step < 12; step++) {
      const rows = [];
      const expectedRows = [];
      for (let i = 0; i < 3; i++) {
        if (step === 0 || random(5) === 0) {
          ns[i] = random(3);
          values[i] = null;
        }
        const kinds = kindsOfAll[ns[i]];
        values[i] = kinds.map((kind, j) =>
          values[i] === null || random(2) === 0
            ? createValue(random, kind, log)
            : values[i][j],
        );
        // Sometimes without a template.
        const Type = i === 0 && random(6) === 0 ? null : Row;
        const props = {n: ns[i], p: values[i]};
        rows.push(
          <section key={i}>
            {Type === null ? ExpectedRow(props) : Row(props)}
            <Row {...props} />
          </section>,
        );
        expectedRows.push(
          <section key={i}>
            {ExpectedRow(props)}
            <ExpectedRow {...props} />
          </section>,
        );
      }
      if (step === 0) {
        const html = ReactDOMServer.renderToString(rows);
        const expectedHTML = ReactDOMServer.renderToString(expectedRows);
        container.innerHTML = html;
        expectedContainer.innerHTML = expectedHTML;
        if (!container.isEqualNode(expectedContainer)) {
          expect({seed, source, html}).toEqual({
            seed,
            source,
            html: expectedHTML,
          });
        }
        if (random(2) === 0) {
          // Continue with this HTML.
          await act(() => root.unmount());
          container.innerHTML = html;
          await act(() => {
            root = ReactDOMClient.hydrateRoot(container, rows, {
              onRecoverableError(error) {
                throw error;
              },
            });
          });
        } else {
          container.innerHTML = '';
        }
        expectedContainer.innerHTML = '';
      }
      if (random(3) === 0) {
        // Leave a render behind, and start with others.
        React.startTransition(() => root.render(rows));
        ReactDOM.flushSync(() => {});
      }
      await act(() => root.render(rows));
      await act(() => expectedRoot.render(expectedRows));
      // The order of attributes can be different.
      const actualCopy = container.cloneNode(true);
      removeServerDifferences(actualCopy);
      if (!actualCopy.isEqualNode(expectedContainer)) {
        expect({seed, step, source, html: container.innerHTML}).toEqual({
          seed,
          step,
          source,
          html: expectedContainer.innerHTML,
        });
      }
      const all = container.querySelectorAll('*');
      const index = random(all.length);
      log.length = 0;
      all[index].click();
      const actual = log.splice(0).join();
      expectedContainer.querySelectorAll('*')[index].click();
      expect({seed, step, source, log: actual}).toEqual({
        seed,
        step,
        source,
        log: log.join(),
      });
    }
    await act(() => root.unmount());
    expect(container.innerHTML).toBe('');
    await act(() => expectedRoot.unmount());
    container.remove();
    expectedContainer.remove();
    values = [];
    ns = [];
  }

  it('renders the same with and without templates', async () => {
    for (let seed = 1; seed <= SEEDS; seed++) {
      await run(seed);
    }
  }, 600000);
});

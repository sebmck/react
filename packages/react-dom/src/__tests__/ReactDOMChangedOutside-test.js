/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @emails react-core
 */

'use strict';

const {
  createRandomApp,
  createRandom,
  resetTranslation,
  translators,
  wrapInExtension,
} = require('./utils/ChangedOutside');

// Translators and extensions change what's in the page. An update afterwards must not fail,
// and has to show the right content.
describe('ReactDOMChangedOutside', () => {
  let React;
  let ReactDOM;
  let ReactDOMClient;
  let ReactDOMServer;
  let Suspense;
  let act;
  let container;
  let root;
  let errors;
  let isTestOver;

  beforeEach(() => {
    isTestOver = false;
    jest.resetModules();
    resetTranslation();
    React = require('react');
    ReactDOM = require('react-dom');
    ReactDOMClient = require('react-dom/client');
    ReactDOMServer = require('react-dom/server');
    Suspense = React.Suspense;
    act = require('internal-test-utils').act;
    container = document.createElement('div');
    document.body.appendChild(container);
    errors = [];
    root = ReactDOMClient.createRoot(container, {
      onRecoverableError(error, {componentStack}) {
        errors.push(error);
      },
    });
  });

  afterEach(() => {
    isTestOver = true;
    container.remove();
  });

  // What's in elements that didn't change can still be translated.
  const getText = () => container.textContent.replace(/[[\]]/g, '');

  async function render(element) {
    await act(() => root.render(element));
  }

  function Passthrough({children}) {
    return children;
  }

  // The second one also has a component in it.
  const kinds = {
    plain: props => <p {...props} />,
    withComponent: ({children}) => (
      <p>
        {children}
        <Passthrough>{null}</Passthrough>
      </p>
    ),
  };

  Object.keys(kinds).forEach(kind => {
    const createParagraph = (...children) =>
      React.createElement(kinds[kind], null, ...children);

    describe(`${kind} elements`, () => {
      Object.keys(translators).forEach(name => {
        const translate = translators[name];

        async function renderTranslated(...children) {
          await render(createParagraph(...children));
          translate(container);
        }

        it(`removes a text that ${name} translated`, async () => {
          await renderTranslated('Hello ', <b>you</b>, 'there');
          const bold = container.querySelector('b');
          await render(createParagraph(false, <b>you</b>, 'there'));
          expect(getText()).toBe('youthere');
          expect(container.firstChild.childNodes.length).toBe(2);
          expect(container.querySelector('b')).toBe(bold);
        });

        it(`inserts before a text that ${name} translated`, async () => {
          await renderTranslated(null, 'Hello ', <b>you</b>, ' there');
          await render(
            createParagraph(<i>Oh. </i>, 'Hello ', <b>you</b>, ' there'),
          );
          expect(getText()).toBe('Oh. Hello you there');
        });

        it(`updates a text that ${name} translated`, async () => {
          await renderTranslated('There are ', 4, ' lights');
          await render(createParagraph('There are ', 5, ' lights'));
          expect(container.innerHTML).toBe('<p>There are 5 lights</p>');
          translate(container);
          expect(container.textContent).toMatch(/5/);
          await render(createParagraph('There were ', 5, ' lights'));
          expect(container.innerHTML).toBe('<p>There were 5 lights</p>');
          expect(errors).toEqual([]);
        });

        it(`updates one of two texts that ${name} translated`, async () => {
          await renderTranslated('One ', <b>two</b>, ' three ', 3);
          await render(createParagraph('One ', <b>two</b>, ' three ', 4));
          expect(getText()).toBe('One two three 4');
        });
      });
    });
  });

  it('restores a text that only moves', async () => {
    const createItems = keys => (
      <div>
        {keys.map(key => (
          <Passthrough key={key}>{key}</Passthrough>
        ))}
      </div>
    );
    await render(createItems(['a', 'b', 'c']));
    translators.Chrome(container);
    await render(createItems(['c', 'a', 'b']));
    expect(container.innerHTML).toBe('<div>cab</div>');
  });

  it('restores merged texts if the first one moves', async () => {
    const createItems = keys => (
      <div>
        {keys.map(key => (
          <Passthrough key={key}>{key}</Passthrough>
        ))}
      </div>
    );
    await render(createItems(['a']));
    await render(createItems(['a', 'b']));
    translators.Firefox(container);
    await render(createItems(['b', 'a']));
    expect(container.innerHTML).toBe('<div>ba</div>');
  });

  it('inserts before a text that Firefox used for another one', async () => {
    const createParagraph = isShown => (
      <p>
        {'one '}
        {isShown && <b>and </b>}
        {'two '}
        <i>three</i>
        {' four'}
      </p>
    );
    await render(createParagraph(false));
    translators.Firefox(container);
    await render(createParagraph(true));
    expect(getText()).toBe('one and two three four');
  });

  it('hides a translated text while something loads', async () => {
    let resolve;
    const promise = new Promise(r => (resolve = r));
    function Loads({wait}) {
      return wait ? React.use(promise) : 'done';
    }
    const App = ({wait}) => (
      <Suspense fallback={<i>Loading</i>}>
        {'Hello '}
        <Loads wait={wait} />
      </Suspense>
    );
    await render(<App wait={false} />);
    translators.Chrome(container);
    await render(<App wait={true} />);
    expect(container.textContent).toBe('Loading');
    await act(() => resolve('loaded'));
    expect(container.textContent).toBe('Hello loaded');
  });

  it('keeps what an extension added', async () => {
    const App = ({text}) => (
      <div>
        {text !== null && 'Label '}
        <textarea />
        {text}
      </div>
    );
    await render(<App text="one" />);
    const area = container.querySelector('textarea');
    const grammarly = document.createElement('grammarly-extension');
    area.after(grammarly);
    translators.Chrome(container);
    await render(<App text={null} />);
    expect(container.firstChild.childNodes.length).toBe(2);
    expect(container.querySelector('textarea')).toBe(area);
    expect(area.nextSibling).toBe(grammarly);
  });

  it('repairs what an extension wrapped', async () => {
    const App = ({shown}) => (
      <div>
        {shown && 'Call 123'}
        <b>now</b>
      </div>
    );
    await render(<App shown={true} />);
    wrapInExtension(container.firstChild.firstChild);
    expect(container.innerHTML).toBe(
      '<div><mark>Call 123</mark><b>now</b></div>',
    );
    await render(<App shown={false} />);
    expect(container.textContent).toBe('now');
    expect(errors.length).toBe(1);
  });

  it('reports what could be a bug, and keeps the state', async () => {
    let setCount;
    let setShown;
    function Counter() {
      const [count, set] = React.useState(0);
      setCount = set;
      return <i>{count}</i>;
    }
    function App() {
      const [shown, set] = React.useState(true);
      setShown = set;
      return (
        <div>
          {shown && <b>hi</b>}
          <Counter />
        </div>
      );
    }
    await render(<App />);
    await act(() => setCount(3));
    container.querySelector('b').remove();
    await act(() => setShown(false));
    expect(container.innerHTML).toBe('<div><i>3</i></div>');
    expect(errors.length).toBe(1);
    expect(errors[0].name).toBe('NotFoundError');
  });

  it('does not report what a translator did', async () => {
    await render(
      <div>
        {'a'}
        {<b />}
      </div>,
    );
    translators.Chrome(container);
    await render(
      <div>
        {null}
        {<b />}
      </div>,
    );
    expect(errors).toEqual([]);
  });

  it('updates and removes a portal', async () => {
    const target = document.createElement('div');
    const App = ({text}) => (
      <div>{text !== null && ReactDOM.createPortal(text, target)}</div>
    );
    await render(<App text="one" />);
    translators.Chrome(target);
    await render(<App text="two" />);
    expect(target.innerHTML).toBe('two');
    translators.Chrome(target);
    await render(<App text={null} />);
    expect(target.innerHTML).toBe('');
    expect(errors).toEqual([]);
  });

  // Safari puts a text of its own into the container, which we can't tell from one of the app.
  ['Chrome', 'Edge', 'Firefox'].forEach(name => {
    it(`removes a portal that ${name} translated along with its component`, async () => {
      const target = document.createElement('div');
      function Tooltip() {
        return ReactDOM.createPortal(
          <>
            hello <b>world</b>
          </>,
          target,
        );
      }
      await render(
        <main>
          <Tooltip />
        </main>,
      );
      translators[name](target);
      await render(<main />);
      expect(target.innerHTML).toBe('');
      await act(() => root.unmount());
      expect(target.innerHTML).toBe('');
    });
  });

  it('does not move the nodes of another portal into the same container', async () => {
    const target = document.createElement('div');
    const App = ({shown}) => (
      <>
        {ReactDOM.createPortal(
          [<b key="a">a</b>, shown && 'text', <b key="b">b</b>],
          target,
        )}
        {ReactDOM.createPortal(<i>c</i>, target)}
      </>
    );
    await render(<App shown={true} />);
    const [a, , b, c] = target.childNodes;
    target.childNodes[1].remove();
    const observer = new MutationObserver(() => {});
    observer.observe(target, {childList: true});
    await render(<App shown={false} />);
    expect(Array.from(target.childNodes)).toEqual([a, b, c]);
    expect(observer.takeRecords()).toEqual([]);
  });

  ['Chrome', 'Edge', 'Firefox'].forEach(name => {
    it(`keeps the texts of two portals that ${name} translated together`, async () => {
      const target = document.createElement('div');
      const Portal = ({text}) => ReactDOM.createPortal([text, '!'], target);
      const otherRoot = ReactDOMClient.createRoot(document.createElement('p'));
      const App = ({text}) => (
        <>
          <Portal text={text} />
          <Portal text="two" />
        </>
      );
      await render(<App text="one" />);
      await act(() => otherRoot.render(<Portal text="three" />));
      const getTarget = () => target.textContent.replace(/[[\]]/g, '');
      translators[name](target);
      await render(<App text="1" />);
      expect(getTarget()).toBe('1!two!three!');
      translators[name](target);
      await act(() => otherRoot.render(<Portal text="3" />));
      expect(getTarget()).toBe('1!two!3!');
      translators[name](target);
      // Only the first one goes.
      await render(<Portal key="other" text="two" />);
      expect(getTarget().split('!').sort()).toEqual(['', '3', 'two']);
      if (name !== 'Firefox') {
        // That one leaves nothing that tells its translation from a bug.
        expect(errors).toEqual([]);
      }
      await act(() => otherRoot.unmount());
    });

    // A hidden text is empty, so it isn't translated.
    it(`shows and hides texts next to one that ${name} translated`, async () => {
      const App = ({isShown, count}) => (
        <p>
          <React.Activity mode={isShown ? 'visible' : 'hidden'}>
            {Array.from({length: 12}, (_, i) => i + ' ')}
            <b>bold</b>
          </React.Activity>
          {'count '}
          {count}
          <i>!</i>
        </p>
      );
      const getVisible = () =>
        Array.from(container.firstChild.childNodes, node =>
          node.style && node.style.display === 'none' ? '' : node.textContent,
        )
          .join('')
          .replace(/[[\]]/g, '');
      const all = '0 1 2 3 4 5 6 7 8 9 10 11 bold';
      await render(<App isShown={false} count={0} />);
      for (let i = 1; i < 5; i++) {
        translators[name](container);
        const isShown = i % 2 === 1;
        await render(<App isShown={isShown} count={i} />);
        expect(getVisible()).toBe((isShown ? all : '') + 'count ' + i + '!');
      }
    });
  });

  it('shows and hides texts that Firefox used for another one', async () => {
    const App = ({isShown}) => (
      <p>
        <React.Activity mode={isShown ? 'visible' : 'hidden'}>
          {'some '}
          {'text '}
          <b>bold</b>
        </React.Activity>
        {'other '}
        {'text'}
      </p>
    );
    const getVisible = () => {
      const bold = container.querySelector('b');
      return bold.style.display === 'none'
        ? getText().replace('bold', '')
        : getText();
    };
    await render(<App isShown={false} />);
    translators.Firefox(container);
    // The translation of the other two is in a hidden text now.
    await render(<App isShown={true} />);
    expect(getVisible()).toBe('some text boldother text');
    await render(<App isShown={false} />);
    translators.Firefox(container);
    await render(<App isShown={true} />);
    translators.Firefox(container);
    await render(<App isShown={false} />);
    expect(getVisible()).toBe('other text');
  });

  ['Chrome', 'Edge'].forEach(name => {
    it(`shows its own texts again next to a translation of ${name}`, async () => {
      const target = document.createElement('div');
      const Portal = ({text}) => ReactDOM.createPortal(text, target);
      const App = ({text}) => (
        <>
          <Portal text={text} />
          <Portal text={<i>between</i>} />
          <Portal text="other" />
          <p>
            {text}
            <b>bold</b>
            {'own '}
            <u>line</u>
            {'text'}
          </p>
        </>
      );
      await render(<App text="one" />);
      const other = target.lastChild;
      const own = container.querySelector('p').childNodes[2];
      other.nodeValue = 'changed';
      own.nodeValue = 'my ';
      // Only the first text is translated.
      const first = document.createElement('div');
      first.append(target.firstChild);
      translators[name](first);
      target.prepend(...first.childNodes);
      await render(<App text="two" />);
      // It can't always tell what the page changed from a translation, so it never keeps that.
      expect(target.textContent).toBe('twobetweenother');
      // There's no translation in this one, but React found one before.
      container.querySelector('p').lastChild.nodeValue = 'words';
      await render(<App text="three" />);
      expect(container.textContent).toBe('threeboldmy linewords');
    });
  });

  ['Chrome', 'Edge'].forEach(name => {
    it(`updates all texts after an inserted element found a translation of ${name}`, async () => {
      const App = ({isOpen, count}) => (
        <>
          <p>
            {isOpen ? <b>new</b> : null}
            {Array.from({length: 12}, (_, i) => [
              <i key={'i' + i} />,
              i + ':' + count + ' ',
            ])}
          </p>
          <p>
            <u />
            {'last ' + count}
          </p>
        </>
      );
      const Lead = ({isOpen, count}) => (
        <>
          <div>
            {isOpen ? <b>new</b> : null}
            {'lead'}
          </div>
          <App isOpen={false} count={count} />
        </>
      );
      await render(<Lead isOpen={false} count={0} />);
      const [first, second] = container.querySelectorAll('p');
      translators[name](container.querySelector('div'));
      translators[name](second);
      await render(<Lead isOpen={true} count={0} />);
      expect(container.querySelector('div').textContent).toBe('newlead');
      await render(<Lead isOpen={true} count={1} />);
      expect(first.textContent).toContain('11:1');
      expect(second.textContent).toBe('last 1');
    });
  });

  it.each([
    7, 2146774898, 411778485, 39047185, 1702010238, 1989707282, 1061588104,
    2038801204, 38663155, 313227313,
  ])(
    'keeps the order of portals in one container, whatever is missing (seed %i)',
    async firstSeed => {
      let seed = firstSeed;
      const random = n => (seed = (seed * 48271) % 2147483647) % n;
      // If this takes too long, it doesn't go on during the next test.
      for (let round = 0; round < 30 && !isTestOver; round++) {
        const target = document.createElement('div');
        const count = 1 + random(3);
        const make = () =>
          Array.from({length: count}, () =>
            Array.from({length: 1 + random(4)}, (_, i) =>
              random(2) ? 't' + random(9) + ' ' : <i key={i}>e{random(9)}</i>,
            ),
          );
        const App = ({parts}) =>
          parts.map((part, i) =>
            ReactDOM.createPortal(part, target, String(i)),
          );
        const testRoot = ReactDOMClient.createRoot(
          document.createElement('div'),
        );
        try {
          let parts = make();
          await act(() => testRoot.render(<App parts={parts} />));
          const foreign = document.createElement('hr');
          if (random(2)) {
            target.insertBefore(
              foreign,
              target.childNodes[random(target.childNodes.length + 1)] || null,
            );
          }
          const texts = Array.from(target.childNodes).filter(
            n => n.nodeType === 3,
          );
          texts.forEach(text => {
            if (random(2)) {
              const font = document.createElement('font');
              font.style.verticalAlign = 'inherit';
              font.textContent = 'x';
              text.replaceWith(font);
            }
          });
          const hadFont = target.querySelector('font') !== null;
          parts = parts.map(part =>
            part.map((item, i) =>
              typeof item === 'string' ? 'n' + random(9) + ' ' : item,
            ),
          );
          await act(() => testRoot.render(<App parts={parts} />));
          foreign.remove();
          const expected = parts
            .map(part =>
              part
                .map(item =>
                  typeof item === 'string'
                    ? item
                    : 'e' + item.props.children[1],
                )
                .join(''),
            )
            .join('');
          if (hadFont && target.textContent !== expected) {
            throw new Error(
              'round ' +
                round +
                ': ' +
                target.innerHTML +
                ' instead of ' +
                expected,
            );
          }
        } finally {
          await act(() => testRoot.unmount());
        }
      }
    },
  );

  it('repairs a container once if many portals in it change', async () => {
    const target = document.createElement('div');
    const App = ({count}) =>
      Array.from({length: 50}, (_, i) =>
        ReactDOM.createPortal([count, ' tip'], target, String(i)),
      );
    await render(<App count={0} />);
    translators.Edge(target);
    const {get} = Object.getOwnPropertyDescriptor(Node.prototype, 'childNodes');
    let reads = 0;
    Object.defineProperty(target, 'childNodes', {
      get() {
        reads++;
        return get.call(this);
      },
    });
    await render(<App count={1} />);
    expect(reads).toBe(1);
    expect(target.textContent).toBe('1 tip'.repeat(50));
  });

  it('looks for portals once if many containers change', async () => {
    const count = 40;
    const targets = Array.from({length: count}, () =>
      document.createElement('div'),
    );
    const App = ({text}) =>
      targets.map((target, i) =>
        ReactDOM.createPortal([text, ' tip'], target, String(i)),
      );
    await render(<App text="one" />);
    targets.forEach(target => translators.Edge(target));
    // To find the roots, React asks for the target of each reference to a container.
    const deref = jest.spyOn(WeakRef.prototype, 'deref');
    await render(<App text="two" />);
    const reads = deref.mock.calls.length;
    deref.mockRestore();
    expect(targets.map(target => target.textContent)).toEqual(
      Array(count).fill('two tip'),
    );
    // That's once for each container, and one for the root.
    expect(reads).toBe(count + 1);
  });

  it('updates a text that Edge translated if others show and hide at once', async () => {
    const never = new Promise(() => {});
    const Loads = ({isLoading}) => (isLoading ? React.use(never) : null);
    const App = ({isShown}) => (
      <p>
        <React.Activity mode={isShown ? 'visible' : 'hidden'}>
          <Suspense fallback="Loading ">
            {Array.from({length: 12}, (_, i) => i + ' ')}
            <Loads isLoading={isShown} />
          </Suspense>
        </React.Activity>
        <b>
          {String(isShown)} {'text'}
        </b>
      </p>
    );
    await render(<App isShown={false} />);
    translators.Edge(container);
    await render(<App isShown={true} />);
    expect(getText()).toBe('Loading true text');
  });

  it('updates a text that Edge translated after many that are new', async () => {
    const App = ({count, rows}) => (
      <div>
        {Array.from({length: rows}, (_, i) => (
          <p key={i}>
            {count} {'row'}
          </p>
        ))}
        <footer>
          {count} {'rows'}
        </footer>
      </div>
    );
    await render(<App count={0} rows={0} />);
    translators.Edge(container);
    await render(<App count={1} rows={20} />);
    translators.Edge(container.querySelector('footer'));
    await render(<App count={2} rows={20} />);
    expect(getText()).toBe('2 row'.repeat(20) + '2 rows');
  });

  it('keeps a boundary together that is not hydrated yet', async () => {
    let isLoading = false;
    const never = new Promise(() => {});
    const Loads = () => (isLoading ? React.use(never) : <i>content</i>);
    const boundary = (
      <Suspense fallback="Loading">
        {'Some '}
        <Loads />
      </Suspense>
    );
    const App = ({text}) => (
      <div>
        {text}
        <b>bold</b>
        {boundary}
      </div>
    );
    await act(() => root.unmount());
    container.innerHTML = ReactDOMServer.renderToString(<App text="one" />);
    isLoading = true;
    await act(() => {
      root = ReactDOMClient.hydrateRoot(container, <App text="one" />);
    });
    const html = container.innerHTML;
    container.firstChild.firstChild.remove();
    await render(<App text="two" />);
    expect(container.innerHTML).toBe(html.replace('one', 'two'));
  });

  it('keeps a text of a boundary that is not hydrated yet', async () => {
    let isClient = false;
    const promise = new Promise(() => {});
    function Late() {
      if (isClient) {
        React.use(promise);
      }
      return 'late';
    }
    // It stays the same, so an update leaves it alone.
    const late = (
      <Suspense fallback={null}>
        <Late />
      </Suspense>
    );
    const App = ({text}) => (
      <p>
        {text}
        {late}
        <b>end</b>
      </p>
    );
    await act(() => root.unmount());
    container.remove();
    container = document.createElement('div');
    document.body.appendChild(container);
    container.innerHTML = ReactDOMServer.renderToString(<App text="one " />);
    isClient = true;
    await act(() => {
      root = ReactDOMClient.hydrateRoot(container, <App text="one " />);
    });
    translators.Chrome(container);
    await render(<App text="two " />);
    expect(getText()).toBe('two lateend');
  });

  describe('without the comments of a boundary that is not hydrated yet', () => {
    const removeComments = (element, pattern) => {
      const walker = document.createTreeWalker(
        element,
        NodeFilter.SHOW_COMMENT,
      );
      const comments = [];
      while (walker.nextNode()) {
        comments.push(walker.currentNode);
      }
      comments
        .filter(comment => pattern.test(comment.data))
        .forEach(comment => comment.remove());
    };
    const changes = {
      nothing: () => {},
      'the translator of Firefox': translators.Firefox,
      'an extension that removes comments': element =>
        removeComments(element, /^/),
      'an extension that removes the last comment': element =>
        removeComments(element, /^\/[$&]$/),
    };

    // Each update goes from `before` to `after`. The boundary is in both, or only in the first.
    const updates = {
      'removes it': [
        late => ['start', late, <u>end</u>],
        () => ['start', null, <u>end</u>],
      ],
      'changes what is in it': [
        (late, create) => ['start', create(0), <u>end</u>],
        (late, create) => ['start', create(1), <u>end</u>],
      ],
      'inserts before it': [
        late => ['start', null, late, <u>end</u>],
        late => ['start', <i>new</i>, late, <u>end</u>],
      ],
      'changes a text next to it': [
        late => ['start', late, <u>end</u>],
        late => ['changed', late, <u>end</u>],
      ],
      'hides and shows it': [
        late => [
          <React.Activity mode="visible">{late}</React.Activity>,
          <u>end</u>,
        ],
        late => [
          <React.Activity mode="hidden">{late}</React.Activity>,
          <u>end</u>,
        ],
        late => [
          <React.Activity mode="visible">{late}</React.Activity>,
          <u>end</u>,
        ],
      ],
      // Only its code arrives.
      'does not come': [late => ['start', late, <u>end</u>]],
    };

    async function run(kind, change, steps) {
      let isClient = false;
      let resolve;
      const promise = new Promise(r => (resolve = r));
      function Late({count}) {
        if (isClient) {
          React.use(promise);
        }
        return <b>late {count}</b>;
      }
      const create = count =>
        kind === 'Suspense' ? (
          <Suspense fallback="waits">
            <Late count={count} />
            tail
          </Suspense>
        ) : (
          <React.Activity>
            <Late count={count} />
            tail
          </React.Activity>
        );
      const late = create(0);
      const elements = steps.map(step =>
        React.createElement('p', null, ...step(late, create)),
      );
      const element = document.createElement('div');
      document.body.appendChild(element);
      element.innerHTML = ReactDOMServer.renderToString(elements[0]);
      isClient = true;
      let testRoot;
      await act(() => {
        testRoot = ReactDOMClient.hydrateRoot(element, elements[0], {
          onRecoverableError() {},
        });
      });
      // Something that isn't from the server or from React.
      element.firstChild.appendChild(document.createElement('hr'));
      change(element);
      const texts = [];
      const readText = () =>
        texts.push(element.textContent.replace(/[[\]]/g, ''));
      for (let i = 1; i < elements.length; i++) {
        await act(() => testRoot.render(elements[i]));
        readText();
      }
      await act(() => resolve());
      readText();
      await act(() => testRoot.render(<p>{[<b key="b">done</b>, ' text']}</p>));
      readText();
      expect(element.querySelectorAll('hr').length).toBe(1);
      await act(() => testRoot.unmount());
      element.remove();
      return texts;
    }

    it.each([false, true])(
      'removes what the server has shown after React looked (in another one: %s)',
      async isNested => {
        const never = new Promise(() => {});
        const Late = () => React.use(never);
        const late = (
          <Suspense fallback={<i>waits</i>}>
            <Late />
          </Suspense>
        );
        const App = ({isThere}) => (
          <p>
            start
            {isThere && (isNested ? <Suspense>{late}</Suspense> : late)}
            <u>end</u>
          </p>
        );
        const element = document.createElement('div');
        document.body.appendChild(element);
        const inner =
          '<!--$?--><template id="B:0"></template><i>waits</i><!--/$-->';
        element.innerHTML = `<p>start${
          isNested ? `<!--$-->${inner}<!--/$-->` : inner
        }<u>end</u></p>`;
        jest.spyOn(document, 'readyState', 'get').mockReturnValue('loading');
        let testRoot;
        await act(() => {
          testRoot = ReactDOMClient.hydrateRoot(
            element,
            <App isThere={true} />,
            {onRecoverableError() {}},
          );
        });
        // This is what the server's script does.
        const comment = element.querySelector('template').previousSibling;
        element.querySelector('template').remove();
        element.querySelector('i').remove();
        comment.data = '$';
        const shown = document.createElement('b');
        shown.textContent = 'late';
        comment.after(shown);
        await act(() => comment._reactRetry());
        expect(element.textContent).toBe('startlateend');

        removeComments(element, /^/);
        await act(() => testRoot.render(<App isThere={false} />));
        expect(element.innerHTML).toBe('<p>start<u>end</u></p>');
        jest.restoreAllMocks();
        await act(() => testRoot.unmount());
        element.remove();
      },
    );

    ['Suspense', 'Activity'].forEach(kind => {
      Object.keys(updates).forEach(update => {
        it(`goes on after an update that ${update} (${kind})`, async () => {
          const texts = {};
          for (const change in changes) {
            resetTranslation();
            texts[change] = await run(kind, changes[change], updates[update]);
          }
          for (const change in changes) {
            expect([change, texts[change]]).toEqual([change, texts.nothing]);
          }
          expect(texts.nothing[texts.nothing.length - 1]).toBe('done text');
        });
      });
    });
  });

  it('keeps a text of an element that is hidden while it is repaired', async () => {
    const App = ({mode, text}) => (
      <React.Activity mode={mode}>
        <p>
          {text}
          <b>end</b>
        </p>
      </React.Activity>
    );
    await render(<App mode="visible" text="one " />);
    translators.Chrome(container);
    await render(<App mode="hidden" text="one " />);
    await render(<App mode="hidden" text="two " />);
    await render(<App mode="visible" text="two " />);
    expect(getText()).toBe('two end');
  });

  it('keeps a text next to a root that something else added', async () => {
    await render(['Hello', <b key="b">there</b>]);
    container.append(' not ours');
    translators.Chrome(container);
    container.lastChild.replaceWith(' not ours');
    await render(['Bye', <b key="b">there</b>]);
    expect(getText()).toBe('Byethere not ours');
  });

  it('repairs a translated text before layout effects read it', async () => {
    let setCount;
    const texts = [];
    function Counter() {
      const [count, set] = React.useState(0);
      setCount = set;
      React.useLayoutEffect(() => {
        texts.push(getText());
      }, [count]);
      return (
        <p>
          one{count}X{count}
        </p>
      );
    }
    await render(<Counter />);
    translators.Chrome(container);
    ReactDOM.flushSync(() => setCount(50));
    expect(getText()).toBe('one50X50');
    expect(texts).toEqual(['one0X0', 'one50X50']);
  });

  it('leaves an element alone whose content something else replaced', async () => {
    const App = ({progress}) => <div>Loading {progress}%</div>;
    await render(<App progress={1} />);
    container.firstChild.innerHTML = '<canvas></canvas>';
    await render(<App progress={2} />);
    expect(container.innerHTML).toBe('<div><canvas></canvas></div>');
    expect(errors).toEqual([]);
  });

  it('keeps the focus of a field that an extension wrapped', async () => {
    const onBlur = jest.fn();
    const App = ({shown}) => (
      <div>
        {shown && <b>label</b>}
        <input onBlur={onBlur} />
      </div>
    );
    await render(<App shown={true} />);
    const input = container.querySelector('input');
    wrapInExtension(input);
    input.focus();
    container.querySelector('b').remove();
    await render(<App shown={false} />);
    expect(container.firstChild.lastChild).toBe(input);
    expect(document.activeElement).toBe(input);
    expect(onBlur).not.toHaveBeenCalled();
  });

  it('goes on if a parent cannot be repaired', async () => {
    const App = ({shown, text}) => (
      <section>
        <div>
          {shown && <b>x</b>}
          <p />
        </div>
        {text}
        <i />
      </section>
    );
    await render(<App shown={true} text="one" />);
    const section = container.firstChild;
    const p = container.querySelector('p');
    container.querySelector('b').remove();
    // Something put the parent into its own child.
    section.append(p);
    p.append(container.querySelector('div'));
    await render(<App shown={false} text="two" />);
    expect(errors.length).toBe(1);
    expect(section.textContent).toBe('two');
    await render(null);
    expect(container.innerHTML).toBe('');
  });

  it('updates an <output> after its form was reset', async () => {
    let setCount;
    function App() {
      const [count, set] = React.useState(1);
      setCount = set;
      return (
        <form>
          <output>
            {count} of {count + 1}
          </output>
        </form>
      );
    }
    await render(<App />);
    // The browser replaces everything in an <output> by a single text then.
    container.firstChild.reset();
    await act(() => setCount(5));
    expect(container.querySelector('output').textContent).toBe('5 of 6');
    expect(errors).toEqual([]);
  });

  it('unmounts a translated root', async () => {
    await render('Hello');
    translators.Chrome(container);
    await act(() => root.unmount());
    expect(container.innerHTML).toBe('');
  });

  it('leaves a text alone that something else changed in place', async () => {
    await render(
      <p>
        {'a'}
        {'b'}
      </p>,
    );
    container.firstChild.lastChild.nodeValue = 'changed';
    await render(
      <p>
        {'c'}
        {'b'}
      </p>,
    );
    expect(container.innerHTML).toBe('<p>cchanged</p>');
  });

  it.each(['Chrome', 'Edge'])('keeps the translation of %s', async name => {
    let setCount;
    function App() {
      const [count, set] = React.useState(4);
      setCount = set;
      return (
        <main>
          <h1>Title</h1>
          <p>
            There are {count} <b>big</b> lights
          </p>
          <Passthrough>{'More '}</Passthrough>
          <Passthrough>{'text'}</Passthrough>
        </main>
      );
    }
    await act(() => root.unmount());
    container.innerHTML = ReactDOMServer.renderToString(<App />);
    translators[name](container);
    const translated = container.innerHTML;
    const title = container.querySelector('h1');
    await act(() => {
      root = ReactDOMClient.hydrateRoot(container, <App />, {
        onRecoverableError: error => errors.push(error),
      });
    });
    expect(errors).toEqual([]);
    expect(container.innerHTML).toBe(translated);
    expect(container.querySelector('h1')).toBe(title);
    await act(() => setCount(5));
    expect(container.querySelector('p').textContent).toBe(
      'There are 5 [big] lights',
    );
  });

  it('updates a translated page if texts in an iframe change first', async () => {
    const iframe = document.createElement('iframe');
    document.body.appendChild(iframe);
    const App = ({count}) => {
      const rows = Array.from({length: 12}, (_, i) => (
        <p key={i}>
          {'Row '}
          {count}
        </p>
      ));
      return (
        <>
          {ReactDOM.createPortal(rows, iframe.contentDocument.body)}
          {rows}
        </>
      );
    };
    try {
      await render(<App count={1} />);
      // This doesn't translate the iframe.
      translators.Chrome(container);
      await render(<App count={2} />);
      expect(getText()).toBe('Row 2'.repeat(12));
      expect(errors).toEqual([]);
    } finally {
      iframe.remove();
    }
  });

  // Random updates, with random changes from outside in between. With only one seed, it
  // prints the page after each step.
  const firstSeed = +(process.env.CHANGED_OUTSIDE_SEED || 1);
  const seedCount = +(
    process.env.CHANGED_OUTSIDE_SEEDS ||
    (process.env.CHANGED_OUTSIDE_SEED ? 1 : 200)
  );
  it(
    'survives random changes',
    async () => {
      for (let seed = firstSeed; seed < firstSeed + seedCount; seed++) {
        resetTranslation();
        const random = createRandom(seed);
        const app = createRandomApp(React, ReactDOM, random);
        const target = document.createElement('div');
        document.body.appendChild(target);
        const failures = [];
        const randomRoot = ReactDOMClient.createRoot(target, {
          onRecoverableError() {},
          onUncaughtError: error => failures.push(error),
        });
        try {
          for (let step = 0; step < 8; step++) {
            const {element, change} = app.next();
            await act(() => randomRoot.render(element));
            const updated = target.innerHTML;
            app.check(target);
            change(target);
            if (seedCount === 1) {
              process.stdout.write(`${updated}\n  -> ${target.innerHTML}\n`);
            }
          }
          await act(() => randomRoot.unmount());
          if (!app.hasBugs) {
            expect(target.textContent).toBe('');
          }
        } catch (error) {
          failures.push(error);
        }
        target.remove();
        if (failures.length > 0) {
          throw new Error(`Seed ${seed}: ${failures[0].message}`, {
            cause: failures[0],
          });
        }
      }
    },
    60 * 60 * 1000,
  );
});

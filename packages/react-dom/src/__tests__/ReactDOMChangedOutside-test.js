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

  beforeEach(() => {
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

  // The first element has everything in it without fibers. The second one has them.
  const kinds = {
    plain: props => <p {...props} />,
    fibers: ({children}) => (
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

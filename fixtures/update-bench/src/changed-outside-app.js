import * as React from 'react';
import * as ReactDOM from 'react-dom';
import {createRoot, hydrateRoot} from 'react-dom/client';
import {
  createRandom,
  createRandomApp,
  resetTranslation,
  translators,
} from '../../../packages/react-dom/src/__tests__/utils/ChangedOutside';

// See check-changed-outside.js.

const {flushSync} = ReactDOM;
const withoutBrackets = text => text.replace(/[[\]]/g, '');

function createContainer() {
  resetTranslation();
  const container = document.createElement('div');
  document.body.appendChild(container);
  return container;
}

function render(root, element) {
  flushSync(() => root.render(element));
}

// Returns the first error of each kind of failure, with how often it happened.
window.runRandomApps = (first, last) => {
  const failures = {};
  let failed = 0;
  let count = 0;
  for (let seed = first; seed <= last; seed++) {
    const app = createRandomApp(React, ReactDOM, createRandom(seed));
    const container = createContainer();
    let failure = null;
    const root = createRoot(container, {
      onRecoverableError() {},
      onUncaughtError(error) {
        failure ||= error;
      },
    });
    try {
      for (let step = 0; step < 8 && failure === null; step++) {
        const {element, change} = app.next();
        render(root, element);
        if (failure === null) {
          app.check(container);
        }
        change(container);
      }
      flushSync(() => root.unmount());
    } catch (error) {
      failure ||= error;
    }
    container.remove();
    count++;
    if (failure !== null) {
      failed++;
      const kind = failure.name === 'Error' ? 'wrong content' : failure.name;
      failures[kind] ||= {
        count: 0,
        example: `seed ${seed}: ${failure.message}`,
      };
      failures[kind].count++;
    }
  }
  return {count, failed, failures};
};

const Text = ({children}) => children;
const cases = {
  'remove a text': [
    <p>
      {'Hello '}
      <b>you</b>
    </p>,
    <p>
      {null}
      <b>you</b>
    </p>,
    'you',
  ],
  'insert before a text': [
    <p>
      {null}
      {'Hello '}
      <b>you</b>
    </p>,
    <p>
      <i>Oh. </i>
      {'Hello '}
      <b>you</b>
    </p>,
    'Oh. Hello you',
  ],
  'update a number': [
    <p>There are {4} lights</p>,
    <p>There are {5} lights</p>,
    'There are 5 lights',
  ],
  'update a component': [
    <div>
      <Text>{'Lights: '}</Text>
      <Text>{'on'}</Text>
    </div>,
    <div>
      <Text>{'Lights: '}</Text>
      <Text>{'off'}</Text>
    </div>,
    'Lights: off',
  ],
};
window.caseNames = Object.keys(cases);
window.translatorNames = Object.keys(translators);

window.runCase = (name, translator) => {
  const [before, after, expected] = cases[name];
  const container = createContainer();
  let failure = null;
  const root = createRoot(container, {
    onRecoverableError() {},
    onUncaughtError(error) {
      failure = error.name;
    },
  });
  render(root, before);
  translators[translator](container);
  render(root, after);
  const text = withoutBrackets(container.textContent);
  container.remove();
  return failure || (text === expected ? 'yes' : JSON.stringify(text));
};

// Chrome watches the page, and translates each new text.
window.runWhileTranslating = async () => {
  const container = createContainer();
  const root = createRoot(container);
  const App = ({count}) => (
    <p>
      There are {count} {count % 2 === 0 && 'bright '}lights
    </p>
  );
  render(root, <App count={0} />);
  let translations = 0;
  const translate = () => {
    if (
      Array.from(container.firstChild.childNodes).some(
        node => node.nodeType === 3 && node.nodeValue.trim() !== ''
      )
    ) {
      translations++;
      translators.Chrome(container);
    }
  };
  const observer = new MutationObserver(translate);
  translate();
  observer.observe(container, {
    childList: true,
    subtree: true,
    characterData: true,
  });
  for (let count = 1; count <= 10; count++) {
    render(root, <App count={count} />);
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  observer.disconnect();
  return {html: container.innerHTML, translations};
};

window.runHydration = async () => {
  const App = () => {
    const [count, setCount] = React.useState(4);
    return (
      <main>
        <h1>Title</h1>
        <p>
          There are {count} <b>big</b> lights
        </p>
        <button onClick={() => setCount(count + 1)}>More</button>
      </main>
    );
  };
  const container = createContainer();
  container.innerHTML =
    '<main><h1>Title</h1><p>There are <!-- -->4<!-- --> <b>big</b> lights</p>' +
    '<button>More</button></main>';
  translators.Chrome(container);
  const title = container.querySelector('h1');
  const html = container.innerHTML;
  const errors = [];
  hydrateRoot(container, <App />, {
    onRecoverableError: error => errors.push(error.message),
  });
  await new Promise(resolve => setTimeout(resolve, 50));
  const kept =
    container.querySelector('h1') === title && container.innerHTML === html;
  container.querySelector('button').click();
  await new Promise(resolve => setTimeout(resolve, 50));
  const text = withoutBrackets(container.querySelector('p').textContent);
  return {kept, errors: errors.length, text};
};

import {
  createContext,
  memo,
  startTransition,
  useContext,
  useMemo,
  useState,
} from 'react';
import {flushSync} from 'react-dom';
import {createRoot} from 'react-dom/client';

const MESSAGE_COUNT = 240;
const MS_PER_MESSAGE = 4;
const MS_BETWEEN_KEYS = 110;

let renderedMessages = 0;

// Stands for a component that takes a while to render. It's memoized, so it
// doesn't have to render again if React kept it.
const Message = memo(function Message({message}) {
  renderedMessages++;
  const end = performance.now() + MS_PER_MESSAGE;
  while (performance.now() < end) {}
  return <li>Message {message.number}</li>;
});

function Input() {
  const [text, setText] = useState('');
  return (
    <input
      value={text}
      readOnly={true}
      onKeyDown={event => setText(text + event.key)}
    />
  );
}

let setIsPageOpen;

// If this mounts again, it has other messages, so all of them render again.
function Messages() {
  const [messages] = useState(() =>
    Array.from({length: MESSAGE_COUNT}, (_, number) => ({number}))
  );
  return (
    <ul id="page">
      {messages.map(message => (
        <Message key={message.number} message={message} />
      ))}
    </ul>
  );
}

function App() {
  const [isOpen, setIsOpen] = useState(false);
  setIsPageOpen = setIsOpen;
  return (
    <>
      <Input />
      {isOpen ? <Messages /> : null}
    </>
  );
}

// Every router has a context like this, which changes in the transition that opens
// the page.
const Navigation = createContext(null);

function Link({to}) {
  const {path} = useContext(Navigation);
  return <a className={path === to ? 'current' : ''}>{to}</a>;
}

function Route() {
  const {path} = useContext(Navigation);
  return path === '/messages' ? <Messages /> : <p>Home</p>;
}

function Layout() {
  return (
    <>
      <header>
        <nav>
          <Link to="/" />
          <Link to="/messages" />
        </nav>
        <Input />
      </header>
      <main>
        <Route />
      </main>
    </>
  );
}

function AppWithRouter() {
  const [path, setPath] = useState('/');
  setIsPageOpen = () => setPath('/messages');
  const navigation = useMemo(() => ({path, goTo: setPath}), [path]);
  return (
    <Navigation value={navigation}>
      <Layout />
    </Navigation>
  );
}

// The text is in the state of the component around the page, like in many small apps.
// So that and the page itself render again with each key.
function AppWithText() {
  const [text, setText] = useState('');
  const [isOpen, setIsOpen] = useState(false);
  setIsPageOpen = setIsOpen;
  return (
    <>
      <input
        value={text}
        readOnly={true}
        onKeyDown={event => setText(text + event.key)}
      />
      {isOpen ? <Messages /> : null}
    </>
  );
}

const apps = {
  default: App,
  router: AppWithRouter,
  text: AppWithText,
};

window.mountApp = name => {
  const TestedApp = apps[name];
  const container = document.createElement('div');
  document.body.append(container);
  flushSync(() => createRoot(container).render(<TestedApp />));
};

// Opens the page in a transition. Resolves when it's in the document, which may
// never happen.
window.openPage = async isTyping => {
  const input = document.querySelector('input');
  let typedText = '';
  const typeKey = () => {
    const key = 'abcdefghij'[typedText.length % 10];
    typedText += key;
    input.dispatchEvent(new KeyboardEvent('keydown', {key, bubbles: true}));
  };

  const start = performance.now();
  const isOpen = new Promise(resolve => {
    new MutationObserver((_, observer) => {
      if (document.getElementById('page') !== null) {
        observer.disconnect();
        resolve();
      }
    }).observe(document.body, {childList: true, subtree: true});
  });
  const interval = isTyping ? setInterval(typeKey, MS_BETWEEN_KEYS) : null;
  startTransition(() => setIsPageOpen(true));
  await isOpen;
  const duration = performance.now() - start;
  clearInterval(interval);

  if (input.value !== typedText) {
    throw new Error(`The input has "${input.value}", not "${typedText}".`);
  }
  if (isTyping && typedText === '') {
    throw new Error('The page opened before anything was typed.');
  }
  return {
    duration,
    renderedMessages,
    keyCount: typedText.length,
    output: document.getElementById('page').outerHTML,
  };
};

const SWITCH_ROUNDS = 5;
const ROWS_PER_PAGE = 2000;
const ROWS_BEFORE_SWITCH = 400;

let renderedRows = 0;

const PageRow = memo(function PageRow({index, text}) {
  renderedRows++;
  // Stands for what a real component does.
  let sum = 0;
  for (let i = 0; i < 60000; i++) {
    sum += Math.sqrt(i + index);
  }
  return (
    <div className="row" title={sum < 0 ? 'n' : 'p'}>
      <b>{text}</b>
      <i>{index}</i>
      <span>text</span>
    </div>
  );
});

let setPage;

function Pages() {
  const [page, setCurrentPage] = useState('home');
  setPage = setCurrentPage;
  if (page === 'home') {
    return <p>home</p>;
  }
  return (
    <section key={page} id={page}>
      {Array.from({length: ROWS_PER_PAGE}, (_, i) => (
        <PageRow key={i} index={i} text={page} />
      ))}
    </section>
  );
}

// Checks between all tasks of the browser, so also between those of React.
async function waitUntil(condition) {
  const {port1, port2} = new MessageChannel();
  while (!condition()) {
    await new Promise(resolve => {
      port1.onmessage = resolve;
      port2.postMessage(null);
    });
  }
  port1.close();
}

async function switchPagesOnce() {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  flushSync(() => root.render(<Pages />));
  await new Promise(resolve => setTimeout(resolve, 30));

  renderedRows = 0;
  startTransition(() => setPage('first'));
  await waitUntil(() => renderedRows >= ROWS_BEFORE_SWITCH);
  const start = performance.now();
  startTransition(() => setPage('second'));
  await waitUntil(() => container.querySelector('#second') !== null);
  const duration = performance.now() - start;
  const output = container.innerHTML;
  root.unmount();
  container.remove();
  return {duration, output};
}

// Opens a page, and another one while the first is still rendering. Returns how long
// it took from then until the second is there.
window.switchPages = async () => {
  // The first time is slower, because the browser hasn't optimized the code yet.
  await switchPagesOnce();
  const results = [];
  for (let i = 0; i < SWITCH_ROUNDS; i++) {
    window.collectRecentGarbage();
    results.push(await switchPagesOnce());
  }
  results.sort((a, b) => a.duration - b.duration);
  return results[SWITCH_ROUNDS >> 1];
};

import {memo, startTransition, useState} from 'react';
import {flushSync} from 'react-dom';
import {createRoot} from 'react-dom/client';

const MESSAGE_COUNT = 240;
const MS_PER_MESSAGE = 4;
const MS_BETWEEN_KEYS = 110;

let renderedMessages = 0;

// Stands for a component that takes a while to render. It's memoized, so it
// doesn't have to render again if React kept it.
const Message = memo(function Message({number}) {
  renderedMessages++;
  const end = performance.now() + MS_PER_MESSAGE;
  while (performance.now() < end) {}
  return <li>Message {number}</li>;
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

function Page() {
  const [isOpen, setIsOpen] = useState(false);
  setIsPageOpen = setIsOpen;
  if (!isOpen) {
    return null;
  }
  return (
    <ul id="page">
      {Array.from({length: MESSAGE_COUNT}, (_, i) => (
        <Message key={i} number={i} />
      ))}
    </ul>
  );
}

window.mountApp = () => {
  const container = document.createElement('div');
  document.body.append(container);
  flushSync(() =>
    createRoot(container).render(
      <>
        <Input />
        <Page />
      </>
    )
  );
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

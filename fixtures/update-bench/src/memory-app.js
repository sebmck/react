import {startTransition, useLayoutEffect, useState} from 'react';
import {flushSync} from 'react-dom';
import {createRoot} from 'react-dom/client';

const ROW_COUNT = 10000;
const ROWS_BEFORE_PAUSE = 9000;

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

// React continues a render that it paused when it gets a message from itself.
// Holding these messages back keeps the render paused, for as long as it takes
// to measure the memory.
let isPaused = false;
let heldMessages = [];
const postMessage = MessagePort.prototype.postMessage;
MessagePort.prototype.postMessage = function (...args) {
  if (isPaused) {
    heldMessages.push(() => postMessage.apply(this, args));
  } else {
    postMessage.apply(this, args);
  }
};

function continueRendering() {
  isPaused = false;
  const messages = heldMessages;
  heldMessages = [];
  messages.forEach(send => send());
}

let renderedRows = 0;
let onPause = null;

function Row({number, value}) {
  const [clicks, setClicks] = useState(0);
  renderedRows++;
  if (onPause !== null && renderedRows === ROWS_BEFORE_PAUSE) {
    isPaused = true;
    // React only pauses if it has rendered for a while.
    const end = performance.now() + 50;
    while (performance.now() < end) {}
    onPause();
  }
  return (
    <li className="row">
      <span className="name">{'Row ' + number}</span>
      <b className="count">{value + clicks}</b>
      <button onClick={() => setClicks(clicks + 1)}>Add</button>
    </li>
  );
}

let setListValue;
let setInputText;
let onListCommit = () => {};

function List() {
  const [value, setValue] = useState(0);
  setListValue = setValue;
  useLayoutEffect(() => onListCommit(), [value]);
  return (
    <ul>
      {Array.from({length: ROW_COUNT}, (_, i) => (
        <Row key={i} number={i} value={value} />
      ))}
    </ul>
  );
}

function Input() {
  const [text, setText] = useState('');
  setInputText = setText;
  return <input value={text} readOnly={true} />;
}

let root;
let container;
let lastValue = 0;
let typedCount = 0;

function checkRows(expectedValue) {
  const counts = container.querySelectorAll('.count');
  if (
    counts.length !== ROW_COUNT ||
    counts[0].textContent !== String(expectedValue) ||
    counts[ROW_COUNT - 1].textContent !== String(expectedValue)
  ) {
    throw new Error(`The rows don't show ${expectedValue}.`);
  }
}

window.mountList = () => {
  container = document.createElement('div');
  // Layout and painting would be the same for each build.
  container.style.display = 'none';
  document.body.append(container);
  root = createRoot(container);
  flushSync(() =>
    root.render(
      <>
        <Input />
        <List />
      </>
    )
  );
  lastValue = 0;
  checkRows(0);
};

window.updateList = () => {
  lastValue++;
  flushSync(() => setListValue(lastValue));
  checkRows(lastValue);
};

// Starts to update the list in a transition, and pauses it at 9,000 rows.
window.pauseUpdate = async () => {
  const shownValue = container.querySelector('.count').textContent;
  renderedRows = 0;
  lastValue++;
  await new Promise(resolve => {
    onPause = resolve;
    continueRendering();
    startTransition(() => setListValue(lastValue));
  });
  onPause = null;
  await wait(20);
  if (renderedRows !== ROWS_BEFORE_PAUSE) {
    throw new Error(`The render paused at ${renderedRows} rows.`);
  }
  checkRows(shownValue);
};

// Updates the input while the list is paused.
window.typeInInput = () => {
  const text = `typed ${++typedCount}`;
  flushSync(() => setInputText(text));
  if (container.querySelector('input').value !== text) {
    throw new Error("The input wasn't updated.");
  }
};

window.finishUpdate = async () => {
  await new Promise(resolve => {
    onListCommit = resolve;
    continueRendering();
  });
  onListCommit = () => {};
  checkRows(lastValue);
};

window.unmountList = () => {
  flushSync(() => root.unmount());
  if (container.childNodes.length !== 0) {
    throw new Error("The list wasn't removed.");
  }
  container.remove();
  // These would keep parts of the list in memory, which isn't React's fault.
  root = container = setListValue = setInputText = null;
};

window.getOutput = () => container.innerHTML;

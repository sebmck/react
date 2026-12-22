// A list of 10,000 rows, for memory.js.

import {continueRendering, pauseRendering} from './pause-rendering';
import {startTransition, useLayoutEffect, useState} from 'react';
import {flushSync} from 'react-dom';
import {createRoot} from 'react-dom/client';

const ROW_COUNT = 10000;
const ROWS_BEFORE_PAUSE = 9000;

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

let renderedRows = 0;
let onPause = null;

function Row({number, value}) {
  const [clicks, setClicks] = useState(0);
  renderedRows++;
  if (onPause !== null && renderedRows === ROWS_BEFORE_PAUSE) {
    pauseRendering();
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

function mountList() {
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
}

function updateList() {
  lastValue++;
  flushSync(() => setListValue(lastValue));
  checkRows(lastValue);
}

// Starts to update the list in a transition, and pauses it at 9,000 rows.
async function pauseUpdate() {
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
}

// Updates the input while the list is paused.
function typeInInput() {
  const text = `typed ${++typedCount}`;
  flushSync(() => setInputText(text));
  if (container.querySelector('input').value !== text) {
    throw new Error("The input wasn't updated.");
  }
}

async function finishUpdate() {
  await new Promise(resolve => {
    onListCommit = resolve;
    continueRendering();
  });
  onListCommit = () => {};
  checkRows(lastValue);
}

function unmountList() {
  flushSync(() => root.unmount());
  if (container.childNodes.length !== 0) {
    throw new Error("The list wasn't removed.");
  }
  container.remove();
  // These would keep parts of the list in memory, which isn't React's fault.
  root = container = setListValue = setInputText = null;
}

const UPDATES = 5;
// The clock moves by 50 ms for each, and React finishes an update without pausing after
// 5 seconds. So this can't be more than 100.
const INTERRUPTIONS = 10;
const REMOUNTS = 10;

export const list = {
  steps: [
    {name: 'mounted', run: mountList},
    {
      name: 'updated',
      times: UPDATES,
      run: updateList,
    },
    {name: 'paused at 9,000 rows', run: pauseUpdate},
    {name: 'paused, then something else updated', run: typeInInput},
    {
      // Each of these starts a newer update of the list before the last one was
      // done. The memory shouldn't grow with how many there were.
      name: `the same ${INTERRUPTIONS} times`,
      times: INTERRUPTIONS - 1,
      async run() {
        await pauseUpdate();
        typeInInput();
      },
    },
    {name: 'finished', run: finishUpdate},
    {name: 'unmounted', run: unmountList},
    {
      // What's left after the first time is mostly compiled code. If more is left
      // after more times, something leaks.
      name: `mounted and unmounted ${REMOUNTS} more times`,
      times: REMOUNTS,
      run() {
        mountList();
        updateList();
        unmountList();
      },
    },
  ],
};

import {memo, useLayoutEffect} from 'react';
import {flushSync} from 'react-dom';
import {hydrateRoot} from 'react-dom/client';

const ROW_COUNT = 10000;

let clickedRow = null;
let isHydrated = false;

const Row = memo(function Row({number}) {
  return (
    <li className="row">
      <span className="name">{'Row ' + number}</span>
      <b className="count">{number}</b>
      <button onClick={() => (clickedRow = number)}>Delete</button>
    </li>
  );
});

function List() {
  useLayoutEffect(() => {
    isHydrated = true;
  }, []);
  return (
    <ul>
      {Array.from({length: ROW_COUNT}, (_, i) => (
        <Row key={i} number={i} />
      ))}
    </ul>
  );
}

// The same that react-dom/server renders for the list. It's written by hand
// because the builds don't have to include react-dom/server.
const rowsHTML = Array.from(
  {length: ROW_COUNT},
  (_, i) =>
    `<li class="row"><span class="name">Row ${i}</span>` +
    `<b class="count">${i}</b><button>Delete</button></li>`
).join('');
const serverHTML = `<ul>${rowsHTML}</ul>`;

function runOne(includeOutput) {
  const container = document.createElement('div');
  // Layout and painting would be the same for each build, and laying out 10,000
  // visible rows on every run dominated the benchmark wall time (~130 ms vs ~12 ms hydration).
  container.style.display = 'none';
  container.innerHTML = serverHTML;
  document.body.append(container);
  const lastRow = container.querySelector('li:last-child');

  const errors = [];
  isHydrated = false;
  let root;
  const start = performance.now();
  flushSync(() => {
    root = hydrateRoot(container, <List />, {
      onRecoverableError: error => errors.push(error),
    });
  });
  const duration = performance.now() - start;

  if (!isHydrated) {
    throw new Error("The list wasn't hydrated yet.");
  }
  if (errors.length > 0) {
    throw errors[0];
  }
  // React would replace the elements if it couldn't hydrate them.
  if (container.querySelector('li:last-child') !== lastRow) {
    throw new Error('The rows were replaced.');
  }
  clickedRow = null;
  lastRow.querySelector('button').click();
  if (clickedRow !== ROW_COUNT - 1) {
    throw new Error("The last row doesn't respond to a click.");
  }
  const output = includeOutput
    ? window.hashString
      ? window.hashString(container.innerHTML)
      : container.innerHTML
    : null;

  // Otherwise the next run would have more in memory.
  flushSync(() => root.unmount());
  container.remove();
  return {duration, output};
}

// Returns how long it took to hydrate the list, in ms.
window.measureHydration = () => runOne(true);

// Runs a full round in one CDP call, yielding between runs for passive effects / GC
// and hashing output on first and last run.
window.measureHydrationRound = async runCount => {
  const durations = [];
  const outputs = [];
  for (let i = 0; i < runCount; i++) {
    const checkOutput = i === 0 || i === runCount - 1;
    const {duration, output} = runOne(checkOutput);
    durations.push(duration);
    if (checkOutput) outputs.push(output);
    if (window.nextMacrotask) {
      await window.nextMacrotask();
    }
  }
  return {durations, outputs};
};

import {startTransition, useLayoutEffect, useState} from 'react';
import {flushSync} from 'react-dom';
import {createRoot} from 'react-dom/client';
import {BEFORE_ROWS, ROW_KINDS, ValueContext} from './row-kinds';

const ROW_COUNT = 4000;
const WARM_UP_UPDATES = 30;

let container;
let setAppValue;
let value = 0;
let onCommit = () => {};

function RowsApp({kind}) {
  const [appValue, setValue] = useState(0);
  setAppValue = setValue;
  useLayoutEffect(() => onCommit());

  const Row = ROW_KINDS[kind];
  const rows = [];
  for (let i = 0; i < ROW_COUNT; i++) {
    rows.push(<Row key={i} value={appValue} />);
  }
  return (
    <ValueContext value={appValue}>
      <div>
        {BEFORE_ROWS[kind]}
        {rows}
      </div>
    </ValueContext>
  );
}

// Returns how long it took to render and commit, in ms.
async function updateEveryRow(kind) {
  const nextValue = ++value;
  const start = performance.now();
  if (kind.startsWith('transition:')) {
    await new Promise(resolve => {
      onCommit = resolve;
      startTransition(() => setAppValue(nextValue));
    });
  } else {
    flushSync(() => setAppValue(nextValue));
  }
  const duration = performance.now() - start;
  // Passive effects and the garbage collector run between updates.
  await new Promise(resolve => setTimeout(resolve));
  return duration;
}

window.kinds = Object.keys(ROW_KINDS);

window.mountRows = async kind => {
  container = document.createElement('div');
  // Layout and painting would be the same for each build.
  container.style.display = 'none';
  document.body.append(container);
  const root = createRoot(container);
  flushSync(() => root.render(<RowsApp kind={kind} />));
  for (let i = 0; i < WARM_UP_UPDATES; i++) {
    await updateEveryRow(kind);
  }
};

window.measureUpdates = async (kind, count) => {
  const durations = [];
  for (let i = 0; i < count; i++) {
    durations.push(await updateEveryRow(kind));
  }
  return durations;
};

window.getOutput = () => container.innerHTML;

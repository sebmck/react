// One element that changes, on its own. See small-updates.js.

import {startTransition, useLayoutEffect, useState} from 'react';
import {flushSync} from 'react-dom';
import {createRoot} from 'react-dom/client';

let setValue;
let onCommit = null;

function Title() {
  const [value, set] = useState(0);
  setValue = set;
  return <p title={value} />;
}

function TitleWithEffect() {
  const [value, set] = useState(0);
  setValue = set;
  useLayoutEffect(() => {
    onCommit?.();
  });
  return <p title={value} />;
}

let value = 0;
const whenCommitted = update =>
  new Promise(resolve => {
    onCommit = resolve;
    update();
  });

const KINDS = {
  flushSync: [Title, () => flushSync(() => setValue(++value))],
  setState: [TitleWithEffect, () => whenCommitted(() => setValue(++value))],
  startTransition: [
    TitleWithEffect,
    () => whenCommitted(() => startTransition(() => setValue(++value))),
  ],
};

let update;

window.mount = kind => {
  const container = document.createElement('div');
  document.body.append(container);
  const [Component, updateOnce] = KINDS[kind];
  update = updateOnce;
  const root = createRoot(container);
  flushSync(() =>
    root.render(
      <main>
        <div className="a">
          <Component />
        </div>
      </main>
    )
  );
};

// Returns the milliseconds for all of them.
window.updateTimes = async times => {
  const start = performance.now();
  for (let i = 0; i < times; i++) {
    await update();
  }
  return performance.now() - start;
};

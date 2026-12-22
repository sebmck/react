import {useState} from 'react';
import {flushSync} from 'react-dom';
import {createRoot} from 'react-dom/client';

// Rows where most of what's in them are plain elements.
const ROW_COUNT = 10000;

function Row({number, value, isOpen, onClick}) {
  return (
    <li className="row">
      <span className="name">{'Row ' + number}</span>
      <i>
        <u />
      </i>
      <b className="count">{value}</b>
      <button onClick={onClick}>Add</button>
      {isOpen ? <em>open</em> : null}
    </li>
  );
}

let setState;

function List() {
  const [{value, isOpen}, _setState] = useState({value: 0, isOpen: false});
  setState = _setState;
  return (
    <ul>
      {Array.from({length: ROW_COUNT}, (_, i) => (
        <Row
          key={i}
          number={i}
          value={value}
          isOpen={isOpen}
          onClick={() => setState({value: value + i, isOpen})}
        />
      ))}
    </ul>
  );
}

function measure(callback) {
  const start = performance.now();
  flushSync(callback);
  return performance.now() - start;
}

let container;
let root;

const update = (value, isOpen) => measure(() => setState({value, isOpen}));

// Each returns how long it took, in ms.
const steps = {
  mount() {
    container = document.createElement('div');
    // Layout and painting would be the same for each build.
    container.style.display = 'none';
    document.body.append(container);
    root = createRoot(container);
    return measure(() => root.render(<List />));
  },
  'update the text of each, first time': () => update(1, false),
  'update the text of each, second time': () => update(2, false),
  'only new handlers': () => update(2, false),
  'add an element to each, first time': () => update(2, true),
  'remove it': () => update(2, false),
  'update the text of each after that': () => update(3, false),
  unmount() {
    const button = container.querySelector('li:last-child button');
    button.click();
    flushSync(() => {});
    const count = container.querySelector('li:last-child .count').textContent;
    if (count !== String(3 + ROW_COUNT - 1)) {
      throw new Error(`The last row shows ${count} after a click.`);
    }
    const duration = measure(() => root.unmount());
    container.remove();
    return duration;
  },
};

window.stepNames = Object.keys(steps);
window.runStep = name => {
  const duration = steps[name]();
  const output = window.hashString
    ? window.hashString(container.innerHTML)
    : container.innerHTML;
  return {duration, output};
};

// Runs an entire round in one CDP call, yielding between runs for GC and hashing
// output on the first and last run (eliminates ~1.2 GB of innerHTML transfer).
window.runPlainRowsRound = async runCount => {
  const names = window.stepNames;
  const runs = [];
  const outputs = [];
  for (let i = 0; i < runCount; i++) {
    const checkOutput = i === 0 || i === runCount - 1;
    const durations = {};
    const stepHashes = [];
    for (const name of names) {
      durations[name] = steps[name]();
      if (checkOutput) {
        stepHashes.push(
          window.hashString
            ? window.hashString(container.innerHTML)
            : container.innerHTML
        );
      }
    }
    runs.push(durations);
    if (checkOutput) outputs.push(stepHashes.join(','));
    if (window.nextMacrotask) {
      await window.nextMacrotask();
    }
  }
  return {names, runs, outputs};
};

import {createContext, memo, useContext, useState} from 'react';
import {flushSync} from 'react-dom';
import {createRoot} from 'react-dom/client';

const ValueContext = createContext(0);

const setters = [];
const Counter = memo(function Counter({index}) {
  const [value, setValue] = useState(0);
  setters[index] = setValue;
  return <b title={value}>text</b>;
});

const Reader = memo(function Reader() {
  return <b title={useContext(ValueContext)}>text</b>;
});

function Row({index, value}) {
  return (
    <li>
      <span title={value}>{index}</span>
      <b>text</b>
    </li>
  );
}

function Nested({depth, value}) {
  return depth === 0 ? (
    <b title={value}>text</b>
  ) : (
    <Nested depth={depth - 1} value={value} />
  );
}

const range = (length, create) => Array.from({length}, (_, i) => create(i));

// What each case shows for a value. If `update` is there, that changes the value
// instead of a render from the top.
const CASES = {
  '10,000 components update their own state': {
    create: () => range(10000, i => <Counter key={i} index={i} />),
    update: value => setters.forEach(setValue => setValue(value)),
  },
  '10,000 components read a context': {
    create: value => (
      <ValueContext value={value}>
        <Readers />
      </ValueContext>
    ),
  },
  '300 components inside of each other': {
    create: value =>
      range(100, i => <Nested key={i} depth={300} value={value} />),
  },
  'mount 10,000 rows': {
    create: () => range(10000, i => <Row key={i} index={i} value={0} />),
    isMount: true,
  },
  'remove 10,000 rows': {
    create: () => range(10000, i => <Row key={i} index={i} value={0} />),
    isUnmount: true,
  },
};

const Readers = memo(function Readers() {
  return range(10000, i => <Reader key={i} />);
});

function measure(callback) {
  const start = performance.now();
  flushSync(callback);
  return performance.now() - start;
}

window.caseNames = Object.keys(CASES);

let container;
let root;
let step = 0;
let updateOnce;

window.mountCase = async (name, warmUp) => {
  const {create, update, isMount, isUnmount} = CASES[name];
  let setValue;
  function App() {
    const [value, setState] = useState(0);
    setValue = setState;
    return <div>{create(value)}</div>;
  }
  container = document.createElement('div');
  // Layout and painting would be the same for each build.
  container.style.display = 'none';
  document.body.append(container);
  root = createRoot(container);
  if (isMount || isUnmount) {
    updateOnce = () => {
      const mounting = measure(() => root.render(<App />));
      const unmounting = measure(() => root.render(null));
      return isMount ? mounting : unmounting;
    };
  } else {
    flushSync(() => root.render(<App />));
    updateOnce = () => {
      const value = ++step;
      const duration = measure(() =>
        update ? update(value) : setValue(value)
      );
      if (container.querySelector('b').title !== String(value)) {
        throw new Error(`${name} doesn't show ${value}.`);
      }
      return duration;
    };
  }
  await window.measureUpdates(warmUp);
};

window.measureUpdates = async count => {
  const durations = [];
  for (let i = 0; i < count; i++) {
    durations.push(updateOnce());
    // Passive effects and the garbage collector run between updates.
    await new Promise(resolve => setTimeout(resolve));
  }
  return durations;
};

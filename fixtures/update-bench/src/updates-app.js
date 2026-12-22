import {createContext, memo, useContext, useState} from 'react';
import {flushSync} from 'react-dom';
import {createRoot} from 'react-dom/client';

const range = (length, create) => Array.from({length}, (_, i) => create(i));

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

const Readers = memo(function Readers() {
  return range(10000, i => <Reader key={i} />);
});

function Row({index, value}) {
  return (
    <li>
      <span title={value}>{index}</span>
      <b>text</b>
    </li>
  );
}

function Wrapped({depth, children}) {
  return depth === 0 ? (
    children
  ) : (
    <div>
      <Wrapped depth={depth - 1}>{children}</Wrapped>
    </div>
  );
}

function Nested({depth, value}) {
  return depth === 0 ? (
    <b title={value}>text</b>
  ) : (
    <Nested depth={depth - 1} value={value} />
  );
}

function TextRow({value}) {
  return (
    <div>
      <b>x</b>
      <i>{value}</i>
    </div>
  );
}

const TextCounter = memo(function TextCounter({index}) {
  const [value, setValue] = useState(0);
  setters[index] = setValue;
  return <TextRow value={value} />;
});

function RowsWithLists({ids, itemCount}) {
  return (
    <ul>
      {ids.map(id => (
        <li key={id}>
          <ol>
            {range(itemCount, i => (
              <b key={i}>{i}</b>
            ))}
          </ol>
        </li>
      ))}
    </ul>
  );
}

// What each case shows for a value. Options:
//
// - update: changes the value, instead of a render from the top
// - before: runs before each update, and isn't measured
// - isShown: whether the page shows the value. Without this, it has to be the title
//   of the first <b>.
// - repeat: how often to update for one result, if it's too fast for the clock of
//   the browser. That has steps of 0.1 ms.
// - runs: how many results are enough, if one takes long
// - isVisible: lay out the page after `before`, like for someone who looks at it
const CASES = {
  '1 of 10,000 rows updates its own state': {
    create: () => range(10000, i => <TextCounter key={i} index={i} />),
    update: value => setters[5000](value),
    isShown: value =>
      container.querySelectorAll('i')[5000].textContent === String(value),
    repeat: 1000,
    runs: 5,
  },
  '10,000 rows get new props': {
    create: value => range(10000, i => <TextRow key={i} value={value} />),
    isShown: value =>
      container.querySelectorAll('i')[9999].textContent === String(value),
  },
  'reverse 10,000 rows with their own lists': {
    before: () =>
      show(<RowsWithLists ids={range(10000, i => i)} itemCount={2} />),
    // Each of them also gets one more item.
    create: () => (
      <RowsWithLists ids={range(10000, i => 9999 - i)} itemCount={3} />
    ),
    isShown: () => container.querySelectorAll('b').length === 30000,
    runs: 7,
    isVisible: true,
  },
  '10,000 components update their own state': {
    create: () => range(10000, i => <Counter key={i} index={i} />),
    update: value => setters.forEach(setValue => setValue(value)),
  },
  '100 of 4,000 components update their own state': {
    create: () => range(4000, i => <Counter key={i} index={i} />),
    update: value => {
      for (let i = 0; i < 4000; i += 40) {
        setters[i](value);
      }
    },
    repeat: 20,
  },
  'state in 100 places, 10 levels deep': {
    create: () =>
      range(100, i => (
        <section key={i}>
          <Wrapped depth={10}>
            <Counter index={i} />
          </Wrapped>
          {range(10, j => (
            <Row key={j} index={j} value={0} />
          ))}
        </section>
      )),
    update: value => {
      for (let i = 0; i < 100; i++) {
        setters[i](value);
      }
    },
    repeat: 20,
  },
  '1 of 2,000 rows reads a context': {
    create: value => (
      <ValueContext value={value}>
        <RowsWithReader />
      </ValueContext>
    ),
    repeat: 20,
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

const RowsWithReader = memo(function RowsWithReader() {
  return [
    <Reader key="reader" />,
    ...range(2000, i => <Row key={i} index={i} value={0} />),
  ];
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
let show;
let setValue;

// Returns how many results are enough for this case.
window.mountCase = async (name, warmUp) => {
  const {
    create,
    update = value => setValue(value),
    before,
    isShown = value => container.querySelector('b').title === String(value),
    isMount,
    isUnmount,
    isVisible,
    repeat = 1,
    runs = null,
  } = CASES[name];
  function App() {
    const [children, setChildren] = useState(() => create(0));
    show = element => flushSync(() => setChildren(element));
    setValue = value => setChildren(create(value));
    return <div>{children}</div>;
  }
  container = document.createElement('div');
  if (!isVisible) {
    // Layout and painting would be the same for each build.
    container.style.display = 'none';
  }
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
    updateOnce = async () => {
      if (before !== undefined) {
        await before();
        document.body.getBoundingClientRect();
        // Otherwise it could be collected during the update.
        window.gc();
      }
      const start = performance.now();
      for (let i = 0; i < repeat; i++) {
        const value = ++step;
        flushSync(() => update(value));
      }
      const duration = (performance.now() - start) / repeat;
      if (!isShown(step)) {
        throw new Error(`${name} doesn't show ${step}.`);
      }
      return duration;
    };
  }
  await window.measureUpdates(runs === null ? warmUp : 1);
  return runs;
};

window.measureUpdates = async count => {
  const durations = [];
  for (let i = 0; i < count; i++) {
    durations.push(await updateOnce());
    // Passive effects and the garbage collector run between updates.
    await new Promise(resolve => setTimeout(resolve));
  }
  return durations;
};

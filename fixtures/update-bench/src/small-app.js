import {
  Activity,
  createContext,
  memo,
  startTransition,
  Suspense,
  use,
  useLayoutEffect,
  useState,
} from 'react';
import {createPortal, flushSync} from 'react-dom';
import {createRoot} from 'react-dom/client';

const range = (length, create) => Array.from({length}, (_, i) => create(i));

const container = document.createElement('div');
const otherContainer = document.createElement('div');
// Layout and painting would be the same for each build.
container.style.display = otherContainer.style.display = 'none';
document.body.append(container, otherContainer);

const createAppRoot = () => createRoot(container);
let root = createAppRoot();
let setValue;
let onCommit = null;
let handledEvents = 0;

function useValue() {
  const [value, set] = useState(0);
  setValue = set;
  return value;
}

function Row({index, value}) {
  return (
    <li title={value}>
      <b>{index}</b>
      <i>text</i>
    </li>
  );
}

function OneElement() {
  return <p title={useValue()} />;
}

function OneElementWithEffect() {
  const value = useValue();
  useLayoutEffect(() => {
    onCommit?.();
  });
  return <p title={value} />;
}

function OneText() {
  return <p>{useValue()} times</p>;
}

function Title({value}) {
  return <p title={value} />;
}

function Nested({depth, value}) {
  return depth === 1 ? (
    <p title={value} />
  ) : (
    <Nested depth={depth - 1} value={value} />
  );
}

const RowWithComparison = memo(
  Title,
  (prevProps, nextProps) => prevProps.value === nextProps.value
);

const SomeContext = createContext(0);
const rowsWithoutContext = (
  <ul>
    {range(100, i => (
      <Row key={i} index={i} />
    ))}
  </ul>
);

function Data({promise}) {
  const value = use(promise);
  useLayoutEffect(() => {
    onCommit?.();
  }, [value]);
  return <p>{value}</p>;
}

// An app whose only state is a number. `create` returns what's on the page for it.
const forValue = create =>
  function App() {
    return create(useValue());
  };

const updateSync = value => flushSync(() => setValue(value));

const waitForCommit = update =>
  new Promise(resolve => {
    onCommit = resolve;
    update();
  });

const createSwap = count => {
  const ids = range(count, i => i);
  const orders = [ids, [count - 1, ...ids.slice(1, -1), 0]];
  return {
    App: forValue(value => (
      <ul>
        {orders[value % 2].map(id => (
          <li key={id}>{id}</li>
        ))}
      </ul>
    )),
  };
};

const createRowsWithComparison = getValue => ({
  App: forValue(value =>
    range(4000, i => <RowWithComparison key={i} value={getValue(value, i)} />)
  ),
});

// React waits 300 ms from one fallback to the next content. Only the clock that React reads
// goes ahead, so it doesn't wait.
let skippedTime = 0;
const getTime = performance.now.bind(performance);
function skipWaiting() {
  if (skippedTime === 0) {
    performance.now = () => getTime() + skippedTime;
  }
  skippedTime += 1000;
}

const Mouse = {bubbles: true, cancelable: true, composed: true};
// What a browser sends for each of these.
const EVENTS = {
  'mouse move': (from, to) => {
    const leave = {...Mouse, relatedTarget: to};
    const enter = {...Mouse, relatedTarget: from};
    from.dispatchEvent(new PointerEvent('pointerout', leave));
    from.dispatchEvent(new MouseEvent('mouseout', leave));
    to.dispatchEvent(new PointerEvent('pointerover', enter));
    to.dispatchEvent(new MouseEvent('mouseover', enter));
    to.dispatchEvent(new PointerEvent('pointermove', Mouse));
    to.dispatchEvent(new MouseEvent('mousemove', Mouse));
  },
  click: (_, to) => {
    to.dispatchEvent(new PointerEvent('pointerdown', Mouse));
    to.dispatchEvent(new MouseEvent('mousedown', Mouse));
    to.dispatchEvent(new PointerEvent('pointerup', Mouse));
    to.dispatchEvent(new MouseEvent('mouseup', Mouse));
    to.dispatchEvent(new MouseEvent('click', Mouse));
  },
  key: (_, to) => {
    for (const type of ['keydown', 'keypress', 'keyup']) {
      to.dispatchEvent(new KeyboardEvent(type, {...Mouse, key: 'a'}));
    }
  },
};
const handleEvent = () => {
  handledEvents++;
};

function createEventCase(name, count) {
  let leaves;
  let copiedLeaves;
  const dispatch = (elements, step) =>
    EVENTS[name](
      elements[(step * 7) % elements.length],
      elements[(step * 7 + 7) % elements.length]
    );
  return {
    App: () => (
      <ul
        onMouseEnter={handleEvent}
        onMouseMove={handleEvent}
        onClick={handleEvent}
        onKeyDown={handleEvent}>
        {range(count, i => (
          <Row key={i} index={i} value={0} />
        ))}
      </ul>
    ),
    prepare() {
      leaves = [...container.querySelectorAll('b, i')];
      // Without React's listeners, so this only takes what the browser needs.
      const copy = container.cloneNode(true);
      document.body.append(copy);
      copiedLeaves = [...copy.querySelectorAll('b, i')];
    },
    update: step => dispatch(leaves, step),
    empty: step => dispatch(copiedLeaves, step),
    warmUp: 5000,
  };
}

// Options:
//
// - App: what's on the page
// - update: does one step, for a number that's one more each time. If it's `isAsync`, it
//   returns a promise.
// - empty: what the browser and the benchmark do without React
// - warmUp: how many steps before the first one that counts
// - batch, batches: how many steps for one duration, and how many durations. The batch is
//   even, because every other step often does the opposite.
const CASES = {
  'one element, flushSync': {App: OneElement},
  'the text of one element, flushSync': {App: OneText},
  'one element in a parent that renders again, flushSync': {
    App: forValue(value => (
      <div>
        <Title value={value} />
      </div>
    )),
  },
  'one element, setState': {
    App: OneElementWithEffect,
    update: value => waitForCommit(() => setValue(value)),
    isAsync: true,
  },
  'one element, startTransition, the first 500 times': {
    App: OneElementWithEffect,
    update: value =>
      waitForCommit(() => startTransition(() => setValue(value))),
    isAsync: true,
    warmUp: 0,
    batch: 500,
    batches: 1,
  },
  'one element, startTransition, after 40,000 times': {
    App: OneElementWithEffect,
    update: value =>
      waitForCommit(() => startTransition(() => setValue(value))),
    isAsync: true,
    warmUp: 40000,
  },
  'show other elements': {
    App: forValue(value =>
      value % 2 === 0 ? (
        <section>
          <p>text</p>
        </section>
      ) : (
        <div>
          <b>text</b>
        </div>
      )
    ),
  },
  'swap two of 3 rows': createSwap(3),
  'swap two of 40 rows': createSwap(40),
  'hide and show a row with Activity': {
    App: forValue(value => (
      <Activity mode={value % 2 === 0 ? 'visible' : 'hidden'}>
        <Row index={0} value={0} />
      </Activity>
    )),
  },
  'Suspense shows its fallback, then new data': {
    App: function App() {
      const [promise, setPromise] = useState(() => Promise.resolve(0));
      setValue = setPromise;
      return (
        <Suspense fallback={<i>Loading</i>}>
          <Data promise={promise} />
        </Suspense>
      );
    },
    update: value =>
      waitForCommit(() => {
        let resolve;
        const promise = new Promise(callback => (resolve = callback));
        flushSync(() => setValue(promise));
        skipWaiting();
        resolve(value);
      }),
    isAsync: true,
    warmUp: 10000,
  },
  '10 components inside of each other': {
    App: forValue(value => <Nested depth={10} value={value} />),
  },
  '40 components inside of each other': {
    App: forValue(value => <Nested depth={40} value={value} />),
  },
  'a context changes that none of 100 rows read': {
    App: forValue(value => (
      <SomeContext value={value}>
        <p title={value} />
        {rowsWithoutContext}
      </SomeContext>
    )),
  },
  'a row in a portal': {
    App: forValue(value =>
      createPortal(<Row index={0} value={value} />, otherContainer)
    ),
  },
  'another option of a select': {
    App: forValue(value => (
      <select value={value % 10} onChange={handleEvent}>
        {range(10, i => (
          <option key={i} value={i}>
            {i}
          </option>
        ))}
      </select>
    )),
    // It isn't in the HTML.
    getState: () => container.firstChild.value,
  },
  'remove a root with Suspense and add it again': {
    App: () => null,
    update(value) {
      root.unmount();
      root = createAppRoot();
      flushSync(() =>
        root.render(
          <Suspense fallback={null}>
            <Row index={0} value={value} />
          </Suspense>
        )
      );
    },
    warmUp: 10000,
  },
  '4,000 rows with their own comparison, all change': {
    ...createRowsWithComparison(value => value),
    warmUp: 200,
    batch: 10,
  },
  '4,000 rows with their own comparison, 1 changes': {
    ...createRowsWithComparison((value, i) => (i === 0 ? value : 0)),
    warmUp: 1000,
    batch: 50,
  },
  'open and close a dialog over 1,000 rows': {
    App: forValue(value => (
      <main>
        <ul>
          {range(1000, i => (
            <Row key={i} index={i} value={0} />
          ))}
        </ul>
        {value % 2 === 1
          ? createPortal(<div role="dialog">text</div>, otherContainer)
          : null}
      </main>
    )),
    warmUp: 2000,
    batch: 50,
  },
};
for (const count of [20, 200]) {
  for (const name of Object.keys(EVENTS)) {
    CASES[`${name} in a page with ${count} rows`] = createEventCase(
      name,
      count
    );
  }
}

window.caseNames = Object.keys(CASES);

function getPage({getState}) {
  return JSON.stringify([
    container.innerHTML,
    otherContainer.innerHTML,
    handledEvents,
    getState?.(),
  ]);
}

async function repeat(callback, isAsync, from, times) {
  const start = getTime();
  if (isAsync) {
    for (let i = 0; i < times; i++) {
      await callback(from + i);
    }
  } else {
    for (let i = 0; i < times; i++) {
      callback(from + i);
    }
  }
  return (getTime() - start) / times;
}

// Returns the durations of a step, and of the same without React, in ms. Also the page, to
// compare it with other builds.
window.measureCase = async name => {
  const options = CASES[name];
  const {
    App,
    prepare,
    update = updateSync,
    isAsync = false,
    empty = isAsync ? async () => {} : () => {},
    warmUp = 20000,
    // The clock of a browser has steps of 0.1 ms, and some of these take 2 microseconds.
    batch = 2000,
    batches = 10,
  } = options;
  flushSync(() => root.render(<App />));
  if (isAsync) {
    // The first data of Suspense.
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  prepare?.();
  let step = 1;
  const measure = async (callback, times) => {
    const duration = await repeat(callback, isAsync, step, times);
    step += times;
    // The garbage collector and the compiler can run between them.
    await new Promise(resolve => setTimeout(resolve));
    return duration;
  };
  for (let i = 0; i < warmUp; i += batch) {
    await measure(update, batch);
  }
  const durations = [];
  for (let i = 0; i < batches; i++) {
    durations.push(await measure(update, batch));
  }
  const before = getPage(options);
  await repeat(update, isAsync, step++, 1);
  const page = getPage(options);
  if (page === before) {
    throw new Error(`${name} doesn't change anything.`);
  }
  const emptyDurations = [];
  for (let i = 0; i < 10; i++) {
    emptyDurations.push(await measure(empty, 2000));
  }
  return {durations, emptyDurations, page};
};

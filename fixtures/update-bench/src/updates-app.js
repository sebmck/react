import {
  Activity,
  createContext,
  memo,
  startTransition,
  Suspense,
  use,
  useContext,
  useEffect,
  useLayoutEffect,
  useState,
  useSyncExternalStore,
} from 'react';
import {createPortal, flushSync} from 'react-dom';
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

function Levels({depth, children}) {
  return depth === 0 ? children : <Levels depth={depth - 1}>{children}</Levels>;
}

function createUpdatesBelow(depth, count, repeat) {
  return {
    create: () => (
      <Levels depth={depth}>
        {range(count, i => (
          <Counter key={i} index={i} />
        ))}
      </Levels>
    ),
    update: value => {
      for (let i = 0; i < count; i++) {
        setters[i](value);
      }
    },
    repeat,
  };
}

// Siblings share the path to their host parent and the insertion point
// just before the item outside the list.
function toggleList(depth) {
  let setVisible;
  const items = range(1000, i => <b key={i}>{i}</b>);
  function Items() {
    const [visible, set] = useState(false);
    setVisible = set;
    return visible ? items : null;
  }
  return {
    create: () => (
      <section>
        <Levels depth={depth}>
          <Items />
        </Levels>
        <i>last</i>
      </section>
    ),
    update: value => setVisible(value % 2 === 1),
    isShown(value) {
      const parent = container.querySelector('section');
      const count = value % 2 === 1 ? items.length : 0;
      return (
        parent.childNodes.length === count + 1 &&
        parent.lastChild.textContent === 'last' &&
        Array.from(parent.querySelectorAll('b')).every(
          (node, i) => node.textContent === String(i)
        )
      );
    },
    repeat: 3,
    runs: 12,
  };
}

function createChains(depth) {
  return {
    create: value =>
      range(30000 / depth, i => <Nested key={i} depth={depth} value={value} />),
  };
}

function NestedNextToText({depth, value}) {
  return depth === 0 ? (
    <b title={value}>text</b>
  ) : (
    <div>
      <NestedNextToText depth={depth - 1} value={value} />
      <Row index={depth} value={value} />
    </div>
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

const store = {
  value: 0,
  listeners: new Set(),
  subscribe(listener) {
    store.listeners.add(listener);
    return () => store.listeners.delete(listener);
  },
  getSnapshot: () => store.value,
  set(value) {
    store.value = value;
    store.listeners.forEach(listener => listener());
  },
};

const StoreReader = memo(function StoreReader() {
  const value = useSyncExternalStore(store.subscribe, store.getSnapshot);
  return <b title={value}>text</b>;
});

function RowWithEffects({value}) {
  useLayoutEffect(() => () => {}, [value]);
  useEffect(() => () => {}, [value]);
  return <b title={value}>text</b>;
}

const HiddenRows = memo(function HiddenRows({hasEffects}) {
  return (
    <ul>
      {range(1000, i =>
        hasEffects ? (
          <RowWithEffects key={i} value={0} />
        ) : (
          <Row key={i} index={i} value={0} />
        )
      )}
    </ul>
  );
});

// An inactive tab comes back with an update to just one of its counters.
// The list stays the same between visits, but a different counter changes.
const Counters = memo(function Counters({count}) {
  return (
    <section>
      {range(count, i => (
        <Counter key={i} index={i} />
      ))}
    </section>
  );
});

function activityWithOneUpdate(count, repeat) {
  const index = value => ((value / 2) * 137) % count;
  return {
    create: value => (
      <Activity mode={value % 2 === 1 ? 'hidden' : 'visible'}>
        <Counters count={count} />
      </Activity>
    ),
    update(value) {
      setValue(value);
      if (value % 2 === 0) {
        setters[index(value)](value);
      }
    },
    isShown(value) {
      const list = container.querySelector('section');
      return value % 2 === 1
        ? list.style.display === 'none'
        : list.style.display !== 'none' &&
            list.children[index(value)].title === String(value);
    },
    // Odd so the check above sees both hidden and visible results.
    repeat,
  };
}

const Field = memo(function Field() {
  const [text, setText] = useState('');
  return <input value={text} onChange={event => setText(event.target.value)} />;
});

function FormWithOneState() {
  const [text, setText] = useState('');
  return range(1000, i => (
    <input
      key={i}
      value={text}
      onChange={event => setText(event.target.value)}
    />
  ));
}

const setInputValue = Object.getOwnPropertyDescriptor(
  HTMLInputElement.prototype,
  'value'
).set;

// What a browser does if someone types.
function typeInto(input, text) {
  setInputValue.call(input, text);
  input.dispatchEvent(new Event('input', {bubbles: true}));
}

function Data({promise}) {
  return <b>{use(promise)}</b>;
}

function BoundariesWithData({promise}) {
  return range(1000, i => (
    <Suspense key={i} fallback={<i>Loading</i>}>
      <Data promise={promise} />
    </Suspense>
  ));
}

// The readers finish before their sibling suspends. When the next update
// can show them, the cost should grow with the number of components, not
// with the distance from every reader back to its provider.
function revealReaders(depth) {
  const items = (
    <ValueContext value={42}>
      <Levels depth={depth}>
        {range(1000, i => (
          <Reader key={i} />
        ))}
      </Levels>
    </ValueContext>
  );
  const page = sibling => (
    <Suspense fallback="Loading">
      {items}
      {sibling}
    </Suspense>
  );
  return {
    before() {
      show(null);
      show(page(<Data promise={new Promise(() => {})} />));
      if (container.textContent !== 'Loading') {
        throw new Error('The fallback was not shown.');
      }
    },
    create: value => (value === 0 ? null : page(<i>{value}</i>)),
    isShown(value) {
      const rows = container.querySelectorAll('b');
      return (
        rows.length === 1000 &&
        Array.from(rows).every(row => row.title === '42') &&
        container.querySelector('i').textContent === String(value)
      );
    },
  };
}

const nestedContexts = range(200, () => createContext(0));
const readers = <Readers />;

// The list stays visible while its items are hidden. Each item is a separate
// host node under the same providers, with no wrapping element in between.
const MenuItems = memo(function MenuItems() {
  return nestedContexts.slice(0, 20).reduceRight(
    (items, Context, i) => <Context value={i}>{items}</Context>,
    range(1000, i => <li key={i}>{i}</li>)
  );
});

let lastClick;
function ClickTarget({depth}) {
  const onClick = event => (lastClick = event.detail);
  return depth === 0 ? (
    <button />
  ) : (
    <div onClick={onClick} onClickCapture={onClick}>
      <ClickTarget depth={depth - 1} />
    </div>
  );
}

function Cell({value}) {
  return <b title={value}>text</b>;
}

const CellWithComparison = memo(
  Cell,
  (prevProps, nextProps) => prevProps.value === nextProps.value
);

function LargePage({value}) {
  return (
    <main>
      {range(4000, i => (
        <Cell key={i} value={value} />
      ))}
    </main>
  );
}

const dialogContainer = document.createElement('div');

function DialogInPortal() {
  return createPortal(<p>text</p>, dialogContainer);
}

function DialogWithSuspense() {
  return (
    <Suspense fallback={null}>
      <p>text</p>
    </Suspense>
  );
}

// The dialog is there every other time. Something that needs a fiber to be added is what's
// special here: comparing all of the page before that's found out would be for nothing.
function createPageWithDialog(Dialog) {
  return {
    create: value => (
      <>
        <LargePage value={value} />
        {value % 2 === 1 ? <Dialog /> : null}
      </>
    ),
  };
}

let roots = [];
let resolveData;
const neverResolves = new Promise(() => {});

function createRoots() {
  roots.forEach(({element}) => element.remove());
  roots = range(500, () => {
    const element = document.createElement('div');
    container.append(element);
    const newRoot = createRoot(element);
    flushSync(() => newRoot.render(<Row index={0} value={0} />));
    return {element, root: newRoot};
  });
}

// What each case shows for a value. Options:
//
// - update: changes the value, instead of a render from the top
// - before: runs before each update, and isn't measured
// - isShown: whether the page shows the value. Without this, it has to be the title
//   of the first <b>.
// - isAsync: the update isn't done when it returns, so wait until it's shown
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
  // Each update marks its parents, and most of those are the same.
  '1,000 components below 5 levels update': createUpdatesBelow(5, 1000),
  '1,000 components below 80 levels update': createUpdatesBelow(80, 1000),
  '1,000 components below 300 levels update': createUpdatesBelow(300, 1000),
  '3 components below 80 levels update': createUpdatesBelow(80, 3, 100),
  '1 component below 5 levels updates': createUpdatesBelow(5, 1, 100),
  '1 component below 80 levels updates': createUpdatesBelow(80, 1, 100),
  'add and remove 1,000 items under 50 components': toggleList(50),
  'add and remove 1,000 items under 800 components': toggleList(800),
  '1 of 2,000 rows reads a context': {
    create: value => (
      <ValueContext value={value}>
        <RowsWithReader />
      </ValueContext>
    ),
    repeat: 20,
  },
  '1 of 2,000 rows reads a context, inside of another component': {
    create: value => (
      <ValueContext value={value}>
        <AroundRowsWithReader />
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
  // All of these update 30,000 components. Comparing is recursive, but the stack isn't
  // deep enough for all of them, so this shows whether that costs something.
  '5 components inside of each other': createChains(5),
  '50 components inside of each other': createChains(50),
  '150 components inside of each other': createChains(150),
  '300 components inside of each other': createChains(300),
  '600 components inside of each other': createChains(600),
  '2,000 components inside of each other': createChains(2000),
  '300 components inside of elements with siblings': {
    create: value =>
      range(50, i => <NestedNextToText key={i} depth={300} value={value} />),
  },
  // Only every other update removes something. That one was slow while the other wasn't.
  'add to and remove from 45 elements around 8,000 rows': {
    create: value => {
      let children = range(8000, i => <li key={i}>{value}</li>);
      for (let i = 0; i < 45; i++) {
        children = (
          <div>
            {value % 2 === 0 ? <i /> : null}
            <p>{children}</p>
          </div>
        );
      }
      return children;
    },
    isShown: value =>
      container.querySelector('li').textContent === String(value) &&
      container.querySelectorAll('i').length === (value % 2 === 0 ? 45 : 0),
  },
  '200 nested providers with 10,000 readers of one': {
    create: value =>
      nestedContexts.reduceRight(
        (children, Context) => <Context value={value}>{children}</Context>,
        <ValueContext value={value}>{readers}</ValueContext>
      ),
  },
  '4,000 rows with their own comparison get new props': {
    create: value =>
      range(4000, i => <CellWithComparison key={i} value={value} />),
  },
  '1 of 4,000 rows with their own comparison gets new props': {
    create: value =>
      range(4000, i => (
        <CellWithComparison key={i} value={i === 0 ? value : 0} />
      )),
    repeat: 20,
  },
  'open and close a dialog in a portal after 4,000 components':
    createPageWithDialog(DialogInPortal),
  'open and close a dialog with Suspense after 4,000 components':
    createPageWithDialog(DialogWithSuspense),
  '10,000 components read a store': {
    create: () => range(10000, i => <StoreReader key={i} />),
    update: value => store.set(value),
  },
  'a store changes during a transition': {
    create: value => (
      <ul title={value}>
        {range(2000, i => (
          <li key={i} title={value}>
            <StoreReader />
          </li>
        ))}
      </ul>
    ),
    update: value => {
      startTransition(() => setValue(value));
      store.set(value);
    },
    isShown: value => container.querySelector('ul').title === String(value),
    isAsync: true,
  },
  '4,000 components run their effects again': {
    create: value => range(4000, i => <RowWithEffects key={i} value={value} />),
  },
  'type into 1 of 1,000 inputs': {
    create: () => range(1000, i => <Field key={i} />),
    update: value => typeInto(container.querySelectorAll('input')[500], value),
    isShown: value =>
      container.querySelectorAll('input')[500].value === String(value),
    repeat: 100,
  },
  'type into 1,000 inputs with the same state': {
    create: () => <FormWithOneState />,
    update: value => typeInto(container.querySelector('input'), value),
    isShown: value =>
      container.querySelectorAll('input')[999].value === String(value),
  },
  'click inside of 30 elements with listeners': {
    create: () => <ClickTarget depth={30} />,
    update: value =>
      container
        .querySelector('button')
        .dispatchEvent(new MouseEvent('click', {bubbles: true, detail: value})),
    isShown: value => lastClick === value,
    repeat: 100,
  },
  'hide and show 1,000 rows with Activity': {
    create: value => (
      <Activity mode={value % 2 === 1 ? 'hidden' : 'visible'}>
        <HiddenRows hasEffects={false} />
      </Activity>
    ),
    isShown: isActivityToggled,
    repeat: 100,
  },
  'hide and show 1,000 list items under 20 providers with Activity': {
    create: value => (
      <ul>
        <Activity mode={value % 2 === 1 ? 'hidden' : 'visible'}>
          <MenuItems />
        </Activity>
      </ul>
    ),
    isShown(value) {
      const items = container.querySelectorAll('li');
      const display = value % 2 === 1 ? 'none' : '';
      return (
        items.length === 1000 &&
        Array.from(items).every(item => item.style.display === display)
      );
    },
    repeat: 11,
  },
  'hide and show 1,000 counters, changing one on reveal': activityWithOneUpdate(
    1000,
    101
  ),
  'hide and show 10,000 counters, changing one on reveal':
    activityWithOneUpdate(10000, 25),
  'hide and show 1,000 effects with Activity': {
    create: value => (
      <Activity mode={value % 2 === 1 ? 'hidden' : 'visible'}>
        <HiddenRows hasEffects={true} />
      </Activity>
    ),
    isShown: isActivityToggled,
    repeat: 100,
  },
  'reveal 1,000 context readers under 50 components with Suspense':
    revealReaders(50),
  'reveal 1,000 context readers under 200 components with Suspense':
    revealReaders(200),
  'reveal 1,000 context readers under 800 components with Suspense':
    revealReaders(800),
  'show the data of 1,000 Suspense boundaries': {
    before: async () => {
      show(null);
      const promise = new Promise(resolve => (resolveData = resolve));
      show(<BoundariesWithData promise={promise} />);
      // React shows new content at most every 300 ms.
      await new Promise(resolve => setTimeout(resolve, 350));
    },
    create: () => null,
    update: () => resolveData('data'),
    isShown: () => container.querySelectorAll('b').length === 1000,
    isAsync: true,
    runs: 7,
  },
  'update 500 roots': {
    before: () => {
      if (roots.length === 0) {
        createRoots();
      }
    },
    create: () => null,
    update: value =>
      roots.forEach(({root: other}) =>
        other.render(<Row index={0} value={value} />)
      ),
    isShown: value =>
      roots[499].element.querySelector('span').title === String(value),
  },
  'unmount 500 roots': {
    before: createRoots,
    create: () => null,
    update: () => roots.forEach(({root: other}) => other.unmount()),
    isShown: () => roots[499].element.firstChild === null,
  },
  'mount 2,000 boundaries that suspend': {
    create: () =>
      range(2000, i => (
        <Suspense key={i} fallback={<i>Loading</i>}>
          <Data promise={neverResolves} />
        </Suspense>
      )),
    isMount: true,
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

const AroundRowsWithReader = memo(function AroundRowsWithReader() {
  return (
    <div>
      <RowsWithReader />
    </div>
  );
});

function isActivityToggled(value) {
  const isHidden = value % 2 === 1;
  return (container.querySelector('ul').style.display === 'none') === isHidden;
}

function measure(callback) {
  const start = performance.now();
  flushSync(callback);
  return performance.now() - start;
}

// Checks between all tasks of the browser, so also between those of React.
async function waitUntil(condition) {
  const {port1, port2} = new MessageChannel();
  while (!condition()) {
    await new Promise(resolve => {
      port1.onmessage = resolve;
      port2.postMessage(null);
    });
  }
  port1.close();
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
    isAsync,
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
        window.collectRecentGarbage();
      }
      const start = performance.now();
      for (let i = 0; i < repeat; i++) {
        const value = ++step;
        flushSync(() => update(value));
        if (isAsync) {
          await waitUntil(() => isShown(value));
        }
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

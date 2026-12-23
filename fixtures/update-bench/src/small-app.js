import * as React from 'react';
import {
  Activity,
  Component,
  createContext,
  memo,
  startTransition,
  Suspense,
  use,
  useActionState,
  useContext,
  useDeferredValue,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useTransition,
} from 'react';
import {createPortal, flushSync, useFormStatus} from 'react-dom';
import {createRoot} from 'react-dom/client';

const range = (length, create) => Array.from({length}, (_, i) => create(i));

const container = document.createElement('div');
const otherContainer = document.createElement('div');
// Layout and painting would be the same for each build.
container.style.display = otherContainer.style.display = 'none';
document.body.append(container, otherContainer);

// Without this, it logs each error.
const createAppRoot = () => createRoot(container, {onCaughtError() {}});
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

const PageContext = createContext('page');

function PageItem({index}) {
  const [title] = useState(index);
  const ref = useRef(null);
  const page = useContext(PageContext);
  useLayoutEffect(() => {
    handledEvents++;
    return () => handledEvents--;
  }, []);
  useEffect(() => {
    handledEvents++;
    return () => handledEvents--;
  }, []);
  return (
    <li ref={ref} title={title}>
      <b>{index}</b>
      <span>
        <i>{page}</i>
        <u>text</u>
      </span>
      <p>
        <em>more</em>
        <s>text</s>
        <a href="/">link</a>
        <q>end</q>
      </p>
    </li>
  );
}

function Page() {
  return (
    <ul>
      {range(30, i => (
        <PageItem key={i} index={i} />
      ))}
    </ul>
  );
}

const taskChannel = new MessageChannel();
let onTask;
taskChannel.port1.onmessage = () => onTask();
// Comes after the task that React scheduled before.
const nextTask = () =>
  new Promise(resolve => {
    onTask = resolve;
    taskChannel.port2.postMessage(null);
  });

function createPageCase(isSameElement) {
  const page = <Page />;
  return {
    App: forValue(value => (
      <Activity mode={value % 2 === 0 ? 'visible' : 'hidden'}>
        {isSameElement ? page : <Page />}
      </Activity>
    )),
    async update(value) {
      flushSync(() => setValue(value));
      // React renders what's hidden, and runs effects.
      await nextTask();
      await nextTask();
    },
    isAsync: true,
    warmUp: 500,
    batch: 100,
  };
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

// Like a component that copies a prop into its state, or that measures or loads something.
function EffectThatSetsState({value}) {
  const [copy, setCopy] = useState(0);
  useEffect(() => {
    setCopy(value);
  }, [value]);
  useLayoutEffect(() => {
    if (copy === value) {
      onCommit?.();
    }
  }, [copy, value]);
  return <p title={value}>{copy}</p>;
}

const updateUntilEffectSetState = {
  update: value => waitForCommit(() => flushSync(() => setValue(value))),
  isAsync: true,
};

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

// Libraries that are compiled for older versions of React use this instead of JSX.
function NestedWithCreateElement({depth, value}) {
  return depth === 1
    ? React.createElement('p', {title: value})
    : React.createElement(NestedWithCreateElement, {depth: depth - 1, value});
}

function ListPage() {
  return (
    <main>
      <h1>List</h1>
      <ul>
        {range(20, i => (
          <Row key={i} index={i} value={0} />
        ))}
      </ul>
    </main>
  );
}

function TextPage() {
  return (
    <article>
      <h1>Text</h1>
      {range(20, i => (
        <p key={i}>text</p>
      ))}
    </article>
  );
}

let onRender;
function RowThatTells({value}) {
  onRender?.();
  return <Row index={0} value={value} />;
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

// One for each boundary, because in an app they wait for different data too.
const neverResolves = [new Promise(() => {}), new Promise(() => {})];

function RowThatWaits() {
  return use(neverResolves[1]);
}

// Shows the fallback of the outer boundary all the time. React still renders what's in it with
// each value, to request its data. `content` waits too, and doesn't change.
const createWaitingCase = content => ({
  App: forValue(value => (
    <div>
      <p title={value} />
      <Suspense fallback={<i>Loading</i>}>
        <Data promise={neverResolves[0]} />
        {content}
        <RowThatTells value={value} />
      </Suspense>
    </div>
  )),
  // It only gets to that row after it showed the fallback again.
  async update(value) {
    const isRendered = new Promise(resolve => (onRender = resolve));
    flushSync(() => setValue(value));
    await isRendered;
  },
  isAsync: true,
  warmUp: 10000,
});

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

// React works in messages too, so after a few of them it has nothing left to do.
const waitUntilIdle = () =>
  new Promise(resolve => {
    const {port1, port2} = new MessageChannel();
    let count = 0;
    port1.onmessage = () => {
      count++;
      if (count === 4) {
        port1.close();
        resolve();
      } else {
        port2.postMessage(null);
      }
    };
    port2.postMessage(null);
  });

// Data that takes a while, like all that comes from a server. React shows the fallback, and
// may render more behind it, before the data is there.
const createLateData = (getContent, warmUp) => ({
  App: function App() {
    const [state, setState] = useState(() => ({
      value: 0,
      promise: Promise.resolve(0),
    }));
    setValue = setState;
    return <Suspense fallback={<i>Loading</i>}>{getContent(state)}</Suspense>;
  },
  async update(value) {
    let resolve;
    const promise = new Promise(callback => (resolve = callback));
    flushSync(() => setValue({value, promise}));
    skipWaiting();
    await waitUntilIdle();
    await waitForCommit(() => resolve(value));
  },
  empty: waitUntilIdle,
  isAsync: true,
  warmUp,
  batch: 500,
});

const createLateContent = (count, warmUp) =>
  createLateData(
    ({value, promise}) => (
      <main key={value}>
        <Nested depth={count} value={value} />
        <Data promise={promise} />
      </main>
    ),
    warmUp
  );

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

// Rows that rotate, so each step moves the last one to the start.
const MemoRow = memo(Title);
const rotatedIds = [
  [0, 1, 2],
  [2, 0, 1],
  [1, 2, 0],
];

let items = range(10, i => i);
function ItemList() {
  const [ids, setIds] = useState(items);
  setValue = setIds;
  return (
    <ul>
      {ids.map(id => (
        <li key={id}>{id}</li>
      ))}
    </ul>
  );
}

function PendingCounter() {
  const [value, set] = useState(0);
  const [isPending, start] = useTransition();
  setValue = next => start(() => set(next));
  useLayoutEffect(() => {
    onCommit?.();
  }, [value]);
  return <p title={isPending ? 'pending' : 'done'}>{value}</p>;
}

const DeferredText = memo(function DeferredText({value}) {
  useLayoutEffect(() => {
    onCommit?.();
  }, [value]);
  return <p>{value}</p>;
});

function DeferredValue() {
  const [value, set] = useState(0);
  setValue = set;
  return (
    <div>
      <p title={value} />
      <DeferredText value={useDeferredValue(value)} />
    </div>
  );
}

function SendButton() {
  return <button disabled={useFormStatus().pending}>Send</button>;
}

function Form() {
  const [sent, send] = useActionState(async previous => previous + 1, 0);
  useLayoutEffect(() => {
    onCommit?.();
  }, [sent]);
  return (
    <form action={send}>
      <input name="text" defaultValue="text" />
      <SendButton />
      {sent}
    </form>
  );
}

let setUrgentValue;
let isInterrupting = false;
let interruptions = 0;
let shownValue = 0;

function UrgentValue() {
  const [value, set] = useState(0);
  setUrgentValue = set;
  return <p title={value} />;
}

// Makes React pause its render right after this, because it seems to take a second. The
// urgent update is next then, before the render continues.
function Interrupted({value}) {
  if (isInterrupting) {
    isInterrupting = false;
    skipWaiting();
    queueMicrotask(() => {
      if (shownValue !== value) {
        interruptions++;
      }
      flushSync(() => setUrgentValue(value));
    });
  }
  return <p title={value} />;
}

function Thrower({value}) {
  if (value % 2 === 1) {
    throw new Error('expected');
  }
  return <b>{value}</b>;
}

class ErrorBoundary extends Component {
  state = {hasError: false};
  componentDidCatch() {
    this.setState({hasError: true});
  }
  componentDidUpdate(prevProps, prevState) {
    shownValue = this.props.value;
    if (prevProps.value !== this.props.value && this.state.hasError) {
      this.setState({hasError: false});
    }
    if (prevState.hasError !== this.state.hasError) {
      onCommit?.();
    }
  }
  render() {
    return this.state.hasError ? <i>error</i> : this.props.children;
  }
}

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

function createEventCase(name, count, isSamePlace = false) {
  let leaves;
  let copiedLeaves;
  const dispatch = (elements, step) =>
    isSamePlace
      ? EVENTS[name](elements[7], elements[7])
      : EVENTS[name](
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

function createFormCase() {
  let form;
  let copy;
  const submit = target =>
    target.dispatchEvent(
      new SubmitEvent('submit', {bubbles: true, cancelable: true})
    );
  return {
    App: Form,
    prepare() {
      form = container.firstChild;
      copy = container.cloneNode(true);
      document.body.append(copy);
      copy = copy.firstChild;
    },
    update: () => waitForCommit(() => submit(form)),
    empty: async () => {
      submit(copy);
    },
    isAsync: true,
    warmUp: 6000,
    batch: 1000,
  };
}

// For events that people cause all the time, but that few apps listen to.
function createUnusedEventCase(getTarget, name) {
  let target;
  let copy;
  return {
    App: () => (
      <ul>
        {range(100, i => (
          <Row key={i} index={i} value={0} />
        ))}
      </ul>
    ),
    prepare() {
      [target, copy] = getTarget();
    },
    update: () => target.dispatchEvent(new Event(name)),
    empty: () => copy.dispatchEvent(new Event(name)),
    isUnused: true,
    warmUp: 5000,
  };
}

// V8 still compiles some of this again after 20,000 steps, and in some versions later than in
// others.
const WARM_UP = 40000;

// V8 has compiled little of React by then. People see these more often than the later ones.
const createFirstTimes = options => ({
  ...options,
  warmUp: 0,
  batch: 500,
  batches: 1,
});

// Options:
//
// - App: what's on the page
// - update: does one step, for a number that's one more each time. If it's `isAsync`, it
//   returns a promise.
// - createRoot: if it isn't in an element of its own
// - empty: what the browser and the benchmark do without React
// - warmUp: how many steps before the first one that counts
// - batch, batches: how many steps for one duration, and how many durations. The batch is
//   even, because every other step often does the opposite.
// - isUnused: React doesn't change anything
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
  'one element, startTransition': {
    App: OneElementWithEffect,
    update: value =>
      waitForCommit(() => startTransition(() => setValue(value))),
    isAsync: true,
  },
  'an effect sets state': {
    App: () => EffectThatSetsState({value: useValue()}),
    ...updateUntilEffectSetState,
  },
  'an effect of a child sets state': {
    App: forValue(value => (
      <div title={value}>
        <EffectThatSetsState value={value} />
      </div>
    )),
    ...updateUntilEffectSetState,
  },
  'one element in an app that renders the whole document, flushSync': {
    App: () => (
      <html>
        <head>
          <title>App</title>
        </head>
        <body style={{display: 'none'}}>
          <main>
            <OneElement />
          </main>
        </body>
      </html>
    ),
    createRoot: () => createRoot(document),
    getState: () => document.body.innerHTML,
  },
  // Nothing is around the page, like in an app that only has a router at the top.
  'the app shows another page': {
    App: forValue(value => (value % 2 === 0 ? <ListPage /> : <TextPage />)),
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
  'move the last of 3 memo rows': {
    App: forValue(value =>
      rotatedIds[value % 3].map(id => <MemoRow key={id} value={id} />)
    ),
  },
  'add or remove a row': {
    App: ItemList,
    update() {
      items =
        items.length === 10
          ? [...items.slice(0, 5), Math.max(...items) + 1, ...items.slice(5)]
          : items.slice(0, -1);
      flushSync(() => setValue(items));
    },
  },
  'hide and show a row with Activity': {
    App: forValue(value => (
      <Activity mode={value % 2 === 0 ? 'visible' : 'hidden'}>
        <Row index={0} value={0} />
      </Activity>
    )),
  },
  // What an app does: React renders what's hidden once it has nothing else to do. In the case
  // above, the next step always comes before that.
  'hide and show a row with Activity, and React renders what is hidden': {
    App: forValue(value => (
      <Activity mode={value % 2 === 0 ? 'visible' : 'hidden'}>
        <RowThatTells value={value} />
      </Activity>
    )),
    async update(value) {
      const isRendered = new Promise(resolve => (onRender = resolve));
      flushSync(() => setValue(value));
      await isRendered;
    },
    isAsync: true,
  },
  // Tabs, or a router that keeps its pages: 30 items with 300 elements, state, a context, a ref
  // and effects. Most apps create a new element for the page each time.
  'hide and show a page with 300 elements with Activity': createPageCase(false),
  'hide and show the same page with 300 elements with Activity':
    createPageCase(true),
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
  'a row updates next to a boundary that waits, in one that waits too':
    createWaitingCase(
      <Suspense fallback={<i>Loading</i>}>
        <RowThatWaits />
        <Row index={1} value={0} />
      </Suspense>
    ),
  'Suspense, new data arrives later': createLateData(
    ({promise}) => <Data promise={promise} />,
    10000
  ),
  'Suspense, 5 new components and their data arrives later': createLateContent(
    5,
    10000
  ),
  'Suspense, 40 new components and their data arrives later': createLateContent(
    40,
    5000
  ),
  '10 components inside of each other': {
    App: forValue(value => <Nested depth={10} value={value} />),
  },
  '40 components inside of each other': {
    App: forValue(value => <Nested depth={40} value={value} />),
  },
  '40 components inside of each other, with createElement': {
    App: forValue(value => (
      <NestedWithCreateElement depth={40} value={value} />
    )),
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
  // Like a letter in a search field. The rest of the update never gets its turn here.
  'one element next to a deferred value, flushSync': {
    App: DeferredValue,
    getState: () => container.querySelector('p').title,
  },
  'one element, and then a deferred value': {
    App: DeferredValue,
    update: value => waitForCommit(() => flushSync(() => setValue(value))),
    isAsync: true,
  },
  'start a transition with useTransition': {
    App: PendingCounter,
    update: value => waitForCommit(() => setValue(value)),
    isAsync: true,
  },
  'run a form action with one field': createFormCase(),
  '4,000 rows with their own comparison, 1 changes': {
    ...createRowsWithComparison((value, i) => (i === 0 ? value : 0)),
    warmUp: 500,
    batch: 20,
  },
  'remove a root with Suspense and add it again': {
    App: () => null,
    // React forgets a removed root in a microtask, and an app always gets there. Without
    // waiting for it, each step looks through all roots of its batch, and that was half of
    // what this measured.
    isAsync: true,
    async update(value) {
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
    batch: 1000,
  },
  '4,000 rows with their own comparison, all change': {
    ...createRowsWithComparison(value => value),
    warmUp: 200,
    batch: 10,
  },
  'an error in a transition that was interrupted': {
    App: forValue(value => (
      <Activity>
        <UrgentValue />
        <Interrupted value={value} />
        <ErrorBoundary value={value}>
          <Thrower value={value} />
        </ErrorBoundary>
      </Activity>
    )),
    update: value =>
      waitForCommit(() => {
        isInterrupting = true;
        startTransition(() => setValue(value));
      }),
    isAsync: true,
    warmUp: 2000,
    batch: 500,
    getState: () => interruptions,
  },
  'open and close a dialog while 100 rows change': {
    App: forValue(value => (
      <main>
        <ul>
          {range(100, i => (
            <Row key={i} index={i} value={value} />
          ))}
        </ul>
        {value % 2 === 1
          ? createPortal(<div role="dialog">text</div>, otherContainer)
          : null}
      </main>
    )),
    warmUp: 4000,
    batch: 500,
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
    warmUp: 1000,
    batch: 20,
  },
};
// Two setStates in one event, or two readers of a store. What's around both of them has to be
// found, and that depends on how far up it is.
const settersOfTwo = [];
function OneOfTwo({index}) {
  const [value, set] = useState(0);
  settersOfTwo[index] = set;
  return <p title={value} />;
}
function createTwoComponentsCase(depth) {
  const branches = range(2, index => {
    let branch = <OneOfTwo key={index} index={index} />;
    for (let i = 0; i < depth; i++) {
      branch = <div key={index}>{branch}</div>;
    }
    return branch;
  });
  return {
    App: () => <main>{branches}</main>,
    update: step =>
      flushSync(() => {
        settersOfTwo[0](step);
        settersOfTwo[1](step);
      }),
  };
}
CASES['two components next to each other'] = createTwoComponentsCase(0);
CASES['two components 60 levels down in different branches'] =
  createTwoComponentsCase(60);
// React 19 doesn't have it.
const {SuspenseList} = React;
if (SuspenseList !== undefined) {
  CASES[
    'a row updates next to a SuspenseList that waits, in a boundary that waits too'
  ] = createWaitingCase(
    <SuspenseList revealOrder="forwards" tail="collapsed">
      {range(4, i => (
        <Suspense key={i} fallback={<i>Loading</i>}>
          {i === 1 ? <RowThatWaits /> : <Row index={i} value={0} />}
        </Suspense>
      ))}
    </SuspenseList>
  );
}
CASES['scroll in a page with 100 rows'] = createUnusedEventCase(() => {
  const copy = container.cloneNode(true);
  document.body.append(copy);
  return [container.firstChild, copy.firstChild];
}, 'scroll');
CASES['change the selection in a page with 100 rows'] = createUnusedEventCase(
  () => [document, document.implementation.createHTMLDocument()],
  'selectionchange'
);
for (const name of [
  'one element, flushSync',
  'the text of one element, flushSync',
  'two components next to each other',
  'two components 60 levels down in different branches',
  'one element in a parent that renders again, flushSync',
  'one element, setState',
  'one element, startTransition',
  'an effect sets state',
  'an effect of a child sets state',
  'one element in an app that renders the whole document, flushSync',
  'the app shows another page',
  'show other elements',
  'swap two of 3 rows',
  'move the last of 3 memo rows',
  'a row updates next to a boundary that waits, in one that waits too',
  ...(SuspenseList !== undefined
    ? [
        'a row updates next to a SuspenseList that waits, in a boundary that waits too',
      ]
    : []),
  'Suspense, new data arrives later',
  'Suspense, 5 new components and their data arrives later',
]) {
  CASES[`${name}, the first 500 times`] = createFirstTimes(CASES[name]);
}
for (const count of [20, 200]) {
  for (const name of Object.keys(EVENTS)) {
    CASES[`${name} in a page with ${count} rows`] = createEventCase(
      name,
      count
    );
  }
  // Someone who types stays where they are, and many click the same button again and again. The
  // other cases are for someone who goes through a list.
  for (const name of ['key', 'click']) {
    CASES[`${name} in the same place of a page with ${count} rows`] =
      createEventCase(name, count, true);
  }
}

// The name says how often it ran before, because that matters more than most other things.
for (const name of Object.keys(CASES)) {
  const {warmUp = WARM_UP} = CASES[name];
  if (warmUp > 0) {
    const times = warmUp.toLocaleString('en');
    CASES[`${name}, after ${times} times`] = CASES[name];
    delete CASES[name];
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

// Real apps create elements with many kinds of props. V8 finds a prop faster in up to four
// kinds, and JSX's own function reads some for each element. Without these, some cases had
// four or five kinds, depending on when the browser collected garbage. Then the same build
// took a sixth more instructions in some runs than in others.
const elementsOfManyKinds = [];

function createManyKindsOfElements() {
  for (let i = 0; i < 1000; i++) {
    elementsOfManyKinds.length = 0;
    elementsOfManyKinds.push(
      <a id="" />,
      <a href="" />,
      <a rel="" />,
      <a lang="" />,
      <a dir="" />,
      <a role="" />
    );
  }
}

// Returns the durations of a step, and of the same without React, in ms. Also the page, to
// compare it with other builds.
window.measureCase = async (name, moreBatches) => {
  const options = CASES[name];
  const {
    App,
    prepare,
    update = updateSync,
    isAsync = false,
    empty = isAsync ? async () => {} : () => {},
    warmUp = WARM_UP,
    // The clock of a browser has steps of 0.1 ms, and some of these take 2 microseconds.
    batch = 2000,
    batches = 10,
    isUnused = false,
  } = options;
  if (options.createRoot !== undefined) {
    root = options.createRoot();
  }
  createManyKindsOfElements();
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
  // floor.js looks at what happens between these two.
  performance.mark('phase:measured');
  for (let i = 0; i < (moreBatches ?? batches); i++) {
    durations.push(await measure(update, batch));
  }
  performance.mark('phase:after');
  const before = getPage(options);
  await repeat(update, isAsync, step++, 1);
  const page = getPage(options);
  if ((page === before) !== isUnused) {
    throw new Error(
      `${name} ${isUnused ? 'changes something' : "doesn't change anything"}.`
    );
  }
  const emptyDurations = [];
  for (let i = 0; i < 10; i++) {
    emptyDurations.push(await measure(empty, 2000));
  }
  return {durations, emptyDurations, page};
};

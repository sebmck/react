import {
  Activity,
  Component,
  Suspense,
  createContext,
  memo,
  startTransition,
  use,
  useContext,
  useDeferredValue,
  useEffect,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import {createRoot} from 'react-dom/client';
import {createPortal, flushSync} from 'react-dom';

// A list that gets one more row with each update. Each case keeps something of its rows from
// the update that made them. That must not keep the whole state of that update in memory.
const Row = ({id}) => <p>{id}</p>;
const MemoRow = memo(Row);
const MemoRowWithElement = memo(function RowWithElement({id}) {
  return (
    <p>
      {useMemo(
        () => (
          <b>{id}</b>
        ),
        [id]
      )}
    </p>
  );
});

function createCachedList() {
  const rows = new Map();
  return function CachedList({state}) {
    return state.ids.map(id => {
      if (!rows.has(id)) {
        rows.set(id, <Row key={id} id={id} />);
      }
      return rows.get(id);
    });
  };
}
const inElements = List =>
  function Level({state, depth = 4}) {
    return depth === 0 ? (
      <List state={state} />
    ) : (
      <div>
        <Level state={state} depth={depth - 1} />
      </div>
    );
  };

const showRows = ({ids}) => ids.map(id => <MemoRow key={id} id={id} />);

// Gives the state to what's inside of something, and not only what it shows of it.
const RowsOfState = ({state}) => showRows(state);

const StateContext = createContext(null);
const RowWithContext = memo(({id}) => (
  <p>
    {id} of {useContext(StateContext).ids.length}
  </p>
));
// It doesn't render again because of what it's in, only because of the context.
const ListWithContext = memo(() => {
  const {ids} = useContext(StateContext);
  return ids.map(id => <RowWithContext key={id} id={id} />);
});

class ClassList extends Component {
  shown = 0;
  state = {last: null};
  static getDerivedStateFromProps({state}) {
    return {last: state};
  }
  getSnapshotBeforeUpdate(previousProps) {
    return previousProps.state.ids.length;
  }
  componentDidUpdate(previousProps, previousState, snapshot) {
    this.shown = snapshot;
  }
  render() {
    return showRows(this.state.last);
  }
}

// Each update waits for data. Outside of a transition, it shows the fallback meanwhile.
function createWaitingList() {
  const loaded = new WeakMap();
  const Content = ({state}) => {
    if (!loaded.has(state)) {
      loaded.set(state, new Promise(resolve => setTimeout(resolve, 0, null)));
    }
    use(loaded.get(state));
    return showRows(state);
  };
  return function WaitingList({state}) {
    return (
      <Suspense fallback="Waits">
        <Content state={state} />
      </Suspense>
    );
  };
}

function ListWithEffects({state}) {
  const last = useRef(null);
  useLayoutEffect(() => {
    last.current = state.ids.length;
    return () => (last.current = -state.ids.length);
  }, [state]);
  useEffect(() => {
    last.current = state.ids.length;
    return () => (last.current = -state.ids.length);
  });
  return showRows(state);
}

function ListWithRefs({state}) {
  // New functions each time, which know the whole state.
  return state.ids.map(id => (
    <p
      key={id}
      ref={() => () => state.ids.length}
      onClick={() => state.ids.length}>
      {id}
    </p>
  ));
}

const reduce = (previous, next) => next;
function ListWithReducer({state}) {
  const [shown, setShown] = useReducer(reduce, state);
  if (shown !== state) {
    setShown(state);
  }
  return showRows(shown);
}

function createListWithStore() {
  let current = null;
  let onChange = null;
  const subscribe = listener => {
    onChange = listener;
    return () => (onChange = current = null);
  };
  const Shown = memo(() =>
    showRows(useSyncExternalStore(subscribe, () => current))
  );
  return function ListWithStore({state}) {
    current ??= state;
    useLayoutEffect(() => {
      current = state;
      onChange?.();
    }, [state]);
    return <Shown />;
  };
}

// In development, React keeps a stack trace of each element. In Chromium that keeps the
// functions in it, and so what they know, also in React today. Here that's the whole state, so
// this case has no traces. It can't see if one of our versions keeps the traces of more elements
// than React today. All other cases have traces, but their functions don't know a state.
const WITHOUT_TRACES = 'refs and handlers that know the state';

const cases = {
  'the app keeps the element of each row': createCachedList,
  'the same, deeper in the page': () => inElements(createCachedList()),
  'rows with memo': () =>
    inElements(({state}) => state.ids.map(id => <MemoRow key={id} id={id} />)),
  'rows with memo and useMemo': () =>
    inElements(({state}) =>
      state.ids.map(id => <MemoRowWithElement key={id} id={id} />)
    ),
  'a context': () =>
    inElements(({state}) => (
      <StateContext.Provider value={state}>
        <ListWithContext />
      </StateContext.Provider>
    )),
  'a class': () => inElements(ClassList),
  'effects that know the state': () => inElements(ListWithEffects),
  [WITHOUT_TRACES]: () => inElements(ListWithRefs),
  'a reducer that updates while it renders': () => inElements(ListWithReducer),
  'a store': () => inElements(createListWithStore()),
  'a deferred value': () =>
    inElements(({state}) => showRows(useDeferredValue(state))),
  'a boundary that waits each time': () => inElements(createWaitingList()),
  'a transition that waits each time': () => inElements(createWaitingList()),
  'a transition': () => inElements(({state}) => showRows(state)),
  'a list that is hidden every other time': () =>
    inElements(({state}) => (
      <Activity mode={state.ids.length % 2 === 0 ? 'hidden' : 'visible'}>
        <RowsOfState state={state} />
      </Activity>
    )),
  'a portal': () =>
    inElements(({state}) =>
      createPortal(
        <RowsOfState state={state} />,
        document.querySelector('#root')
      )
    ),
  'a list that mounts again each time': () =>
    inElements(({state}) => (
      <section key={state.ids.length}>
        <RowsOfState state={state} />
      </section>
    )),
};
window.caseNames = Object.keys(cases);

window.start = name => {
  if (name === WITHOUT_TRACES) {
    // React sets the limit itself, so this ignores that.
    Object.defineProperty(Error, 'stackTraceLimit', {get: () => 0, set() {}});
  }
  const List = cases[name]();
  const states = [];
  const createState = count => {
    const state = {ids: Array.from({length: count}, (_, i) => i)};
    states.push(new WeakRef(state));
    return state;
  };
  let setState;
  let setOther;
  function App() {
    const [state, set] = useState(() => createState(1));
    setState = set;
    return <List state={state} />;
  }
  function Other() {
    const [count, set] = useState(0);
    setOther = set;
    return count;
  }
  const root = createRoot(document.getElementById('root'));
  flushSync(() =>
    root.render(
      <main>
        <App />
        <Other />
      </main>
    )
  );
  const wait = () => new Promise(resolve => setTimeout(resolve));
  const update = name.startsWith('a transition') ? startTransition : flushSync;
  window.addRows = async count => {
    for (let i = 0; i < count; i++) {
      update(() => setState(createState(i + 2)));
      // Some of them show the new row later. Whoever calls this notices if it never comes.
      const end = performance.now() + 2000;
      while (
        document.querySelectorAll('p').length !== i + 2 &&
        performance.now() < end
      ) {
        await wait();
      }
      if (i % 25 === 0) {
        await wait();
      }
    }
  };
  // React can still know what the last two updates were about.
  window.updateOther = () => {
    flushSync(() => setOther(1));
    flushSync(() => setOther(2));
  };
  window.unmount = () => {
    root.unmount();
    setState = setOther = null;
  };
  window.countStates = () =>
    states.filter(state => state.deref() !== undefined).length;
};

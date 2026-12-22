import {
  Activity,
  Component,
  createContext,
  Fragment,
  lazy,
  memo,
  StrictMode,
  Suspense,
  useContext,
  useDeferredValue,
  useEffect,
  useEffectEvent,
  useOptimistic,
  useReducer,
  useRef,
  useState,
  useSyncExternalStore,
  useTransition,
  ViewTransition,
} from 'react';
import {createPortal} from 'react-dom';

// The app provides the same number that it passes to the rows as `value`.
export const ValueContext = createContext(0);

// Every row has a text that changes and an element that doesn't. What's between
// them is what the rows are about.
function RowLayout(value, children) {
  return (
    <li>
      <span>{value}</span>
      {children}
      <i>same</i>
    </li>
  );
}

function Cell({value}) {
  return <b title={value}>text</b>;
}

const MemoCell = memo(Cell);

const MemoCellWithSameProps = memo(function MemoCellWithSameProps() {
  return <b title="a">text</b>;
});

const LazyCell = lazy(() => ({
  then(resolve) {
    resolve({default: Cell});
  },
}));

class ClassCell extends Component {
  render() {
    return <b title={this.props.value}>text</b>;
  }
}

class CellWithDidUpdate extends Component {
  componentDidUpdate() {}
  render() {
    return <b title={this.props.value}>text</b>;
  }
}

class CellWithSnapshot extends Component {
  getSnapshotBeforeUpdate() {
    return null;
  }
  componentDidUpdate() {}
  render() {
    return <b title={this.props.value}>text</b>;
  }
}

class ErrorBoundary extends Component {
  static getDerivedStateFromError() {
    return {};
  }
  render() {
    return this.props.children;
  }
}

function CellWithContext() {
  const value = useContext(ValueContext);
  return <b title={value}>text</b>;
}

const listeners = new Set();
const store = {
  subscribe(listener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  getSnapshot: () => 1,
};

function CellWithStore({value}) {
  useSyncExternalStore(store.subscribe, store.getSnapshot);
  return <b title={value}>text</b>;
}

function CellWithEffect({value}) {
  useEffect(() => {}, []);
  return <b title={value}>text</b>;
}

function CellWithEffectEvent({value}) {
  const onEffect = useEffectEvent(() => value);
  useEffect(() => {
    onEffect();
  }, []);
  return <b title={value}>text</b>;
}

function CellWithSetStateInRender({value}) {
  const [previousValue, setPreviousValue] = useState(value);
  if (previousValue !== value) {
    setPreviousValue(value);
  }
  return <b title={value}>text</b>;
}

function CellWithDeferredValue({value}) {
  const deferred = useDeferredValue(1);
  return <b title={value + deferred}>text</b>;
}

function CellWithTransition({value}) {
  const [isPending] = useTransition();
  return <b title={value}>{isPending ? 1 : 2}</b>;
}

function CellWithOptimistic({value}) {
  const [optimisticValue] = useOptimistic(value);
  return <b title={optimisticValue}>text</b>;
}

function CellWithReducerAndRef({value}) {
  const [state] = useReducer(previous => previous, 1);
  const ref = useRef(state);
  ref.current = value;
  return <b title={value}>text</b>;
}

function CellOrNull({value}) {
  return value % 2 ? <b title={value}>text</b> : null;
}

function CellWithOtherType({value}) {
  return value % 2 ? <b>text</b> : <u>text</u>;
}

const sharedRef = {current: null};
const portalContainer = document.createElement('div');

// By name, what renders a row. They're called as components.
export const ROW_KINDS = {
  plain: ({value}) => RowLayout(value, <Cell value={value} />),

  // Hooks
  useContext: ({value}) => RowLayout(value, <CellWithContext />),
  useSyncExternalStore: ({value}) =>
    RowLayout(value, <CellWithStore value={value} />),
  useEffectEvent: ({value}) =>
    RowLayout(value, <CellWithEffectEvent value={value} />),
  useDeferredValue: ({value}) =>
    RowLayout(value, <CellWithDeferredValue value={value} />),
  useTransition: ({value}) =>
    RowLayout(value, <CellWithTransition value={value} />),
  useOptimistic: ({value}) =>
    RowLayout(value, <CellWithOptimistic value={value} />),
  'useReducer and useRef': ({value}) =>
    RowLayout(value, <CellWithReducerAndRef value={value} />),
  'setState in render': ({value}) =>
    RowLayout(value, <CellWithSetStateInRender value={value} />),

  // Classes
  componentDidUpdate: ({value}) =>
    RowLayout(value, <CellWithDidUpdate value={value} />),
  getSnapshotBeforeUpdate: ({value}) =>
    RowLayout(value, <CellWithSnapshot value={value} />),
  'error boundary': ({value}) =>
    RowLayout(
      value,
      <ErrorBoundary>
        <Cell value={value} />
      </ErrorBoundary>
    ),

  // Built-in components
  'context provider': ({value}) =>
    RowLayout(
      value,
      <ValueContext value={value}>
        <CellWithContext />
      </ValueContext>
    ),
  'Context.Consumer': ({value}) =>
    RowLayout(
      value,
      <ValueContext.Consumer>
        {contextValue => <b title={contextValue}>text</b>}
      </ValueContext.Consumer>
    ),
  Suspense: ({value}) =>
    RowLayout(
      value,
      <Suspense fallback={null}>
        <Cell value={value} />
      </Suspense>
    ),
  Activity: ({value}) =>
    RowLayout(
      value,
      <Activity>
        <Cell value={value} />
      </Activity>
    ),
  StrictMode: ({value}) =>
    RowLayout(
      value,
      <StrictMode>
        <Cell value={value} />
      </StrictMode>
    ),
  'Fragment with a key': ({value}) =>
    RowLayout(
      value,
      <Fragment key="a">
        <b title={value}>text</b>
      </Fragment>
    ),
  portal: ({value}) =>
    RowLayout(value, createPortal(<b>{value}</b>, portalContainer)),
  lazy: ({value}) => RowLayout(value, <LazyCell value={value} />),
  'memo with the same props': ({value}) =>
    RowLayout(value, <MemoCellWithSameProps />),

  // Elements that come and go
  'component toggled': ({value}) =>
    RowLayout(value, value % 2 ? <Cell value={value} /> : null),
  'component with an effect toggled': ({value}) =>
    RowLayout(value, value % 2 ? <CellWithEffect value={value} /> : null),
  'memo toggled': ({value}) =>
    RowLayout(value, value % 2 ? <MemoCell value={value} /> : null),
  'class toggled': ({value}) =>
    RowLayout(value, value % 2 ? <ClassCell value={value} /> : null),
  'returns null or an element': ({value}) =>
    RowLayout(value, <CellOrNull value={value} />),
  'returns another type': ({value}) =>
    RowLayout(value, <CellWithOtherType value={value} />),
  'key changes': ({value}) => RowLayout(value, <b key={value}>text</b>),
  'keys of a list change': ({value}) => (
    <li>
      <span>{value}</span>
      {[0, 1, 2].map(i => (
        <b key={i + (value % 2)}>text</b>
      ))}
    </li>
  ),
  'item added to a list': ({value}) => (
    <ul>
      {Array.from({length: 3 + (value % 2)}, (_, i) => (
        <li key={i}>{i}</li>
      ))}
    </ul>
  ),
  'number in a text': ({value}) => (
    <li>
      Row {value} of <i>all</i>
    </li>
  ),
  'text added': ({value}) => (
    <li>
      {value % 2 ? 'text' : null}
      <i>same</i>
    </li>
  ),

  // Special props
  innerHTML: ({value}) =>
    RowLayout(value, <b dangerouslySetInnerHTML={{__html: value}} />),
  'text input': ({value}) => RowLayout(value, <input value={value} readOnly />),
  'ref added': ({value}) =>
    RowLayout(value, <b ref={value % 2 ? sharedRef : null}>{value}</b>),

  // These update in a transition.
  'transition: plain': ({value}) => RowLayout(value, <Cell value={value} />),
  'transition: useSyncExternalStore': ({value}) =>
    RowLayout(value, <CellWithStore value={value} />),
  'transition: next to a ViewTransition': ({value}) =>
    RowLayout(value, <Cell value={value} />),
};

// What's rendered before the rows. It never changes.
export const BEFORE_ROWS = {
  'transition: next to a ViewTransition': (
    <ViewTransition default="none">
      <h1>Title</h1>
    </ViewTransition>
  ),
};

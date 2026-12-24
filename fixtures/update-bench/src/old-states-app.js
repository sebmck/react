import {memo, useMemo, useState} from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';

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

const cases = {
  'the app keeps the element of each row': createCachedList,
  'the same, deeper in the page': () => inElements(createCachedList()),
  'rows with memo': () =>
    inElements(({state}) => state.ids.map(id => <MemoRow key={id} id={id} />)),
  'rows with memo and useMemo': () =>
    inElements(({state}) =>
      state.ids.map(id => <MemoRowWithElement key={id} id={id} />)
    ),
};
window.caseNames = Object.keys(cases);

window.start = name => {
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
  window.addRows = async count => {
    for (let i = 0; i < count; i++) {
      flushSync(() => setState(createState(i + 2)));
      if (i % 25 === 0) {
        await new Promise(resolve => setTimeout(resolve));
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

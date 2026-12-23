// What growing.js updates.

import {memo, useEffect, useLayoutEffect, useRef, useState} from 'react';
import {flushSync} from 'react-dom';
import {createRoot} from 'react-dom/client';

const Text = memo(({value}) => <span>{value}</span>);

const Row = memo(function Row({index}) {
  const ref = useRef(null);
  const [isReady, setIsReady] = useState(false);
  useLayoutEffect(() => setIsReady(ref.current !== null), []);
  useEffect(() => () => {}, []);
  return (
    <li ref={ref} className={isReady ? 'ready' : ''}>
      <Text value={index} />
    </li>
  );
});

function List({count, title}) {
  return (
    <ul title={title}>
      {Array.from({length: count}, (_, index) => (
        <Row key={index} index={index} />
      ))}
    </ul>
  );
}

function Levels({count, title, children}) {
  return count === 0 ? (
    children
  ) : (
    <div title={title}>
      <Levels count={count - 1} title={title}>
        {children}
      </Levels>
    </div>
  );
}

function start(App, first) {
  let value = first;
  let setValue;
  function Root() {
    const [state, setState] = useState(first);
    setValue = setState;
    return <App value={state} />;
  }
  const container = document.createElement('div');
  document.body.append(container);
  flushSync(() => createRoot(container).render(<Root />));
  window.update = times => {
    for (let i = 0; i < times; i++) {
      value++;
      flushSync(() => setValue(value));
    }
  };
}

window.startRows = count =>
  start(
    ({value}) => (
      <Levels count={4} title={value}>
        <List count={value} />
      </Levels>
    ),
    count
  );

window.startList = levels =>
  start(
    ({value}) => (
      <Levels count={levels} title={value}>
        <List count={200} title={value} />
      </Levels>
    ),
    0
  );

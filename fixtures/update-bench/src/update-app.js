// Small updates that nearly every app has, for start-functions.js: one component changes an
// attribute, a text, or what it shows, has effects or a context, or renders a few rows.

import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useState,
} from 'react';
import {flushSync} from 'react-dom';
import {createRoot} from 'react-dom/client';

const setters = {};

function useValue(name) {
  const [value, setValue] = useState(0);
  setters[name] = setValue;
  return value;
}

function Attribute() {
  return <p title={useValue('attribute')} />;
}

function Text() {
  return <p>{useValue('text')} times</p>;
}

function Effects() {
  const value = useValue('effects');
  useEffect(() => {}, [value]);
  useLayoutEffect(() => {}, [value]);
  return <p title={value} />;
}

function Button() {
  const value = useValue('button');
  return <button onClick={() => setters.button(value + 1)}>{value}</button>;
}

function Row({index, value}) {
  return (
    <li title={value}>
      <b>{index}</b>
      <i>text</i>
    </li>
  );
}

function Rows() {
  const value = useValue('rows');
  return (
    <ul>
      {Array.from({length: 10}, (_, i) => (
        <Row key={i} index={i} value={value} />
      ))}
    </ul>
  );
}

const SomeContext = createContext(0);

function Reader() {
  return <u title={useContext(SomeContext)} />;
}

const reader = (
  <div>
    <Reader />
  </div>
);

function Provider() {
  return <SomeContext value={useValue('context')}>{reader}</SomeContext>;
}

const container = document.getElementById('root');

window.start = {
  mount() {
    flushSync(() =>
      createRoot(container).render(
        <main>
          <Attribute />
          <Text />
          <Effects />
          <Button />
          <Rows />
          <Provider />
        </main>
      )
    );
  },
};
for (const name of ['attribute', 'text', 'effects', 'rows', 'context']) {
  window.start[name] = () => flushSync(() => setters[name](it => it + 1));
}
window.start.click = () => container.querySelector('button').click();

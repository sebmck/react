// Small updates that nearly every app has, for start-functions.js: one component changes an
// attribute, a text, or what it shows, has effects or a context, or renders another one or
// a few rows, also in another order or in a transition.

import {
  createContext,
  startTransition,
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

function PassiveEffect() {
  const value = useValue('passiveEffect');
  useEffect(() => {}, [value]);
  return <p title={value} />;
}

function Toggled() {
  return useValue('toggle') === 0 ? <p>text</p> : null;
}

function Child({value}) {
  return <p title={value} />;
}

function Parent() {
  return (
    <div>
      <Child value={useValue('parent')} />
    </div>
  );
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

// Two of ten change places, or the last one becomes the first.
function MovedRows({name, order}) {
  const ids = useValue(name) % 2 === 0 ? ORDER : order;
  return (
    <ul>
      {ids.map(id => (
        <li key={id}>{id}</li>
      ))}
    </ul>
  );
}

const ORDER = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
const SWAPPED = [0, 8, 2, 3, 4, 5, 6, 7, 1, 9];
const ROTATED = [9, 0, 1, 2, 3, 4, 5, 6, 7, 8];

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
          <PassiveEffect />
          <Toggled />
          <Parent />
          <Button />
          <Rows />
          <MovedRows name="swap" order={SWAPPED} />
          <MovedRows name="rotate" order={ROTATED} />
          <Provider />
        </main>
      )
    );
  },
};
for (const name of [
  'attribute',
  'text',
  'parent',
  'passiveEffect',
  'effects',
  'rows',
  'context',
  'swap',
  'rotate',
]) {
  window.start[name] = () => flushSync(() => setters[name](it => it + 1));
}
window.start.remove = () => flushSync(() => setters.toggle(1));
window.start.add = () => flushSync(() => setters.toggle(0));
window.start.transition = () => {
  startTransition(() => setters.attribute(it => it + 1));
  // Nothing here takes that long.
  return new Promise(resolve => setTimeout(resolve, 50));
};
window.start.click = () => container.querySelector('button').click();

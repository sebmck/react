import {useEffect, useRef, useState} from 'react';
import {createPortal, flushSync} from 'react-dom';
import {createRoot} from 'react-dom/client';

// Rows next to each other that all update in one event, like those that read a store.
const setters = [];
function Row({index}) {
  const [count, setCount] = useState(0);
  setters[index] = setCount;
  return (
    <li title={count}>
      <b>{count}</b>
    </li>
  );
}

function Dialog({onClose}) {
  const [name, setName] = useState('');
  const field = useRef(null);
  useEffect(() => field.current.focus(), []);
  return createPortal(
    <div role="dialog">
      <h2>Name</h2>
      <input
        ref={field}
        value={name}
        onChange={({target}) => setName(target.value)}
      />
      <button onClick={onClose}>Close</button>
    </div>,
    document.body
  );
}

function App({rowCount}) {
  const [clicks, setClicks] = useState(0);
  const [isOpen, setOpen] = useState(false);
  return (
    <main>
      <button id="count" onClick={() => setClicks(clicks + 1)}>
        {clicks}
      </button>
      <button id="open" onClick={() => setOpen(true)}>
        Open
      </button>
      <ul>
        {Array.from({length: rowCount}, (_, i) => (
          <Row key={i} index={i} />
        ))}
      </ul>
      {isOpen ? <Dialog onClose={() => setOpen(false)} /> : null}
    </main>
  );
}

const click = id => document.getElementById(id).click();
// What happens after the page mounted, by the name of the scenario.
const firstTimes = {
  'after-mount-update': () =>
    flushSync(() => setters.forEach(setCount => setCount(1))),
  'after-mount-click': () => click('count'),
  'after-mount-dialog': () => click('open'),
};

// Until its effects and those of the browser are done.
const waitForRest = () => new Promise(resolve => setTimeout(resolve, 100));

window.runFirstTime = async (name, rowCount, mark) => {
  flushSync(() =>
    createRoot(document.getElementById('root')).render(
      <App rowCount={rowCount} />
    )
  );
  await waitForRest();
  mark('START');
  firstTimes[name]();
  await waitForRest();
  mark('END');
};

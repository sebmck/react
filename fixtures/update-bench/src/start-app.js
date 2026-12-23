// What someone does first in an app, for start-functions.js: the ordinary page of the
// realistic app, and something very small, which takes other ways through React.

import {useEffect, useState} from 'react';
import {createRoot} from 'react-dom/client';
import {hydrateApp, openApp, waitUntil} from './realistic-app';

const PAGE = 'tasks';

function Item({number}) {
  return <li className="item">Item {number}</li>;
}

let updateCount;

function SmallApp() {
  const [count, setCount] = useState(3);
  const [text, setText] = useState('');
  updateCount = setCount;
  useEffect(() => {
    document.title = `Count is ${count}`;
  }, [count]);
  return (
    <main>
      <h1>Example</h1>
      <button onClick={() => setCount(count + 1)}>Count is {count}</button>
      <input value={text} onChange={event => setText(event.target.value)} />
      <output>{text}</output>
      <ul>
        {Array.from({length: count}, (_, i) => (
          <Item key={i} number={i} />
        ))}
      </ul>
      <p style={{color: 'green'}}>Ready</p>
    </main>
  );
}

const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const container = document.getElementById('root');

let app;

// Effects run after the browser has painted, so there's time for them.
async function finish(isDone) {
  await waitUntil(isDone);
  await pause(200);
}

window.start = {
  openSmall() {
    createRoot(container).render(<SmallApp />);
    return finish(() => container.querySelector('p') !== null);
  },
  // Not in an event, like when data arrives.
  updateSmall() {
    updateCount(4);
    return finish(() => container.querySelectorAll('li').length === 4);
  },
  clickSmall() {
    container.querySelector('button').click();
    return finish(() => container.querySelectorAll('li').length === 5);
  },
  typeSmall() {
    const field = container.querySelector('input');
    // React ignores the event if it knows the value already.
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value'
    ).set.call(field, 'text');
    field.dispatchEvent(new InputEvent('input', {bubbles: true}));
    return finish(
      () => container.querySelector('output').textContent === 'text'
    );
  },
  open() {
    app = openApp(container, {page: PAGE});
    return finish(app.isOpen);
  },
  hydrate() {
    app = hydrateApp(container, {page: PAGE});
    return finish(app.isOpen);
  },
  click: () => finish(app.toggleStar(0)),
  navigate: () => finish(app.goTo('page-6')),
  goBack: () => finish(app.goTo(PAGE)),
};

import {useState} from 'react';
import {flushSync} from 'react-dom';
import {createRoot, hydrateRoot} from 'react-dom/client';

// Runs once for each version of React, see make-translated-page.js. It's in German, so that
// a browser offers to translate it.

const Status = ({isOn}) =>
  isOn ? 'Das Licht ist an. ' : 'Das Licht ist aus. ';

const cases = {
  number: ({step}) => (
    <p>
      In diesem Raum gibt es {step + 4} Lichter, und jede Stunde kommt eins
      dazu.
    </p>
  ),
  status: ({step}) => (
    <p>
      <Status isOn={step % 2 === 1} />
      <b>Du kannst es jederzeit umschalten.</b>
    </p>
  ),
  remove: ({step}) => (
    <p>
      {step % 2 === 0 && 'Dieser Satz verschwindet gleich. '}
      <b>Dieser Satz bleibt immer stehen.</b>
    </p>
  ),
  insert: ({step}) => (
    <p>
      {step % 2 === 1 && <i>Achtung, das ist neu: </i>}
      {'Morgen scheint überall die Sonne. '}
      <b>Am Abend regnet es.</b>
    </p>
  ),
  list: ({step}) => (
    <div>
      {(step % 2 === 0
        ? ['Äpfel. ', 'Birnen. ', 'Kirschen. ']
        : ['Kirschen. ', 'Äpfel. ', 'Birnen. ']
      ).map(name => (
        <Text key={name}>{name}</Text>
      ))}
    </div>
  ),
  field: ({step}) => (
    <p>
      {step % 2 === 0 && 'Schreibe hier etwas hinein: '}
      <input defaultValue="abc" size="6" />
      {' Dein Text bleibt erhalten.'}
    </p>
  ),
};
const Text = ({children}) => children;

const Hydrated = () => {
  const [count, setCount] = useState(1);
  return (
    <div>
      <p>Diese Seite kam fertig vom Server. Du hast {count} Nachrichten.</p>
      <button onClick={() => setCount(count + 1)}>Noch eine Nachricht</button>
    </div>
  );
};

window.addColumn = column => {
  const report = (name, message) => {
    document.querySelector(`#${column}-${name} .result`).textContent = message;
  };
  const getOptions = name => ({
    onUncaughtError: error =>
      report(name, `The app is gone: ${error.name || error}`),
    onRecoverableError: error =>
      report(
        name,
        `Reported, but still running: ${String(error).slice(0, 40)}`
      ),
  });
  const steps = {};
  const roots = {};
  for (const name in cases) {
    const Case = cases[name];
    steps[name] = 0;
    roots[name] = createRoot(
      document.querySelector(`#${column}-${name} .app`),
      getOptions(name)
    );
    flushSync(() => roots[name].render(<Case step={0} />));
  }
  return name => {
    if (name === 'hydrate') {
      hydrateRoot(
        document.querySelector(`#${column}-hydrate .app`),
        <Hydrated />,
        getOptions(name)
      );
    } else {
      const Case = cases[name];
      flushSync(() => roots[name].render(<Case step={++steps[name]} />));
    }
  };
};

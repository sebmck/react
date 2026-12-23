/**
 * @emails react-core
 */
'use strict';
describe('ReviewStarves', () => {
let React, ReactDOM, ReactDOMClient, ReactDOMServer, Scheduler, act, container, waitFor, waitForAll;
beforeEach(() => {
  jest.resetModules();
  React = require('react'); ReactDOM = require('react-dom'); ReactDOMClient = require('react-dom/client');
  ReactDOMServer = require('react-dom/server'); Scheduler = require('scheduler');
  ({act, waitFor, waitForAll} = require('internal-test-utils'));
  container = document.createElement('div'); document.body.appendChild(container);
});
const text = () => container.textContent;
let setFrame;
function Animation() {
  const [frame, s] = React.useState(0);
  setFrame = s;
  return <b>{frame}</b>;
}
const interrupt = n => ReactDOM.flushSync(() => setFrame(n));

// Another render of a boundary that's kept hydrates the same nodes, and is given up.
it('clicks work after another attempt at a kept boundary suspended', async () => {
  let isWaiting = false;
  const never = new Promise(() => {});
  function Row({name}) {
    const [count, setCount] = React.useState(0);
    Scheduler.log(name);
    return <button onClick={() => setCount(c => c + 1)} onMouseOver={() => {}}>{name + count}</button>;
  }
  function Maybe() { if (isWaiting) { React.use(never); } return null; }
  const app = <><Animation /><React.Suspense><Row name="A" /><Maybe /></React.Suspense><React.Suspense><Row name="B" /><Row name="C" /></React.Suspense></>;
  container.innerHTML = ReactDOMServer.renderToString(app);
  Scheduler.unstable_clearLog();
  ReactDOMClient.hydrateRoot(container, app);
  await waitFor(['A', 'B']);
  interrupt(1);
  isWaiting = true;
  const a = container.querySelector('button');
  // React hydrates this first when the mouse is over it.
  a.dispatchEvent(new (document.defaultView.MouseEvent)('mouseover', {bubbles: true, relatedTarget: document.body}));
  await null; await null;
  Scheduler.unstable_flushAllWithoutAsserting();
  await null; await null; await null;
  Scheduler.unstable_flushAllWithoutAsserting();
  Scheduler.unstable_clearLog(); await act(() => {});
  Scheduler.unstable_clearLog();
  isWaiting = false;
  await act(() => a.click()); Scheduler.unstable_clearLog();
  await act(() => a.click());
  Scheduler.unstable_clearLog();
  console.log('RESULT ' + text());
  expect(a.isConnected).toBe(true);
  expect(a.textContent).toMatch(/^A[12]$/);
});

it('an update without hydrating works if a store was read', async () => {
  const store = {v: 0};
  function Reader() { const v = React.useSyncExternalStore(() => () => {}, () => store.v, () => 0); return <i>{v}</i>; }
  const app = <><Animation /><Reader /><React.Suspense><Reader /></React.Suspense></>;
  container.innerHTML = ReactDOMServer.renderToString(app);
  ReactDOMClient.hydrateRoot(container, app);
  Scheduler.unstable_clearLog(); await act(() => {});
  let show;
  function App() { const [s, set] = React.useState(false); show = set; return s ? <Reader /> : null; }
  const other = document.createElement('div');
  const root = ReactDOMClient.createRoot(other);
  await act(() => root.render(<App />));
  await act(() => React.startTransition(() => show(true)));
  expect(other.textContent).toBe('0');
});

it('shows a context that changed twice and back while a boundary was kept', async () => {
  const C = React.createContext('x');
  let setTheme;
  function Row({name}) { const c = React.useContext(C); Scheduler.log(name + c); return <i>{name + c}</i>; }
  const rows = ['A', 'B', 'C'].map(n => <React.Suspense key={n}><p><Row name={n} /></p></React.Suspense>);
  function App() { const [t, s] = React.useState('light'); setTheme = s; return <C value={t}><Animation />{rows}</C>; }
  container.innerHTML = ReactDOMServer.renderToString(<App />);
  Scheduler.unstable_clearLog();
  const nodes = Array.from(container.querySelectorAll('i'));
  ReactDOMClient.hydrateRoot(container, <App />);
  await waitFor(['Alight', 'Blight']);
  ReactDOM.flushSync(() => setTheme('dark'));
  await null;
  Scheduler.unstable_flushNumberOfYields(1);
  ReactDOM.flushSync(() => setTheme('light'));
  await null;
  Scheduler.unstable_flushNumberOfYields(1);
  React.startTransition(() => setTheme('dark'));
  await null;
  Scheduler.unstable_flushNumberOfYields(1);
  interrupt(2);
  Scheduler.unstable_clearLog(); await act(() => {});
  Scheduler.unstable_clearLog();
  expect(text()).toBe('2AdarkBdarkCdark');
  expect(Array.from(container.querySelectorAll('i'))).toEqual(nodes);
});

it('a form in a kept boundary submits and shows its status', async () => {
  let finish;
  function Status() { const {pending} = ReactDOM.useFormStatus(); return <em>{pending ? 'sending' : 'idle'}</em>; }
  function Form({name}) {
    const [state, dispatch] = React.useActionState(async s => { await new Promise(r => (finish = r)); return s + 1; }, 0);
    Scheduler.log(name);
    return <form action={dispatch}><Status /><span>{state}</span><button>go</button></form>;
  }
  const app = <><Animation /><React.Suspense><Form name="A" /></React.Suspense><React.Suspense><Form name="B" /><Form name="C" /></React.Suspense></>;
  container.innerHTML = ReactDOMServer.renderToString(app);
  Scheduler.unstable_clearLog();
  ReactDOMClient.hydrateRoot(container, app);
  await waitFor(['A', 'B']);
  interrupt(1);
  Scheduler.unstable_clearLog(); await act(() => {});
  Scheduler.unstable_clearLog();
  const form = container.querySelector('form');
  await act(() => form.requestSubmit()); Scheduler.unstable_clearLog();
  expect(form.querySelector('em').textContent).toBe('sending');
  await act(() => finish());
  expect(form.querySelector('span').textContent).toBe('1');
  Scheduler.unstable_clearLog();
});

it('does not run anything for a kept boundary that is removed', async () => {
  const log = []; const errors = [];
  let isClient = false, setShow;
  function Row({name}) {
    React.useEffect(() => { log.push('effect ' + name); return () => log.push('cleanup ' + name); }, [name]);
    Scheduler.log(name);
    return <i>{name + (isClient && name === 'A' ? 'x' : '')}</i>;
  }
  function App() { const [s, set] = React.useState(true); setShow = set; return <><Animation />{s ? <React.Suspense><Row name="A" /></React.Suspense> : null}<React.Suspense><Row name="B" /><Row name="C" /></React.Suspense></>; }
  container.innerHTML = ReactDOMServer.renderToString(<App />);
  Scheduler.unstable_clearLog();
  isClient = true;
  ReactDOMClient.hydrateRoot(container, <App />, {onRecoverableError: e => errors.push(e.message)});
  await null; await null;
  Scheduler.unstable_flushNumberOfYields(3);
  ReactDOM.flushSync(() => setShow(false));
  Scheduler.unstable_clearLog(); await act(() => {});
  Scheduler.unstable_clearLog();
  expect(text()).toBe('0BC');
  expect(log).toEqual(['effect B', 'effect C']);
  console.log('RESULT errors of removed boundary: ' + errors.length);
});
});

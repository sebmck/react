/** @jest-environment ./scripts/jest/ReactDOMServerIntegrationEnvironment */
'use strict';
const FROM = Number(process.env.HF_FROM || 1), TO = Number(process.env.HF_TO || 300);
let React, ReactDOM, Client, Server, Scheduler, container;
function rng(seed) { let s = seed * 2654435761 >>> 0; return n => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s % n; }; }
describe('starve fuzz', () => {
  beforeEach(() => {
    jest.resetModules(); jest.mock('scheduler', () => jest.requireActual('scheduler/unstable_mock'));
    React = require('react'); ReactDOM = require('react-dom'); Client = require('react-dom/client'); Server = require('react-dom/server'); Scheduler = require('scheduler');
    container = document.createElement('div'); document.body.appendChild(container);
  });
  afterEach(() => container.remove());
  const seeds = []; for (let i = FROM; i <= TO; i++) seeds.push(i);
  it.each(seeds)('seed %s', async seed => {
    const r = rng(seed); for (let i = 0; i < 5; i++) r(9);
    const mode = {suspend: r(3) === 0, fail: r(5) === 0, changes: r(3) !== 0, activity: r(2) === 0};
    const Theme = React.createContext('t0'), Inner = React.createContext('none');
    let id = 0; const spec = [], sizes = []; const waits = new Map();
    const make = depth => {
      const kind = r(10), n = id++;
      if (depth > 3 || kind < 4) return {kind: 'row', n, theme: r(2) === 0, inner: r(3) === 0, store: r(4) === 0, memo: r(2) === 0, wait: mode.suspend && r(6) === 0, fail: mode.fail && r(6) === 0};
      const children = Array.from({length: 1 + r(3)}, () => make(depth + 1));
      if (kind < 8) return {kind: mode.activity && r(2) === 0 ? 'activity' : 'suspense', n, children, own: r(3) === 0};
      return {kind: kind === 8 ? 'provider' : 'host', n, children, theme: r(2) === 0};
    };
    const tree = [make(1), make(0), make(0)];
    let store = 0; const subs = new Set(); let client = false, failOnce = true; const mounted = new Map(); const setters = {};
    const useStore = () => React.useSyncExternalStore(cb => { subs.add(cb); return () => subs.delete(cb); }, () => store, () => 0);
    let again = null, lastAgain = null; const Row = props => {
      const {s} = props; const uid = React.useId(); const [count, set] = React.useState(0);
      const theme = s.theme ? React.useContext(Theme) : ''; const inner = s.inner ? React.useContext(Inner) : ''; const st = s.store ? useStore() : '';
      const hydrating = React.useSyncExternalStore(() => () => {}, () => false, () => true);
      Scheduler.log(s.n);
      if (client && s.wait) { let w = waits.get(s.n); if (!w) { let res; w = new Promise(x => (res = x)); w.res = res; waits.set(s.n, w); } React.use(w); }
      if (client && again && hydrating && s.n % 3 === 0) React.use(again);
      if (client && s.fail && hydrating) throw new Error('hydrating only');
      React.useLayoutEffect(() => { mounted.set(s.n, (mounted.get(s.n) || 0) + 1); setters[s.n] = set; return () => { mounted.set(s.n, mounted.get(s.n) - 1); }; }, []);
      return <button data-n={s.n} id={uid} onClick={() => set(c => c + 1)}>{`${s.n}:${theme}:${inner}:${st}:${count}`}</button>;
    };
    const MemoRow = React.memo(Row);
    const Provider = ({s, children}) => { const theme = s.theme ? React.useContext(Theme) : 'x'; Scheduler.log('p' + s.n); return <Inner value={s.n + theme}>{children}</Inner>; };
    const Own = ({s, children}) => { const theme = React.useContext(Theme); Scheduler.log('o' + s.n); return <React.Suspense fallback={<u>f{theme}</u>}><s>{theme}</s>{children}</React.Suspense>; };
    const el = s => {
      if (s.kind === 'row') return s.memo ? <MemoRow key={s.n} s={s} /> : <Row key={s.n} s={s} />;
      const c = s.children.map(el);
      if (s.kind === 'activity') return <React.Activity key={s.n}>{c}</React.Activity>;
      if (s.kind === 'suspense') return s.own ? <Own key={s.n} s={s}>{c}</Own> : <React.Suspense key={s.n} fallback={<u>f</u>}>{c}</React.Suspense>;
      if (s.kind === 'provider') return <Provider key={s.n} s={s}>{c}</Provider>;
      return <div key={s.n}>{c}</div>;
    };
    const stat = tree.map(el); let setTheme = null, setFrame = null;
    const Animation = () => { const [f, s] = React.useState(0); React.useLayoutEffect(() => { setFrame = s; }, []); return <b>{f}</b>; };
    const fresh = r(4) === 0;
    const App = () => { const [t, s] = React.useState('t0'); React.useLayoutEffect(() => { setTheme = s; }, []); return <Theme value={t}><Animation />{fresh ? tree.map(el) : stat}</Theme>; };
    container.innerHTML = Server.renderToString(<App />); Scheduler.unstable_clearLog();
    client = true; const before = new Map(Array.from(container.querySelectorAll('button'), b => [b.dataset.n, [b, b.id]]));
    const errors = [], log = []; let theme = 0, frame = 0; const clicks = {};
    Client.hydrateRoot(container, <App />, {onRecoverableError: e => errors.push(e.message)});
    let sync = false; if (process.env.HF_SHOW) process.stdout.write('TREE ' + seed + ' ' + JSON.stringify(mode) + ' ' + tree.map(function f(s) { return s.kind[0] + s.n + (s.wait ? 'W' : '') + (s.fail ? 'F' : '') + (s.children ? '(' + s.children.map(f).join(' ') + ')' : ''); }).join(' ') + '\n');
    const steps = 5 + r(60);
    for (let i = 0; i < steps; i++) {
      await null; const n = 1 + r(6); Scheduler.unstable_flushNumberOfYields(n); Scheduler.unstable_clearLog(); log.push('render ' + n); if (process.env.HF_SHOW) process.stdout.write(log.slice(-3).join(',') + ' ');
      if (r(6) === 0) { Scheduler.unstable_advanceTime(5200); log.push('5s'); } else Scheduler.unstable_advanceTime(r(100));
      const what = r(12);
      if (setTheme === null) { if (what === 9 || what < 4) { const w = Array.from(waits.values()); if (w.length) w[r(w.length)].res(); } }
      else if (what < 6 || !mode.changes) { log.push('frame'); ReactDOM.flushSync(() => setFrame(++frame)); }
      else if (what === 6) { log.push('theme transition'); theme++; const t = 't' + theme; React.startTransition(() => setTheme(t)); }
      else if (what === 7) { log.push('theme sync'); theme++; sync = true; ReactDOM.flushSync(() => setTheme('t' + theme)); }
      else if (what === 8) { log.push('store'); store++; sync = true; ReactDOM.flushSync(() => subs.forEach(cb => cb())); }
      else if (what === 9) { const w = Array.from(waits.values()); if (w.length) { log.push('resolve'); w[r(w.length)].res(); } }
      else if (what === 10 && process.env.HF_HOVER === '1') { const all = Array.from(container.querySelectorAll('button')); if (all.length) { const b = all[r(all.length)]; log.push('hover ' + b.dataset.n); b.dispatchEvent(new (document.defaultView.MouseEvent)('mouseover', {bubbles: true, relatedTarget: document.body})); } if (process.env.HF_AGAIN === '1' && r(2) === 0) { again = again ? null : (() => { let res; const p = new Promise(x => (res = x)); p.res = res; return p; })(); if (again === null) lastAgain.res(); else lastAgain = again; } }
      else { const all = Array.from(container.querySelectorAll('button')); if (all.length) { const b = all[r(all.length)]; const wait = seedHas(tree, b.dataset.n); log.push('click ' + b.dataset.n); if (!wait) clicks[b.dataset.n] = (clicks[b.dataset.n] || 0) + 1; b.click(); } }
      Scheduler.unstable_clearLog();
    }
    if (again) { again.res(); again = null; }
    for (let i = 0; i < 12; i++) { waits.forEach(w => w.res()); await null; await null; await null; Scheduler.unstable_flushAllWithoutAsserting(); Scheduler.unstable_clearLog(); Scheduler.unstable_advanceTime(1000); jest.advanceTimersByTime?.(1000); await new Promise(x => setImmediate(x)); }
    for (let i = 0; i < 2; i++) { jest.advanceTimersByTime(350); await null; Scheduler.unstable_flushAllWithoutAsserting(); Scheduler.unstable_clearLog(); }
    const late = []; for (const b of Array.from(container.querySelectorAll('button'))) { const x = Number(b.textContent.split(':').pop()); b.click(); await null; await null; Scheduler.unstable_flushAllWithoutAsserting(); Scheduler.unstable_clearLog(); const y = Number(b.textContent.split(':').pop()); if (y !== x + 1) late.push(`${b.dataset.n} ignores a click at the end`); if (b.isConnected) clicks[b.dataset.n] = (clicks[b.dataset.n] || 0) + 1; }
    const problems = late; const T = 't' + theme;
    const check = (s, inner) => {
      if (s.kind === 'row') {
        const found = container.querySelectorAll(`button[data-n="${s.n}"]`);
        if (found.length !== 1) { problems.push(`${s.n} is there ${found.length} times`); return; }
        const [b] = found; const want = `${s.n}:${s.theme ? T : ''}:${s.inner ? inner : ''}:${s.store ? store : ''}:`;
        if (!b.textContent.startsWith(want)) problems.push(`${b.textContent} instead of ${want}`);
        if (mounted.get(s.n) !== 1) problems.push(`${s.n} has ${mounted.get(s.n)} effects`);
        if (!sync && errors.length === 0 && !mode.fail) {
          if (before.get(String(s.n))[0] !== b) problems.push(`${s.n} was replaced`); else if (before.get(String(s.n))[1] !== b.id) problems.push(`${s.n} has another id`);
        }
        if (!b.textContent.endsWith(':' + (clicks[s.n] || 0)) && !mode.fail && !sync && !mode.suspend) problems.push(`${s.n} clicked ${clicks[s.n]}, ${b.textContent}`);
        return;
      }
      s.children.forEach(c => check(c, s.kind === 'provider' ? s.n + (s.theme ? T : 'x') : inner));
    };
    tree.forEach(s => check(s, 'none'));
    if (container.querySelector('u')) problems.push('fallback');
    const seen = new Set(Array.from(container.querySelectorAll('button'), b => b.id)); if (seen.size !== container.querySelectorAll('button').length) problems.push('same id twice');
    if (container.querySelector('b').textContent !== String(frame)) problems.push('frame');
    if (!mode.fail && errors.length > 0) problems.push('errors ' + [...new Set(errors)].map(e => e.slice(0, 90)).join('; ') + (sync ? ' SYNC' : ''));
    if (process.env.HF_SHOW) process.stdout.write('LOG ' + JSON.stringify({mode, tree, log}) + '\n');
    if (problems.length) process.stdout.write(`BAD ${seed}: ${problems.slice(0, 4).join(' | ')} ${JSON.stringify(mode)}\n`);
    expect(problems).toEqual([]);
  }, 60000);
});
function seedHas(list, n) { return list.some(s => (s.kind === 'row' ? String(s.n) === n && s.wait : seedHas(s.children, n))); }

import {
  Suspense,
  memo,
  startTransition,
  use,
  useEffect,
  useLayoutEffect,
  useState,
} from 'react';
import {flushSync} from 'react-dom';
import {createRoot, hydrateRoot} from 'react-dom/client';

// Pages that keep React busy while someone clicks and types. A component that takes 5 ms
// takes exactly that on every machine, so the wait for it can be compared.

// What ran and when: [label, start, end].
const activity = [];

function spend(ms, label) {
  const start = performance.now();
  if (window.simulatedBrowser !== undefined) {
    window.simulatedBrowser.advance(ms);
  } else {
    while (performance.now() - start < ms) {}
  }
  activity.push([label, start, performance.now()]);
}

// ---------------------------------------------------------------------------------------
// What someone uses
// ---------------------------------------------------------------------------------------

function Counter({id}) {
  const [count, setCount] = useState(0);
  spend(0.1, 'reaction');
  return (
    <button
      id={id}
      style={{width: 120, height: 30}}
      onClick={() => setCount(count + 1)}>
      {count}
    </button>
  );
}

function SearchField() {
  const [text, setText] = useState('');
  spend(0.1, 'reaction');
  return (
    <input
      id="field"
      style={{width: 120, height: 30}}
      value={text}
      onChange={event => setText(event.target.value)}
    />
  );
}

// ---------------------------------------------------------------------------------------
// What keeps React busy
// ---------------------------------------------------------------------------------------

const Part = memo(function Part({ms, version, effectMs, layoutMs}) {
  spend(ms, ms < 1 ? 'normal component' : `component of ${ms} ms`);
  useEffect(() => {
    if (effectMs > 0) {
      spend(effectMs, 'passive effect');
    }
  });
  useLayoutEffect(() => {
    if (layoutMs > 0) {
      spend(layoutMs, 'layout effect');
    }
  });
  return (
    <div className="part">
      <b>Part</b> <span>{version}</span>
    </div>
  );
});

const PlainRows = memo(function PlainRows({count}) {
  return (
    <ul>
      {Array.from({length: count}, (_, i) => (
        <li key={i}>
          <span>{'Row ' + i}</span>
          <b>{i}</b>
        </li>
      ))}
    </ul>
  );
});

const SLOW_PARTS = new Map([
  [20, 5],
  [60, 20],
  [100, 5],
  [150, 50],
  [200, 5],
  [240, 20],
  [280, 5],
]);

// 60 ms of normal components, 110 ms of slow ones, and 1,000 rows. Its effects take 15 ms.
function getParts(from, to, version) {
  const parts = [];
  for (let i = from; i < to; i++) {
    parts.push(
      <Part
        key={i}
        ms={SLOW_PARTS.get(i) ?? 0.2}
        effectMs={i % 3 === 0 ? 0.1 : 0}
        layoutMs={i % 30 === 0 ? 0.5 : 0}
        version={version}
      />
    );
  }
  return parts;
}

function Page({version}) {
  return (
    <main>
      {getParts(0, 300, version)}
      <PlainRows count={1000} />
    </main>
  );
}

let setMain;

function Shell({initial}) {
  const [main, set] = useState(initial);
  setMain = set;
  return (
    <>
      <header>
        <Counter id="counter" />
        <SearchField />
      </header>
      {main}
    </>
  );
}

function PartWithoutMemo({ms}) {
  spend(ms, `component of ${ms} ms`);
  return <div className="part">Part</div>;
}

// Each letter renders the page again too, so opening it always starts over.
function PageBelowText() {
  const [text, setText] = useState('');
  const [isOpen, setIsOpen] = useState(false);
  setMain = setIsOpen;
  return (
    <>
      <Counter id="counter" />
      <input
        id="field"
        style={{width: 120, height: 30}}
        value={text}
        onChange={event => setText(event.target.value)}
      />
      {isOpen
        ? Array.from({length: 300}, (_, i) => (
            <PartWithoutMemo key={i} ms={5} />
          ))
        : null}
    </>
  );
}

// The page in 10 boundaries, each with a button. Without them, it's one piece.
function ServerPage({hasBoundaries}) {
  const sections = Array.from({length: 10}, (_, i) => {
    const section = (
      <section key={i}>
        {i === 9 ? <Counter id="late-counter" /> : null}
        {getParts(i * 30, i * 30 + 30, 0)}
        <PlainRows count={100} />
      </section>
    );
    return hasBoundaries ? (
      <Suspense key={i} fallback={null}>
        {section}
      </Suspense>
    ) : (
      section
    );
  });
  return <Shell initial={sections} />;
}

function Piece({promise, number}) {
  const version = use(promise);
  return (
    <section>
      {Array.from({length: 10}, (_, i) => (
        <Part
          key={i}
          ms={i === 0 && number % 10 === 0 ? 20 : 0.4}
          effectMs={0.1}
          version={version}
        />
      ))}
    </section>
  );
}

const cellSetters = [];

function Cell({index}) {
  const [value, setValue] = useState(0);
  cellSetters[index] = setValue;
  spend(0.3, 'normal component');
  return <td>{value}</td>;
}

let setSummary;

// A few times per second, the socket has something that takes 30 ms to show.
function Summary() {
  const [value, setValue] = useState(0);
  setSummary = setValue;
  return Array.from({length: 30}, (_, i) => (
    <Part key={i} ms={1} version={value} />
  ));
}

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

// Resolves after the page shows it, and after its effects.
async function waitUntil(condition) {
  while (!condition()) {
    await wait(4);
  }
  await wait(30);
}

const getShownVersion = () =>
  document.querySelector('.part:last-of-type span')?.textContent;

let version = 0;

async function openPage(render, isShown) {
  version++;
  startTransition(() => setMain(render(version)));
  await waitUntil(isShown);
  startTransition(() => setMain(null));
  await waitUntil(() => document.querySelector('.part') === null);
}

let container;
let root;

function createContainer() {
  root?.unmount();
  container?.remove();
  container = document.createElement('div');
  document.body.append(container);
}

function mount(initial = null) {
  createContainer();
  root = createRoot(container);
  flushSync(() => root.render(<Shell initial={initial} />));
}

let isUpdatePrepared = false;

let serverHTML;

// The same HTML as from react-dom/server, which the builds don't have to include.
function createServerHTML(hasBoundaries) {
  createContainer();
  root = createRoot(container);
  flushSync(() => root.render(<ServerPage hasBoundaries={hasBoundaries} />));
  serverHTML = container.innerHTML;
  if (hasBoundaries) {
    serverHTML = serverHTML
      .replaceAll('<section>', '<!--$--><section>')
      .replaceAll('</section>', '</section><!--/$-->');
  }
}

async function hydrate(hasBoundaries) {
  createContainer();
  container.innerHTML = serverHTML;
  await wait(50);
  window.isBusy = true;
  const [first, last] = ['counter', 'late-counter'];
  root = hydrateRoot(container, <ServerPage hasBoundaries={hasBoundaries} />, {
    onRecoverableError(error) {
      console.error(error);
    },
  });
  // The property that React puts on the nodes that it knows.
  const isHydrated = node =>
    Object.keys(node).some(key => key.startsWith('__reactProps'));
  await waitUntil(
    () =>
      isHydrated(document.getElementById(first)) &&
      isHydrated(document.getElementById(last)) &&
      [...container.querySelectorAll('section')].every(section =>
        isHydrated(section)
      )
  );
}

// How long it took until something showed: [label, ms].
const milestones = [];

async function measureUntil(label, isShown) {
  const start = performance.now();
  while (!isShown()) {
    await wait(4);
  }
  milestones.push([label, performance.now() - start]);
}

const countParts = id => document.querySelectorAll(`#${id} .part`).length;

// 7 seconds of work.
function LongPage({id, version: number}) {
  return (
    <main id={id}>
      {Array.from({length: 1500}, (_, i) => (
        <Part key={i} ms={i % 10 === 0 ? 20 : 3} version={number} />
      ))}
    </main>
  );
}

function ShortPage({id, version: number}) {
  return (
    <main id={id}>
      {Array.from({length: 100}, (_, i) => (
        <Part key={i} ms={5} version={number} />
      ))}
    </main>
  );
}

let setTick;
let setSide;

function Ticker() {
  const [tick, set] = useState(0);
  setTick = set;
  spend(0.1, 'reaction');
  return <i>{tick}</i>;
}

function Side() {
  const [side, set] = useState(null);
  setSide = set;
  return side;
}

// Each tick renders the page again too, because nothing in it has memo.
function TickerAbovePage({getKept}) {
  const [tick, set] = useState(0);
  const [isOpen, setIsOpen] = useState(false);
  setTick = set;
  setMain = setIsOpen;
  return (
    <>
      <Counter id="counter" />
      <SearchField />
      <i>{tick}</i>
      <main id="long">
        {isOpen
          ? Array.from({length: 1500}, (_, i) => {
              const ms = i % 10 === 0 ? 20 : 3;
              return getKept === undefined ? (
                <PartWithoutMemo key={i} ms={ms} />
              ) : (
                // Only the first ones stay the same with the next tick.
                <Part key={i} ms={ms} version={i < getKept(tick) ? 0 : tick} />
              );
            })
          : null}
      </main>
    </>
  );
}

// Opens a page with 7 seconds of work while something runs in each frame.
async function openWithAnimation(
  onFrame,
  app = (
    <>
      <Ticker />
      <Shell initial={null} />
    </>
  )
) {
  mount();
  root.render(app);
  await wait(50);
  let isRunning = true;
  let frames = 0;
  const animate = () => {
    // An update of the open page would take seconds in each frame.
    if (isRunning && countParts('long') === 0) {
      frames++;
      onFrame(frames);
      requestAnimationFrame(animate);
    }
  };
  requestAnimationFrame(animate);
  version++;
  const number = version;
  startTransition(() => setMain(<LongPage id="long" version={number} />));
  await measureUntil('the page', () => countParts('long') === 1500);
  milestones.push(['frames', frames]);
  isRunning = false;
}

// Opens it, and starts something else after a while.
async function openTwo(delays, startOther, areShown) {
  mount();
  root.render(
    <>
      <Shell initial={null} />
      <Side />
    </>
  );
  await wait(50);
  version++;
  const number = version;
  startTransition(() => setMain(<LongPage id="long" version={number} />));
  const waiting = areShown.map(([label, isShown]) =>
    measureUntil(label, isShown)
  );
  for (const delay of delays) {
    await wait(delay);
    version++;
    startOther(version);
  }
  await Promise.all(waiting);
}

const LONG_SHOWN = ['the first page', () => countParts('long') === 1500];

// Each keeps React busy once.
const scenarios = {
  async open() {
    await openPage(
      number => <Page version={number} />,
      () => document.querySelectorAll('.part').length === 300
    );
  },
  // The same components get new props, instead of being created.
  async update() {
    if (!isUpdatePrepared) {
      isUpdatePrepared = true;
      mount(<Page version={0} />);
      await wait(50);
    }
    version++;
    const next = version;
    startTransition(() => setMain(<Page version={next} />));
    await waitUntil(() => getShownVersion() === String(next));
  },
  hydrate: () => hydrate(true),
  'hydrate-whole': () => hydrate(false),
  async pieces() {
    const promises = Array.from({length: 40}, (_, i) =>
      wait(20 + i * 12).then(() => i)
    );
    await openPage(
      () => (
        <main>
          {promises.map((promise, i) => (
            <Suspense key={i} fallback={<p>Loading</p>}>
              <Piece promise={promise} number={i} />
            </Suspense>
          ))}
        </main>
      ),
      () => document.querySelectorAll('.part').length === 400
    );
  },
  async socket() {
    if (cellSetters.length === 0) {
      mount(
        <table>
          <tbody>
            <tr>
              {Array.from({length: 200}, (_, i) => (
                <Cell key={i} index={i} />
              ))}
            </tr>
          </tbody>
          <caption>
            <Summary />
          </caption>
        </table>
      );
    }
    for (let i = 0; i < 50; i++) {
      version++;
      cellSetters[(i * 37) % 200](version);
      if (i % 25 === 24) {
        setSummary(version);
      }
      await wait(8);
    }
  },
  // Without a limit, someone who keeps typing would never see the page.
  async restarts() {
    if (!isUpdatePrepared) {
      isUpdatePrepared = true;
      createContainer();
      root = createRoot(container);
      flushSync(() => root.render(<PageBelowText />));
    }
    startTransition(() => setMain(true));
    await waitUntil(() => document.querySelectorAll('.part').length === 300);
    window.isBusy = false;
    startTransition(() => setMain(false));
    await waitUntil(() => document.querySelector('.part') === null);
  },
  'animation-sync': () =>
    openWithAnimation(tick => flushSync(() => setTick(tick))),
  'animation-above': () =>
    openWithAnimation(
      tick => flushSync(() => setTick(tick)),
      <TickerAbovePage />
    ),
  // Each frame undoes everything but one part more than the last.
  'animation-slow': () =>
    openWithAnimation(
      tick => flushSync(() => setTick(tick)),
      <TickerAbovePage getKept={tick => tick} />
    ),
  // The work that stays goes up and down.
  'animation-back': () =>
    openWithAnimation(
      tick => flushSync(() => setTick(tick)),
      <TickerAbovePage getKept={tick => 100 + (tick % 7) * 20} />
    ),
  'animation-state': () => openWithAnimation(tick => setTick(tick)),
  // It isn't React's, and takes most of each frame.
  'animation-other': () => openWithAnimation(() => spend(10, 'animation')),
  // Something next to it, from another transition.
  'compete-other': () =>
    openTwo(
      [3000],
      number =>
        startTransition(() =>
          setSide(<ShortPage id="short" version={number} />)
        ),
      [LONG_SHOWN, ['the other one', () => countParts('short') === 100]]
    ),
  // The same after it expired.
  'compete-late': () =>
    openTwo(
      [6000],
      number =>
        startTransition(() =>
          setSide(<ShortPage id="short" version={number} />)
        ),
      [LONG_SHOWN, ['the other one', () => countParts('short') === 100]]
    ),
  // Someone goes to another page instead.
  'compete-replace': () =>
    openTwo(
      [6000],
      number =>
        startTransition(() =>
          setMain(<ShortPage id="short" version={number} />)
        ),
      [['the newer page', () => countParts('short') === 100]]
    ),
  // Something new each second.
  'compete-many': () =>
    openTwo(
      Array.from({length: 12}, () => 1000),
      number =>
        startTransition(() =>
          setSide(<ShortPage id="short" version={number} />)
        ),
      [LONG_SHOWN, ['the other one', () => countParts('short') === 100]]
    ),
  // More than React can keep up with: 500 ms of work every 400 ms, for 30 seconds.
  'compete-always': () =>
    openTwo(
      Array.from({length: 75}, () => 400),
      number =>
        startTransition(() =>
          setSide(<ShortPage id="short" version={number} />)
        ),
      [LONG_SHOWN]
    ),
  // On a slow phone, a large page needs more than 5 seconds.
  async long() {
    await openPage(
      number => (
        <main>
          {Array.from({length: 1500}, (_, i) => (
            <Part key={i} ms={i % 10 === 0 ? 20 : 3} version={number} />
          ))}
        </main>
      ),
      () => document.querySelectorAll('.part').length === 1500
    );
  },
};

window.activity = activity;
window.milestones = milestones;
window.isBusy = false;

window.prepareScenario = name => {
  if (name.startsWith('hydrate')) {
    createServerHTML(name === 'hydrate');
  } else {
    mount();
  }
};

// Resolves with how long all of it took.
window.runScenario = async name => {
  const start = performance.now();
  window.isBusy = !name.startsWith('hydrate');
  await scenarios[name]();
  window.isBusy = false;
  return performance.now() - start;
};

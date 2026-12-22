import {
  __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE as internals,
  StrictMode,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {flushSync} from 'react-dom';
import {createRoot, hydrateRoot} from 'react-dom/client';

// A row as an app would write it: a few components, hooks, props of all kinds,
// a style, handlers, and a list inside.
const TAGS = ['one', 'two', 'three'];
const rowSetters = [];

function Button({label, onClick, isDisabled}) {
  return (
    <button
      type="button"
      className="button"
      disabled={isDisabled}
      onClick={onClick}>
      {label}
    </button>
  );
}

function Tag({name}) {
  return <span className="tag">{name}</span>;
}

function Row({number, value}) {
  const [count, setCount] = useState(0);
  const ref = useRef(null);
  const title = useMemo(() => `Row ${number}`, [number]);
  useEffect(() => {
    rowSetters[number] = setCount;
  }, [number]);
  return (
    <li className="row" ref={ref} data-number={number}>
      <h3 title={title}>{title}</h3>
      <p style={{color: 'red', marginLeft: value % 10}}>
        {value}, <b>{count}</b>
      </p>
      <div className="tags">
        {TAGS.map(name => (
          <Tag key={name} name={name} />
        ))}
      </div>
      <Button
        label="Add"
        isDisabled={false}
        onClick={() => setCount(count + 1)}
      />
    </li>
  );
}

let setAppValue;
function App({rowCount}) {
  const [value, setValue] = useState(0);
  setAppValue = setValue;
  const rows = [];
  for (let i = 0; i < rowCount; i++) {
    rows.push(<Row key={i} number={i} value={value} />);
  }
  return <ul>{rows}</ul>;
}

let setItemCount;
function List() {
  const [count, setCount] = useState(0);
  setItemCount = setCount;
  const items = [];
  for (let i = 0; i < count; i++) {
    items.push(<li key={i}>{i}</li>);
  }
  return <ul>{items}</ul>;
}

function getRowHTML(number) {
  const tags = TAGS.map(name => `<span class="tag">${name}</span>`).join('');
  return (
    `<li class="row" data-number="${number}">` +
    `<h3 title="Row ${number}">Row ${number}</h3>` +
    `<p style="color:red;margin-left:0">0<!-- -->, <b>0</b></p>` +
    `<div class="tags">${tags}</div>` +
    `<button type="button" class="button">Add</button></li>`
  );
}

// React only captures the stacks of the first 10,000 elements in each second. Every
// measurement starts with all of them, like a click in an app would.
function resetOwnerStacks() {
  if (internals.recentlyCreatedOwnerStacks !== undefined) {
    internals.recentlyCreatedOwnerStacks = 0;
  }
}

const errors = [];
const originalError = console.error;
console.error = (...args) => {
  errors.push(args.join(' '));
  originalError.apply(console, args);
};

function time(callback) {
  resetOwnerStacks();
  const start = performance.now();
  flushSync(callback);
  // An empty one, so that passive effects are included.
  flushSync(() => {});
  return performance.now() - start;
}

window.measure = (rowCount, isStrict, runs) => {
  const results = {
    mount: [],
    update: [],
    'update one': [],
    fill: [],
    hydrate: [],
  };
  let html = '';
  for (let i = 0; i < rowCount; i++) {
    html += getRowHTML(i);
  }
  html = `<ul>${html}</ul>`;
  const app = isStrict ? (
    <StrictMode>
      <App rowCount={rowCount} />
    </StrictMode>
  ) : (
    <App rowCount={rowCount} />
  );
  let output;
  for (let run = 0; run < runs; run++) {
    const container = document.createElement('div');
    container.style.display = 'none';
    document.body.append(container);
    const root = createRoot(container);
    results.mount.push(time(() => root.render(app)));
    results.update.push(time(() => setAppValue(run + 1)));
    resetOwnerStacks();
    const start = performance.now();
    for (let i = 0; i < 50; i++) {
      flushSync(() => rowSetters[i % rowCount](n => n + 1));
    }
    results['update one'].push((performance.now() - start) / 50);
    output = container.innerHTML;
    flushSync(() =>
      root.render(isStrict ? <StrictMode children={<List />} /> : <List />)
    );
    results.fill.push(time(() => setItemCount(rowCount * 5)));
    flushSync(() => root.unmount());

    container.innerHTML = html;
    const firstRow = container.querySelector('li');
    let hydrated;
    results.hydrate.push(
      time(() => {
        hydrated = hydrateRoot(container, app, {
          onRecoverableError: error => errors.push(String(error)),
        });
      })
    );
    if (container.querySelector('li') !== firstRow) {
      throw new Error('The rows were replaced.');
    }
    flushSync(() => hydrated.unmount());
    container.remove();
  }
  return {results, errors, output};
};

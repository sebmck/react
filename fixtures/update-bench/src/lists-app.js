import {Component, Profiler, startTransition, Suspense, useState} from 'react';
import {flushSync} from 'react-dom';
import {createRoot} from 'react-dom/client';

// Counts the elements that are created, and how many of them at most without
// giving the browser a chance to do something else.
let createdCount = 0;
let createdWithoutYielding = 0;
let maxCreatedWithoutYielding = 0;
const createElement = Document.prototype.createElement;
Document.prototype.createElement = function (...args) {
  createdCount++;
  createdWithoutYielding++;
  maxCreatedWithoutYielding = Math.max(
    maxCreatedWithoutYielding,
    createdWithoutYielding
  );
  return createElement.apply(this, args);
};

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

// Mounts a component that gets one number, and returns how to change it.
function mount(Component, initialValue) {
  let setValue;
  function ListApp() {
    const [value, setState] = useState(initialValue);
    setValue = setState;
    return <Component value={value} />;
  }
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container, {onUncaughtError() {}});
  flushSync(() => root.render(<ListApp />));
  return {
    container,
    setValue,
    unmount() {
      flushSync(() => root.unmount());
      container.remove();
    },
  };
}

function measureSync(callback) {
  const start = performance.now();
  flushSync(callback);
  return performance.now() - start;
}

// The list isn't the root's only child, so React can't treat it as a new tree.
function List({length, children}) {
  return (
    <div>
      <ul>{Array.from({length}, (_, i) => children(i))}</ul>
    </div>
  );
}

// How long it takes to fill an empty list.
window.measureFill = rowCount => {
  const app = mount(
    ({value: length}) => (
      <List length={length}>{i => <li key={i}>row</li>}</List>
    ),
    0
  );
  const duration = measureSync(() => app.setValue(rowCount));
  app.unmount();
  return duration;
};

// How long it takes to remove rows from a list.
// - end: the last rows
// - holes: the last rows, but they're null instead
// - alternate: every other row
window.measureRemoval = (rowCount, keptCount, mode) => {
  const app = mount(({value: isShort}) => {
    const rows = [];
    for (let i = 0; i < rowCount; i++) {
      const isRemoved =
        isShort && (mode === 'alternate' ? i % 2 === 1 : i >= keptCount);
      if (!isRemoved) {
        rows.push(<li key={i}>row</li>);
      } else if (mode === 'holes') {
        rows.push(null);
      }
    }
    return (
      <div>
        <ul>{rows}</ul>
      </div>
    );
  }, false);
  const duration = measureSync(() => app.setValue(true));
  const leftCount = app.container.querySelectorAll('li').length;
  app.unmount();
  if (leftCount !== keptCount) {
    throw new Error(`${leftCount} rows are left instead of ${keptCount}.`);
  }
  return duration;
};

// Changes inside the spans mustn't restart the search for the next sibling.
window.measureNestedInsertions = count => {
  const app = mount(({value}) => {
    const rows = [];
    for (let i = 0; i < count; i++) {
      rows.push(value ? <b key={i} /> : <i key={i} />);
      rows.push(<span key={i + count}>{value && <em />}</span>);
    }
    return <div>{rows}</div>;
  }, false);
  const duration = measureSync(() => app.setValue(true));
  const pairs = app.container.querySelectorAll('b + span > em').length;
  app.unmount();
  if (pairs !== count) {
    throw new Error(`Expected ${count} pairs, found ${pairs}.`);
  }
  return duration;
};

// A single snapshot among siblings with and without work fibers mustn't
// make React revisit every changed span for each Profiler.
window.measureMixedSnapshots = count => {
  let snapshots = 0;
  class Snapshot extends Component {
    getSnapshotBeforeUpdate() {
      snapshots++;
      return null;
    }
    componentDidUpdate() {}
    render() {
      return <i>{this.props.value}</i>;
    }
  }
  const app = mount(({value}) => {
    const rows = [];
    for (let i = 0; i < count; i++) {
      rows.push(<span key={i}>{value}</span>);
      rows.push(
        <Profiler key={i + count} id="row" onRender={() => {}}>
          {i === 0 ? <Snapshot value={value} /> : <b>{value}</b>}
        </Profiler>
      );
    }
    return <div>{rows}</div>;
  }, 0);
  const duration = measureSync(() => app.setValue(1));
  const text = app.container.textContent;
  app.unmount();
  if (snapshots !== 1 || text !== '1'.repeat(2 * count)) {
    throw new Error('Expected one snapshot and all rows updated.');
  }
  return duration;
};

const LAST_CHILDREN = {
  'nothing else': null,
  'an image': <img src="data:," />,
  'an input with autoFocus': <input autoFocus={true} />,
  Suspense: (
    <Suspense>
      <i />
    </Suspense>
  ),
};

window.lastChildNames = Object.keys(LAST_CHILDREN);

// How many elements are created for rows with two elements each. The last row
// also has something that may need a different way to be added.
window.countCreatedElements = (rowCount, lastChildName) => {
  const app = mount(
    ({value: length}) => (
      <List length={length}>
        {i => (
          <li key={i}>
            <b>text</b>
            {i === length - 1 ? LAST_CHILDREN[lastChildName] : null}
          </li>
        )}
      </List>
    ),
    0
  );
  createdCount = 0;
  flushSync(() => app.setValue(rowCount));
  const count = createdCount;
  app.unmount();
  return count;
};

// How often the constructor of a custom element runs, for one in each row.
window.countConstructors = rowCount => {
  let count = 0;
  customElements.define(
    'update-bench-element',
    class extends HTMLElement {
      constructor() {
        super();
        count++;
      }
    }
  );
  const app = mount(
    ({value: length}) => (
      <List length={length}>
        {i => (
          <li key={i}>
            <update-bench-element />
            {i === length - 1 ? <input autoFocus={true} /> : null}
          </li>
        )}
      </List>
    ),
    0
  );
  flushSync(() => app.setValue(rowCount));
  app.unmount();
  return count;
};

// How many elements a transition creates at most before it lets the browser do
// something else. Each row has five.
window.countCreatedWithoutYielding = async rowCount => {
  const app = mount(
    ({value: length}) => (
      <List length={length}>
        {i => (
          <li key={i} title={i}>
            <b>a</b>
            <b>b</b>
            <b>c</b>
            <b>d</b>
          </li>
        )}
      </List>
    ),
    0
  );
  // This gets a turn whenever React yields.
  const channel = new MessageChannel();
  let isDone = false;
  channel.port1.onmessage = () => {
    createdWithoutYielding = 0;
    if (!isDone) {
      channel.port2.postMessage(null);
    }
  };
  channel.port2.postMessage(null);
  await wait(20);

  maxCreatedWithoutYielding = 0;
  startTransition(() => app.setValue(rowCount));
  while (app.container.querySelectorAll('li').length < rowCount) {
    await wait(5);
  }
  isDone = true;
  const count = maxCreatedWithoutYielding;
  app.unmount();
  return count;
};

function NestedComponent({depth, value}) {
  return depth === 0 ? (
    <i>{value}</i>
  ) : (
    <NestedComponent depth={depth - 1} value={value} />
  );
}

function createNestedElements(depth, value) {
  let element = <i title={value}>{value}</i>;
  for (let i = 0; i < depth; i++) {
    element = <b>{element}</b>;
  }
  return element;
}

const DEEP_TREES = {
  components: ({depth, value}) => (
    <NestedComponent depth={depth} value={value} />
  ),
  elements: ({depth, value}) => createNestedElements(depth, value),
  'added elements': ({depth, value}) => (
    <p>{value === 1 ? createNestedElements(depth, value) : null}</p>
  ),
};

window.deepTreeNames = Object.keys(DEEP_TREES);

// Whether an update of a deep tree works, or overflows the stack.
window.updateDeepTree = (depth, name) => {
  const Tree = DEEP_TREES[name];
  const app = mount(({value}) => <Tree depth={depth} value={value} />, 0);
  flushSync(() => app.setValue(1));
  const isUpdated = app.container.textContent === '1';
  app.unmount();
  return isUpdated;
};

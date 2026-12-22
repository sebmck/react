import {
  Component,
  createContext,
  Fragment,
  Profiler,
  startTransition,
  Suspense,
  useLayoutEffect,
  useState,
} from 'react';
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

// How long it takes to remove half of the rows of a list.
// - end: the last rows
// - holes: the last rows, but they're null instead
// - alternate: every other row
window.measureRemoval = (rowCount, mode) => {
  const keptCount = rowCount / 2;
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

function OptionalCell({visible, index}) {
  return visible ? <b>{index}</b> : null;
}

function StatefulCell({index, setters, pair}) {
  const [visible, setVisible] = useState(false);
  setters[index] = setVisible;
  if (!visible) {
    return null;
  }
  return pair ? (
    <>
      <b>{index}</b>
      <i>details</i>
    </>
  ) : (
    <b>{index}</b>
  );
}

// The parent can reveal every cell, or each cell can update its own state.
// In both cases, only the first row should have to search for the tail.
window.measureRevealingCells = (count, local, pair = false) => {
  const setters = [];
  const app = mount(({value}) => {
    const cells = [];
    for (let i = 0; i < count; i++) {
      cells.push(
        local ? (
          <StatefulCell key={i} index={i} setters={setters} pair={pair} />
        ) : (
          <OptionalCell key={i} visible={value} index={i} />
        )
      );
    }
    cells.push(<u key="tail">tail</u>);
    return <div>{cells}</div>;
  }, false);
  const parent = app.container.firstChild;
  const tail = parent.lastChild;
  const duration = measureSync(() => {
    if (local) {
      for (const setVisible of setters) {
        setVisible(true);
      }
    } else {
      app.setValue(true);
    }
  });
  const expected = pair ? count * 2 : count;
  if (parent.lastChild !== tail || parent.childElementCount !== expected + 1) {
    throw new Error('Missing cells or replaced tail.');
  }
  let cell = parent.firstChild;
  for (let i = 0; i < count; i++) {
    if (cell.textContent !== String(i)) {
      throw new Error(`Cell ${i} is out of order.`);
    }
    cell = cell.nextSibling;
    if (pair) {
      if (cell.textContent !== 'details') {
        throw new Error(`Missing details for cell ${i}.`);
      }
      cell = cell.nextSibling;
    }
  }
  app.unmount();
  return duration;
};

// Moving a selection updates the old and new row, not their parent.
// Time a batch because one update can be shorter than the timer resolution.
window.measureSelection = count => {
  const setters = [];
  function Option({index}) {
    const [selected, setSelected] = useState(index === 0);
    setters[index] = setSelected;
    return <li aria-selected={selected}>{index}</li>;
  }
  const app = mount(
    () => (
      <ol>
        {Array.from({length: count}, (_, i) => (
          <Option key={i} index={i} />
        ))}
      </ol>
    ),
    null
  );
  let current = 0;
  const start = performance.now();
  for (let i = 1; i <= 200; i++) {
    // Visit distant rows in both directions, including the start of the list.
    const next = (i * 7919) % count;
    flushSync(() => {
      setters[current](false);
      setters[next](true);
    });
    current = next;
  }
  const duration = performance.now() - start;
  const selected = app.container.querySelectorAll('[aria-selected="true"]');
  if (selected.length !== 1 || selected[0].textContent !== String(current)) {
    throw new Error('Wrong selection after moving through the list.');
  }
  app.unmount();
  return duration;
};

// Empty components between moves prevent the adjacent placements from
// sharing an insertion point unless the search remembers what it skipped.
window.measureMovesPastEmptyCells = count => {
  const app = mount(({value}) => {
    const cells = [];
    for (let i = 0; i < count; i++) {
      if (value) {
        cells.push(<OptionalCell key={i + count} visible={false} />);
      }
      const id = value ? count - 1 - i : i;
      cells.push(<b key={id}>{id}</b>);
    }
    if (!value) {
      for (let i = 0; i < count; i++) {
        cells.push(<OptionalCell key={i + count} visible={false} />);
      }
    }
    cells.push(<u key="tail">tail</u>);
    return <div>{cells}</div>;
  }, false);
  const parent = app.container.firstChild;
  const nodes = Array.from(parent.childNodes);
  const duration = measureSync(() => app.setValue(true));
  let cell = parent.firstChild;
  for (let i = count - 1; i >= 0; i--) {
    if (cell !== nodes[i]) {
      throw new Error(`Cell ${i} was replaced or moved out of order.`);
    }
    cell = cell.nextSibling;
  }
  if (cell !== nodes[count] || cell.nextSibling !== null) {
    throw new Error('Expected the original tail after the last moved cell.');
  }
  app.unmount();
  return duration;
};

class RowWithSnapshot extends Component {
  getSnapshotBeforeUpdate() {
    return null;
  }
  componentDidUpdate() {}
  render() {
    return <i>{this.props.value}</i>;
  }
}

class RowWithLegacyLifecycle extends Component {
  UNSAFE_componentWillReceiveProps() {}
  render() {
    return <i>{this.props.value}</i>;
  }
}

function Icon() {
  return <i />;
}

const sameIcon = <Icon />;

const range = (length, create) => Array.from({length}, (_, i) => create(i));

function wrap(levels, element, createParent) {
  for (let i = 0; i < levels; i++) {
    element = createParent(element);
  }
  return element;
}

const NestedContext = createContext(0);

function MeasuredFragment({value, children}) {
  const [fragment, setFragment] = useState(null);
  useLayoutEffect(() => {
    fragment?.getClientRects();
  }, [value, fragment]);
  return <Fragment ref={setFragment}>{children}</Fragment>;
}

// Updates that once took longer for each row, the more rows there were, or that
// could easily do. By name, what they show for a number of rows, before (0) and
// after (1) the update.
const GROWING_UPDATES = {
  'Update classes with snapshots between inputs': (count, value) =>
    range(count, i =>
      i % 2 === 1 ? (
        <RowWithSnapshot key={i} value={value} />
      ) : (
        <input key={i} value={value} readOnly={true} />
      )
    ),
  'Update classes without keys after one with a snapshot': (count, value) => [
    <RowWithSnapshot key="first" value={value} />,
    <Fragment key="others">
      {...range(count, i =>
        i % 2 === 1 ? <b>{value}</b> : <RowWithLegacyLifecycle value={value} />
      )}
    </Fragment>,
  ],
  'Remove something in every other row, and add it in the rest': (
    count,
    value
  ) =>
    range(count, i => (
      <li key={i}>{(i + value) % 2 === 1 ? <b>text</b> : null}</li>
    )),
  'Add the same element to every row, and a boundary to the last': (
    count,
    value
  ) =>
    value === 0
      ? null
      : range(count, i => (
          <li key={i}>
            {i === count - 1 ? (
              <Suspense>
                <b />
              </Suspense>
            ) : (
              sameIcon
            )}
          </li>
        )),
  'Update rows inside of 45 levels that each remove an element': (
    count,
    value
  ) =>
    wrap(
      45,
      range(count, i => <li key={i}>{value}</li>),
      children => (
        <div>
          {value === 0 ? <b /> : null}
          <p>{children}</p>
        </div>
      )
    ),
  'Update a context above rows with the same elements': (count, value) =>
    wrap(
      30,
      range(count, i => <li key={i}>{sameIcon}</li>),
      children => <NestedContext value={value}>{children}</NestedContext>
    ),
  'Measure a fragment with every row, inside of 200 elements': (count, value) =>
    wrap(
      200,
      <MeasuredFragment value={value}>
        {range(count, i => (
          <RowWithLegacyLifecycle key={i} value={value} />
        ))}
      </MeasuredFragment>,
      children => <b title={value}>{children}</b>
    ),
};

window.growingUpdateNames = Object.keys(GROWING_UPDATES);

window.measureGrowingUpdate = (count, name) => {
  const show = GROWING_UPDATES[name];
  const app = mount(({value}) => <div>{show(count, value)}</div>, 0);
  const before = app.container.innerHTML;
  const duration = measureSync(() => app.setValue(1));
  const isChanged = app.container.innerHTML !== before;
  const isEmpty = app.container.firstChild === null;
  app.unmount();
  if (isEmpty || (!isChanged && !name.startsWith('Update a context'))) {
    throw new Error(`It didn't update: ${name}`);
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

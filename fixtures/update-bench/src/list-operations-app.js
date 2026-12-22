import {memo, useState} from 'react';
import {flushSync} from 'react-dom';
import {createRoot} from 'react-dom/client';

let container;
let setAppState;
let rows = [];
let lastId = 0;
let title = 0;

// Most apps have memoized rows, so that a change of the list only renders the
// rows that are new.
const Row = memo(function Row({row}) {
  return (
    <tr>
      <td>{row.id}</td>
      <td>
        <a>{row.label}</a>
      </td>
    </tr>
  );
});

function ListOperationsApp() {
  const [state, setState] = useState({rows, title});
  setAppState = setState;
  return (
    <table>
      <tbody title={state.title}>
        {state.rows.map(row => (
          <Row key={row.id} row={row} />
        ))}
      </tbody>
    </table>
  );
}

function createRows(count) {
  return Array.from({length: count}, () => {
    const id = ++lastId;
    return {id, label: `Row number ${id}`};
  });
}

function render() {
  flushSync(() => setAppState({rows, title}));
}

function showRows(nextRows) {
  rows = nextRows;
  render();
}

// Reading a size makes the browser lay out the page right away.
function layOutPage() {
  return document.body.offsetHeight;
}

// By name, how many rows there are before, and the change that's measured. It
// starts with new rows every time.
const OPERATIONS = {
  'create 1,000 rows': [0, () => showRows(createRows(1000))],
  'create 10,000 rows': [0, () => showRows(createRows(10000))],
  'add 1,000 rows to 10,000': [
    10000,
    () => showRows([...rows, ...createRows(1000)]),
  ],
  'replace 1,000 rows': [1000, () => showRows(createRows(1000))],
  'swap 2 of 1,000 rows': [
    1000,
    () => {
      const nextRows = [...rows];
      [nextRows[1], nextRows[998]] = [rows[998], rows[1]];
      showRows(nextRows);
    },
  ],
  'reverse 1,000 rows': [1000, () => showRows([...rows].reverse())],
  'remove 1 of 1,000 rows': [
    1000,
    () => showRows(rows.filter((_, i) => i !== 400)),
  ],
  'clear 1,000 rows': [1000, () => showRows([])],
  'clear 10,000 rows': [10000, () => showRows([])],
  'update the parent of 10,000 rows': [
    10000,
    () => {
      title++;
      render();
    },
  ],
};

window.operations = Object.keys(OPERATIONS);

window.mountList = () => {
  container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  flushSync(() => root.render(<ListOperationsApp />));
};

window.prepareOperation = name => {
  const [rowCount] = OPERATIONS[name];
  // Remove the rows of the previous run first, so that all of these are new.
  showRows([]);
  showRows(createRows(rowCount));
  layOutPage();
};

// Returns how long it took until React was done, and until the page was laid
// out, in ms.
window.measureOperation = name => {
  const [, runOperation] = OPERATIONS[name];
  const start = performance.now();
  runOperation();
  const scriptEnd = performance.now();
  layOutPage();
  const layoutEnd = performance.now();
  return {script: scriptEnd - start, layout: layoutEnd - start};
};

window.getOutput = () =>
  window.hashString
    ? window.hashString(container.innerHTML)
    : container.innerHTML;

window.runOperationRound = async (operation, warmUpRuns, measuredRuns) => {
  if (!container) {
    window.mountList();
  }
  const runs = [];
  for (let i = 0; i < warmUpRuns + measuredRuns; i++) {
    window.prepareOperation(operation);
    if (window.collectRecentGarbage) {
      window.collectRecentGarbage();
    }
    const durations = window.measureOperation(operation);
    if (i >= warmUpRuns) {
      runs.push(durations);
    }
    if (window.nextMacrotask) {
      await window.nextMacrotask();
    }
  }
  return {runs, output: window.getOutput()};
};

import {memo, useState} from 'react';
import {flushSync} from 'react-dom';
import {createRoot} from 'react-dom/client';

// Each row has 5 components and 10 elements.
const Same = memo(function Same() {
  return (
    <i>
      <b /> same
    </i>
  );
});
function Label({children}) {
  return <span title={children}>{children}</span>;
}
function Cell({value, children}) {
  return (
    <td className={'cell' + (value % 2)}>
      <div>{children}</div>
    </td>
  );
}
let updateRow = null;
function Row({id, value}) {
  const [own, setOwn] = useState(0);
  if (id === 7) {
    // DevTools calls components to look at their hooks, with another one of these.
    updateRow = updateRow || setOwn;
  }
  return (
    <tr>
      <Cell value={value}>
        <Label>{value + own}</Label>
      </Cell>
      <Cell value={0}>
        <a href="#x">
          <em>{id}</em>
        </a>
        <Same />
      </Cell>
    </tr>
  );
}
let updateAll = null;
function App({rows}) {
  const [value, setValue] = useState(0);
  updateAll = updateAll || setValue;
  return (
    <table>
      <tbody>
        {Array.from({length: rows}, (_, i) => (
          <Row key={i} id={i} value={value} />
        ))}
      </tbody>
    </table>
  );
}

const callbacks = {
  'update all rows': () => updateAll(count => count + 1),
  'update one row': () => updateRow(count => count + 1),
};

let root = null;
function mount(rows) {
  root = createRoot(document.body.appendChild(document.createElement('main')));
  flushSync(() => root.render(<App rows={rows} />));
}

window.run = (name, rows, count) => {
  if (name === 'mount and unmount') {
    for (let i = 0; i < count; i++) {
      updateAll = updateRow = null;
      mount(rows);
      root.unmount();
      document.querySelector('main').remove();
    }
    return;
  }
  if (root === null) {
    mount(rows);
  }
  const getText = () => document.querySelectorAll('span')[7].textContent;
  const before = Number(getText());
  for (let i = 0; i < count; i++) {
    flushSync(callbacks[name]);
  }
  if (Number(getText()) !== before + count) {
    throw new Error('The page is wrong: ' + getText());
  }
};

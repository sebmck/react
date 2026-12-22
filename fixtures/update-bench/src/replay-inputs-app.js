import {useLayoutEffect, useState} from 'react';
import {hydrateRoot} from 'react-dom/client';

// A server-rendered order form. A browser or form filler restores quantities
// while JS is loading. React needs to hear about each change once.
window.measureReplay = async function measureReplay(count) {
  const container = document.createElement('div');
  const initial = Array(count).fill('');
  container.innerHTML =
    '<form>' +
    initial.map((_, i) => '<input name="item-' + i + '" value="">').join('') +
    '</form>';
  document.body.appendChild(container);
  const fields = Array.from(container.querySelectorAll('input'));
  for (let i = 0; i < count; i++) fields[i].value = String(i + 1);

  let finish;
  let fail;
  const ready = new Promise((resolve, reject) => {
    finish = resolve;
    fail = reject;
  });
  const timeout = setTimeout(
    () => fail(Error('Hydration did not replay all inputs')),
    30000
  );
  const calls = Array(count).fill(0);
  let changes = 0;
  let firstChange;
  let committed;
  function OrderForm() {
    const [quantities, setQuantities] = useState(initial);
    useLayoutEffect(() => {
      committed = quantities;
    });
    function change(index, value) {
      if (changes === 0) firstChange = performance.now();
      calls[index]++;
      setQuantities(previous => {
        const next = previous.slice();
        next[index] = value;
        return next;
      });
      if (++changes === count) finish();
    }
    return (
      <form>
        {quantities.map((quantity, index) => (
          <input
            key={index}
            name={'item-' + index}
            value={quantity}
            onChange={event => change(index, event.target.value)}
          />
        ))}
      </form>
    );
  }

  window.collectRecentGarbage();
  const errors = [];
  const start = performance.now();
  const root = hydrateRoot(container, <OrderForm />, {
    onRecoverableError: error => errors.push(error),
    onUncaughtError: fail,
  });
  // Resolve after the stack dispatching the final change has unwound, so
  // React has also committed its state and restored the field.
  await ready;
  const end = performance.now();
  clearTimeout(timeout);
  if (errors.length) throw errors[0];
  for (let i = 0; i < count; i++) {
    const expected = String(i + 1);
    if (
      calls[i] !== 1 ||
      committed[i] !== expected ||
      !fields[i].isConnected ||
      fields[i].value !== expected
    ) {
      throw Error('Incorrect state, value or event count for field ' + i);
    }
  }
  root.unmount();
  container.remove();
  return {total: end - start, replay: end - firstChange};
};

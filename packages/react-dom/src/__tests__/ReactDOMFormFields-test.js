/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @emails react-core
 */

'use strict';

// Fields that something else than React changes: a reset, the browser after a
// click that was prevented, or a person while something else renders.
describe('ReactDOMFormFields', () => {
  let React;
  let ReactDOM;
  let ReactDOMClient;
  let ReactDOMServer;
  let act;
  let assertConsoleErrorDev;
  let container;
  let root;
  let log;

  beforeEach(() => {
    jest.resetModules();
    React = require('react');
    ReactDOM = require('react-dom');
    ReactDOMClient = require('react-dom/client');
    ReactDOMServer = require('react-dom/server');
    act = require('internal-test-utils').act;
    assertConsoleErrorDev =
      require('internal-test-utils').assertConsoleErrorDev;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = ReactDOMClient.createRoot(container);
    log = [];
  });

  afterEach(() => {
    document.body.removeChild(container);
  });

  const find = id => container.querySelector('#' + id);

  // `root` has the other one already.
  function replaceContainer() {
    document.body.removeChild(container);
    container = document.createElement('div');
    document.body.appendChild(container);
  }

  function typeText(node, value) {
    // Like a person, so without the setter that React follows.
    Object.getOwnPropertyDescriptor(
      node.constructor.prototype,
      'value',
    ).set.call(node, value);
    node.dispatchEvent(new Event('input', {bubbles: true}));
  }

  function readFields() {
    return {
      text: find('text').value,
      number: find('number').value,
      checkbox: find('checkbox').checked,
      radio: ['a', 'b', 'c'].filter(it => find('radio-' + it).checked).join(),
      select: find('select').value,
      multiple: Array.from(find('multiple').selectedOptions, it => it.value),
    };
  }

  function Fields() {
    const [text, setText] = React.useState('');
    const [number, setNumber] = React.useState('');
    const [checked, setChecked] = React.useState(false);
    const [radio, setRadio] = React.useState('a');
    const [select, setSelect] = React.useState('a');
    const [multiple, setMultiple] = React.useState(['a']);
    return (
      <>
        <input id="text" value={text} onChange={e => setText(e.target.value)} />
        <input
          id="number"
          type="number"
          value={number}
          onChange={e => setNumber(e.target.value)}
        />
        <input
          id="checkbox"
          type="checkbox"
          checked={checked}
          onChange={e => {
            log.push('checkbox ' + e.target.checked);
            setChecked(e.target.checked);
          }}
        />
        {['a', 'b', 'c'].map(option => (
          <input
            key={option}
            id={'radio-' + option}
            type="radio"
            name="radio"
            checked={radio === option}
            onChange={() => setRadio(option)}
          />
        ))}
        <select
          id="select"
          value={select}
          onChange={e => setSelect(e.target.value)}>
          <option>a</option>
          <option>b</option>
          <option>c</option>
        </select>
        <select
          id="multiple"
          multiple={true}
          value={multiple}
          onChange={e =>
            setMultiple(Array.from(e.target.selectedOptions, it => it.value))
          }>
          <option>a</option>
          <option>b</option>
          <option>c</option>
        </select>
      </>
    );
  }

  async function fillFields() {
    await act(() => typeText(find('text'), 'hi'));
    await act(() => typeText(find('number'), '12'));
    await act(() => find('checkbox').click());
    await act(() => find('radio-b').click());
    await act(() => {
      find('select').value = 'b';
      find('select').dispatchEvent(new Event('change', {bubbles: true}));
    });
    await act(() => {
      const multiple = find('multiple');
      multiple.options[0].selected = false;
      multiple.options[1].selected = true;
      multiple.options[2].selected = true;
      multiple.dispatchEvent(new Event('change', {bubbles: true}));
    });
    expect(readFields()).toEqual(filledFields);
  }
  const filledFields = {
    text: 'hi',
    number: '12',
    checkbox: true,
    radio: 'b',
    select: 'b',
    multiple: ['b', 'c'],
  };

  // Regression tests for #31695 and #30580
  it('keeps controlled fields when an action resets the form', async () => {
    await act(() =>
      root.render(
        <form action={async () => log.push('action')}>
          <Fields />
          <button id="submit" />
        </form>,
      ),
    );
    await fillFields();
    log = [];
    await act(() => find('submit').click());
    expect(log).toEqual(['action']);
    expect(readFields()).toEqual(filledFields);

    // The next change is still noticed.
    log = [];
    await act(() => find('checkbox').click());
    expect(log).toEqual(['checkbox false']);
    expect(find('checkbox').checked).toBe(false);
  });

  it('keeps controlled fields when a person or code resets the form', async () => {
    const form = React.createRef();
    await act(() =>
      root.render(
        <form ref={form}>
          <Fields />
          <button id="reset" type="reset" />
          <button
            id="handler"
            type="button"
            onClick={() => form.current.reset()}
          />
        </form>,
      ),
    );
    await fillFields();
    await act(() => find('reset').click());
    expect(readFields()).toEqual(filledFields);
    await act(() => find('handler').click());
    expect(readFields()).toEqual(filledFields);
    form.current.reset();
    expect(readFields()).toEqual(filledFields);
  });

  it('keeps the state that was set in onReset', async () => {
    function App() {
      const [checked, setChecked] = React.useState(true);
      const [value, setValue] = React.useState('b');
      return (
        <form
          onReset={() => {
            setChecked(false);
            setValue('c');
          }}>
          <input
            id="checkbox"
            type="checkbox"
            checked={checked}
            readOnly={true}
          />
          <select id="select" value={value} onChange={() => {}}>
            <option>a</option>
            <option>b</option>
            <option>c</option>
          </select>
          <button id="reset" type="reset" />
        </form>
      );
    }
    await act(() => root.render(<App />));
    await act(() => find('reset').click());
    expect(find('checkbox').checked).toBe(false);
    expect(find('select').value).toBe('c');
  });

  // Regression test for #19078
  it('calls onChange for the first change after a reset', async () => {
    let preventReset = false;
    await act(() =>
      root.render(
        <form
          onReset={e => {
            if (preventReset) {
              e.preventDefault();
            }
          }}>
          <input
            id="checkbox"
            type="checkbox"
            onChange={e => log.push(e.target.checked)}
          />
          <input id="text" onChange={e => log.push(e.target.value)} />
          <button id="reset" type="reset" />
        </form>,
      ),
    );
    const change = async () => {
      log = [];
      await act(() => find('checkbox').click());
      await act(() => typeText(find('text'), 'a'));
      return log;
    };
    expect(await change()).toEqual([true, 'a']);
    await act(() => find('reset').click());
    expect(find('checkbox').checked).toBe(false);
    expect(find('text').value).toBe('');
    expect(await change()).toEqual([true, 'a']);

    // Nothing changes if the reset is prevented.
    preventReset = true;
    await act(() => find('reset').click());
    expect(find('checkbox').checked).toBe(true);
    expect(await change()).toEqual([false]);
  });

  // Regression tests for #13424, #21094 and #25282
  it('does not lose a change if another listener updates the state first', async () => {
    let setCount;
    function App() {
      const [count, _setCount] = React.useState(0);
      setCount = _setCount;
      return (
        <div id="parent" data-count={count}>
          <Fields />
          <textarea
            id="textarea"
            value=""
            onChange={e => log.push('textarea ' + e.target.value)}
          />
        </div>
      );
    }
    await act(() => root.render(<App />));
    const update = () => ReactDOM.flushSync(() => setCount(n => n + 1));
    ['click', 'input', 'change'].forEach(type => {
      container.addEventListener(type, update, true);
      find('parent').addEventListener(type, update);
    });
    await fillFields();
    log = [];
    await act(() => typeText(find('textarea'), 'x'));
    expect(log).toEqual(['textarea x']);
    // It's controlled to be empty.
    expect(find('textarea').value).toBe('');
  });

  it('does not lose a change of a select if onInput updates the state', async () => {
    function App() {
      const [, setCount] = React.useState(0);
      return (
        <div onInput={() => ReactDOM.flushSync(() => setCount(n => n + 1))}>
          <Fields />
        </div>
      );
    }
    await act(() => root.render(<App />));
    const select = find('select');
    await act(() => {
      select.value = 'b';
      select.dispatchEvent(new Event('input', {bubbles: true}));
    });
    await act(() => select.dispatchEvent(new Event('change', {bubbles: true})));
    expect(select.value).toBe('b');
  });

  // https://github.com/react/react/issues/31358
  it('does not lose a change if a parent renders before onChange is called', async () => {
    function App() {
      const [count, setCount] = React.useState(0);
      const update = () => ReactDOM.flushSync(() => setCount(n => n + 1));
      return (
        <div
          id="parent"
          data-count={count}
          onClick={update}
          onClickCapture={update}
          onInput={update}
          onInputCapture={update}>
          <Fields />
        </div>
      );
    }
    await act(() => root.render(<App />));
    await fillFields();
    expect(readFields()).toEqual({
      text: 'hi',
      number: '12',
      checkbox: true,
      radio: 'b',
      select: 'b',
      multiple: ['b', 'c'],
    });
    expect(log).toEqual(['checkbox true']);
    expect(find('parent').dataset.count).not.toBe('0');
    await act(() => find('checkbox').click());
    expect(log).toEqual(['checkbox true', 'checkbox false']);
    expect(readFields().checkbox).toBe(false);
  });

  it('writes the state that was set for a change right away', async () => {
    function App() {
      const [value, setValue] = React.useState('a');
      const [checked, setChecked] = React.useState('a');
      return (
        <>
          <select
            id="select"
            value={value}
            onChange={e => {
              ReactDOM.flushSync(() => setValue('c'));
              log.push(e.target.value);
            }}>
            <option>a</option>
            <option>b</option>
            <option>c</option>
          </select>
          {['a', 'b', 'c'].map(option => (
            <input
              key={option}
              id={'radio-' + option}
              type="radio"
              name="radio"
              checked={checked === option}
              onChange={() => {
                ReactDOM.flushSync(() => setChecked('c'));
                log.push(find('radio-c').checked);
              }}
            />
          ))}
        </>
      );
    }
    await act(() => root.render(<App />));
    await act(() => {
      find('select').value = 'b';
      find('select').dispatchEvent(new Event('change', {bubbles: true}));
    });
    await act(() => find('radio-b').click());
    expect(log).toEqual(['c', true]);
  });

  // Regression test for #38163
  it('restores radio buttons if their type is in uppercase', async () => {
    await act(() =>
      root.render(
        <>
          <input id="a" type="RADIO" name="r" checked={true} readOnly={true} />
          <input id="b" type="RADIO" name="r" checked={false} readOnly={true} />
        </>,
      ),
    );
    await act(() => find('b').click());
    expect(find('a').checked).toBe(true);
    expect(find('b').checked).toBe(false);
  });

  // Regression test for #36229
  it('does not touch fields that did not change', async () => {
    const fields = n => (
      <div>
        <input data-n={n} name="a" value="x" readOnly={true} />
        <input data-n={n} type="text" name="b" defaultValue="x" />
        <input data-n={n} type="number" value={1} readOnly={true} />
        <input data-n={n} type="checkbox" name="d" defaultChecked={true} />
        <textarea data-n={n} value="x" readOnly={true} />
        <textarea data-n={n} defaultValue="x" />
      </div>
    );
    await act(() => root.render(fields(1)));
    const observer = new MutationObserver(records => {
      records.forEach(it => log.push(it.attributeName));
    });
    observer.observe(container, {
      attributes: true,
      childList: true,
      characterData: true,
      subtree: true,
    });
    await act(() => root.render(fields(2)));
    observer.disconnect();
    expect(log).toEqual(Array(6).fill('data-n'));
  });

  // Regression test for #11877
  it('does not write NaN over an unfinished number', async () => {
    const render = value =>
      act(() =>
        root.render(
          <input id="n" type="number" value={value} readOnly={true} />,
        ),
      );
    await render(1);
    const node = find('n');
    const write = jest.fn();
    const {get, set} = Object.getOwnPropertyDescriptor(
      node.constructor.prototype,
      'value',
    );
    // Unfinished text like "1." has no value.
    set.call(node, '');
    Object.defineProperty(node, 'value', {
      configurable: true,
      get,
      set(value) {
        write(value);
        set.call(this, value);
      },
    });
    await render(NaN);
    assertConsoleErrorDev([
      'Received NaN for the `value` attribute. If this is expected, cast the ' +
        'value to a string.\n' +
        '    in input (at **)',
    ]);
    expect(write).not.toHaveBeenCalled();
    await render(2);
    expect(node.value).toBe('2');
    await render(NaN);
    expect(node.value).toBe('');
  });

  // Regression test for #6951
  it('does not lose a change of a select if focusing it updates the state', async () => {
    function App() {
      const [value, setValue] = React.useState(['a']);
      const [focused, setFocused] = React.useState(0);
      return (
        <select
          id="select"
          multiple={true}
          value={focused === 2 ? ['a'] : [...value]}
          onFocus={() => ReactDOM.flushSync(() => setFocused(n => n + 1))}
          onChange={e =>
            setValue(Array.from(e.target.selectedOptions, it => it.value))
          }>
          <option>a</option>
          <option>b</option>
        </select>
      );
    }
    await act(() => root.render(<App />));
    const select = find('select');
    // Firefox selects the option before the focus event.
    await act(() => {
      select.value = 'b';
      select.dispatchEvent(new Event('focusin', {bubbles: true}));
    });
    await act(() => select.dispatchEvent(new Event('change', {bubbles: true})));
    expect(select.value).toBe('b');

    // If the event does change the value, it's written.
    await act(() =>
      select.dispatchEvent(new Event('focusin', {bubbles: true})),
    );
    expect(select.value).toBe('a');
  });

  it('keeps all changes from before hydration if the fields share a component', async () => {
    let state;
    function App() {
      const [values, setValues] = React.useState({
        text: '',
        textarea: '',
        checkbox: false,
        radio: 'a',
        select: 'a',
      });
      state = values;
      const change = (name, value) =>
        setValues(previous => ({...previous, [name]: value}));
      return (
        <>
          <input
            id="text"
            value={values.text}
            onChange={e => change('text', e.target.value)}
          />
          <textarea
            id="textarea"
            value={values.textarea}
            onChange={e => change('textarea', e.target.value)}
          />
          <input
            id="checkbox"
            type="checkbox"
            checked={values.checkbox}
            onChange={e => change('checkbox', e.target.checked)}
          />
          {['a', 'b'].map(option => (
            <input
              key={option}
              id={'radio-' + option}
              type="radio"
              name="radio"
              checked={values.radio === option}
              onChange={() => change('radio', option)}
            />
          ))}
          <select
            id="select"
            value={values.select}
            onChange={e => change('select', e.target.value)}>
            <option>a</option>
            <option>b</option>
          </select>
        </>
      );
    }
    const changed = {
      text: 'hi',
      textarea: 'hey',
      checkbox: true,
      radio: 'b',
      select: 'b',
    };
    await act(() => root.unmount());
    container.innerHTML = ReactDOMServer.renderToString(<App />);
    find('text').value = 'hi';
    find('textarea').value = 'hey';
    find('checkbox').checked = true;
    find('radio-b').checked = true;
    find('select').value = 'b';

    await act(() => {
      root = ReactDOMClient.hydrateRoot(container, <App />);
    });
    jest.runAllTimers();
    expect(state).toEqual(changed);
    expect({
      text: find('text').value,
      textarea: find('textarea').value,
      checkbox: find('checkbox').checked,
      radio: find('radio-b').checked ? 'b' : 'a',
      select: find('select').value,
    }).toEqual(changed);
  });

  it.each(['input', 'checkbox', 'textarea', 'select'])(
    'keeps a change of a %s from before hydration if another field sets its state',
    async kind => {
      function App() {
        const [text, setText] = React.useState('');
        const [value, setValue] = React.useState('');
        const onChange = event => {
          const {checked, value: newValue} = event.target;
          log.push(kind === 'checkbox' ? checked : newValue);
          setValue(kind === 'checkbox' ? String(checked) : newValue);
        };
        return (
          <>
            <input
              id="first"
              value={text}
              onChange={event => {
                setText(event.target.value);
                setValue(kind === 'checkbox' ? '' : 'from first');
              }}
            />
            {kind === 'input' ? (
              <input id="second" value={value} onChange={onChange} />
            ) : kind === 'checkbox' ? (
              <input
                id="second"
                type="checkbox"
                checked={value === 'true'}
                title={text}
                onChange={onChange}
              />
            ) : kind === 'textarea' ? (
              <textarea id="second" value={value} onChange={onChange} />
            ) : (
              <select id="second" value={value} onChange={onChange}>
                <option value="" />
                <option>from first</option>
                <option>two</option>
              </select>
            )}
          </>
        );
      }
      await act(() => root.unmount());
      container.innerHTML = ReactDOMServer.renderToString(<App />);
      find('first').value = 'one';
      if (kind === 'checkbox') {
        find('second').checked = true;
      } else {
        find('second').value = 'two';
      }
      await act(() => {
        root = ReactDOMClient.hydrateRoot(container, <App />);
      });
      jest.runAllTimers();
      const expected = kind === 'checkbox' ? true : 'two';
      expect(log).toEqual([expected]);
      expect(find('first').value).toBe('one');
      expect(find('second')[kind === 'checkbox' ? 'checked' : 'value']).toBe(
        expected,
      );
    },
  );

  it.each(['in another form', 'removed', 'disabled', 'not reaching React'])(
    'writes a field that waited for a change from before hydration that is %s',
    async kind => {
      let setOther;
      function App() {
        const [text, setText] = React.useState('');
        const [other, _setOther] = React.useState('a');
        setOther = _setOther;
        const changed = text !== '';
        const onChange = () => {};
        return (
          <>
            <input
              id="text"
              value={text}
              onChange={e => setText(e.target.value)}
            />
            <form>
              <input
                id="a"
                type="radio"
                name="radio"
                checked={other === 'a'}
                onChange={onChange}
              />
              {kind === 'removed' && changed ? null : (
                <input
                  id="b"
                  type="radio"
                  name="radio"
                  disabled={kind === 'disabled' && changed}
                  checked={other === 'b'}
                  onChange={onChange}
                />
              )}
            </form>
            <form>
              <input
                id="c"
                type="radio"
                name="radio"
                checked={!changed}
                onChange={onChange}
              />
              <input
                id="d"
                type="radio"
                name="radio"
                checked={changed}
                onChange={onChange}
              />
            </form>
          </>
        );
      }
      await act(() => root.unmount());
      container.innerHTML = ReactDOMServer.renderToString(<App />);
      find('text').value = 'hi';
      find('b').checked = true;
      if (kind === 'not reaching React') {
        find('b').addEventListener('click', e => e.stopPropagation());
      }
      await act(() => {
        root = ReactDOMClient.hydrateRoot(container, <App />);
      });
      expect(find('text').value).toBe('hi');
      expect(find('a').checked).toBe(true);
      expect(find('c').checked).toBe(false);
      expect(find('d').checked).toBe(true);
      // Nothing waits anymore.
      if (kind !== 'removed') {
        await act(() => setOther('b'));
        expect(find('b').checked).toBe(true);
      }
    },
  );

  it('shows the state if another listener stops the event', async () => {
    function App() {
      const [value, setValue] = React.useState('');
      const [count, setCount] = React.useState(0);
      const ref = React.useRef(null);
      React.useEffect(() => {
        ref.current.addEventListener('input', event => {
          event.stopPropagation();
          ReactDOM.flushSync(() => {
            if (event.target.value === 'reject') {
              setCount(n => n + 1);
            } else {
              setValue(event.target.value.toUpperCase());
            }
          });
          log.push(event.target.value);
        });
      }, []);
      return (
        <input
          id="text"
          ref={ref}
          value={value}
          data-count={count}
          onChange={() => log.push('onChange')}
        />
      );
    }
    await act(() => root.render(<App />));
    const node = find('text');
    await act(() => typeText(node, 'a'));
    expect(log).toEqual(['A']);
    expect(node.value).toBe('A');
    await act(() => typeText(node, 'reject'));
    jest.runAllTimers();
    expect(node.value).toBe('A');
    expect(log).not.toContain('onChange');
  });

  it('keeps controlled fields if one has the name "elements"', async () => {
    await act(() =>
      root.render(
        <form id="form">
          <input id="elements" name="elements" />
          <Fields />
          <button id="reset" type="reset" />
        </form>,
      ),
    );
    // JSDOM doesn't do this by itself.
    Object.defineProperty(find('form'), 'elements', {value: find('elements')});
    await fillFields();
    await act(() => find('reset').click());
    expect(readFields()).toEqual(filledFields);
  });

  // Regression tests for #9023 and #27128
  it('follows the state if a click is prevented', async () => {
    let setLater = null;
    function App() {
      const [checked, setChecked] = React.useState(false);
      return (
        <>
          <input
            id="controlled"
            type="checkbox"
            checked={checked}
            onClick={e => {
              e.preventDefault();
              if (setLater !== null) {
                setChecked(setLater);
              }
            }}
            onChange={() => log.push('controlled')}
          />
          <input
            id="uncontrolled"
            type="checkbox"
            onClick={e => {
              if (setLater === null) {
                e.preventDefault();
              }
            }}
            onChange={() => log.push('uncontrolled')}
          />
        </>
      );
    }
    await act(() => root.render(<App />));
    const click = async id => {
      await act(() => find(id).click());
      jest.runAllTimers();
      return find(id).checked;
    };
    jest.useFakeTimers();
    expect(await click('controlled')).toBe(false);
    expect(await click('uncontrolled')).toBe(false);
    expect(log).toEqual([]);

    setLater = true;
    expect(await click('controlled')).toBe(true);
    expect(await click('uncontrolled')).toBe(true);
    setLater = false;
    expect(await click('controlled')).toBe(false);
    expect(log).toEqual(['uncontrolled']);
  });

  // Regression tests for #20065. Each browser ends a composition in another order.
  it.each(['like Chromium', 'like Firefox', 'without the end reaching React'])(
    'does not write to a field while text is composed, %s',
    async kind => {
      let setLater;
      function App() {
        const [value, setValue] = React.useState('');
        setLater = setValue;
        return (
          <div id="parent">
            <input
              id="text"
              value={value}
              onChange={e => {
                log.push(e.target.value);
                setValue(e.target.value.toUpperCase());
              }}
            />
          </div>
        );
      }
      await act(() => root.render(<App />));
      const node = find('text');
      const {get, set} = Object.getOwnPropertyDescriptor(
        node.constructor.prototype,
        'value',
      );
      const writes = [];
      const {set: trackedSet} = Object.getOwnPropertyDescriptor(node, 'value');
      Object.defineProperty(node, 'value', {
        configurable: true,
        get,
        set(value) {
          writes.push(value);
          trackedSet.call(this, value);
        },
      });
      const dispatch = event => act(() => void node.dispatchEvent(event));
      const input = (value, isComposing) => {
        set.call(node, value);
        return dispatch(new InputEvent('input', {bubbles: true, isComposing}));
      };
      const composition = type =>
        dispatch(new CompositionEvent('composition' + type, {bubbles: true}));
      if (kind === 'without the end reaching React') {
        find('parent').addEventListener('compositionend', e =>
          e.stopPropagation(),
        );
      }

      node.focus();
      await composition('start');
      await input('n', true);
      await input('ni', true);
      // Not in an event of the field.
      await act(() => setLater('OTHER'));
      expect(node.value).toBe('ni');
      if (kind === 'like Firefox') {
        set.call(node, 'nihon');
        // There's nothing between these two.
        await act(() => {
          node.dispatchEvent(
            new CompositionEvent('compositionend', {bubbles: true}),
          );
          expect(node.value).toBe('nihon');
          node.dispatchEvent(new InputEvent('input', {bubbles: true}));
        });
      } else {
        await input('nihon', true);
        expect(writes).toEqual([]);
        await composition('end');
      }
      expect(log).toEqual(['n', 'ni', 'nihon']);
      expect(writes).toEqual(['NIHON']);
      expect(node.value).toBe('NIHON');

      // After that, everything is written right away again.
      await input('NIHONa', false);
      expect(node.value).toBe('NIHONA');
    },
  );

  it('writes to a field again if it was removed while text was composed', async () => {
    const render = value =>
      act(() =>
        root.render(
          <div id="parent">
            <input id="text" value={value} readOnly={true} />
          </div>,
        ),
      );
    await render('a');
    const node = find('text');
    node.focus();
    node.dispatchEvent(
      new CompositionEvent('compositionstart', {bubbles: true}),
    );
    await render('b');
    expect(node.value).toBe('a');
    // Firefox and Safari don't fire blur for this.
    node.addEventListener('blur', e => e.stopImmediatePropagation(), true);
    const parent = find('parent');
    parent.removeChild(node);
    parent.appendChild(node);
    await render('c');
    expect(node.value).toBe('c');
  });

  it('writes to a field again if a composition ends without an event', async () => {
    const render = value =>
      act(() =>
        root.render(<textarea id="text" value={value} readOnly={true} />),
      );
    await render('a');
    const node = find('text');
    node.focus();
    node.dispatchEvent(
      new CompositionEvent('compositionstart', {bubbles: true}),
    );
    await render('b');
    expect(node.value).toBe('a');
    node.dispatchEvent(new Event('blur'));
    expect(node.value).toBe('b');
  });

  it.each(['input', 'textarea'])(
    'clears the %s after its text was sent while it was composed',
    async Tag => {
      function App() {
        const [value, setValue] = React.useState('');
        return (
          <>
            <Tag
              id="text"
              value={value}
              onChange={e => setValue(e.target.value)}
            />
            <button id="send" onClick={() => setValue('')} />
          </>
        );
      }
      await act(() => root.render(<App />));
      const node = find('text');
      node.focus();
      node.dispatchEvent(
        new CompositionEvent('compositionstart', {bubbles: true}),
      );
      const {set} = Object.getOwnPropertyDescriptor(
        node.constructor.prototype,
        'value',
      );
      set.call(node, 'hey');
      await act(
        () =>
          void node.dispatchEvent(
            new InputEvent('input', {bubbles: true, isComposing: true}),
          ),
      );
      // The button doesn't take the focus.
      await act(() => find('send').click());
      expect(node.value).toBe('');
    },
  );

  it.each(['a script', 'a reset'])(
    'writes to a field again after %s ended the composition',
    async how => {
      let setValue;
      function App() {
        const [value, _setValue] = React.useState('');
        setValue = _setValue;
        return (
          <form id="form">
            <input id="text" value={value} onChange={() => {}} />
          </form>
        );
      }
      await act(() => root.render(<App />));
      const node = find('text');
      node.focus();
      node.dispatchEvent(
        new CompositionEvent('compositionstart', {bubbles: true}),
      );
      Object.getOwnPropertyDescriptor(
        node.constructor.prototype,
        'value',
      ).set.call(node, 'hey');
      await act(() => setValue('other'));
      expect(node.value).toBe('hey');
      // Chromium has no event for this.
      await act(() => {
        if (how === 'a script') {
          node.value = '';
        } else {
          find('form').reset();
        }
      });
      await act(() => setValue('new'));
      expect(node.value).toBe('new');
    },
  );

  // Regression test for #21801
  it('updates the state if the browser restores fields after React rendered', async () => {
    await act(() =>
      root.render(
        <>
          <Fields />
          <input
            id="uncontrolled"
            onChange={e => log.push('uncontrolled ' + e.target.value)}
          />
        </>,
      ),
    );
    const restore = (node, name, value) =>
      Object.getOwnPropertyDescriptor(
        node.constructor.prototype,
        name,
      ).set.call(node, value);
    restore(find('text'), 'value', 'hi');
    restore(find('number'), 'value', '12');
    restore(find('checkbox'), 'checked', true);
    restore(find('radio-b'), 'checked', true);
    restore(find('uncontrolled'), 'value', 'x');
    find('select').value = 'b';
    find('multiple').options[0].selected = false;
    find('multiple').options[1].selected = true;
    find('multiple').options[2].selected = true;

    const show = () =>
      act(() => {
        window.dispatchEvent(new Event('pageshow'));
      });
    await show();
    expect(log).toEqual(['checkbox true', 'uncontrolled x']);
    expect(readFields()).toEqual(filledFields);
    // It's in the state too, so it stays.
    await act(() =>
      root.render(
        <>
          <Fields />
          <input id="uncontrolled" />
        </>,
      ),
    );
    expect(readFields()).toEqual(filledFields);
    log = [];
    await show();
    expect(log).toEqual([]);
  });

  it('restores a field again if the app rejects what the browser restored', async () => {
    let setDialog;
    function App() {
      const [dialog, _setDialog] = React.useState(null);
      setDialog = _setDialog;
      const reject = e => log.push(e.target.id + ' ' + e.target.value);
      return (
        <>
          <input id="text" value="state" onChange={reject} />
          <select id="select" value="a" onChange={reject}>
            <option>a</option>
            <option>b</option>
          </select>
          {['a', 'b'].map(option => (
            <input
              key={option}
              id={'radio-' + option}
              type="radio"
              name="radio"
              value={option}
              checked={option === 'a'}
              onChange={reject}
            />
          ))}
          {dialog &&
            ReactDOM.createPortal(
              <textarea id="portal" value="state" onChange={reject} />,
              dialog,
            )}
        </>
      );
    }
    await act(() => root.render(<App />));
    const dialog = document.createElement('div');
    document.body.appendChild(dialog);
    await act(() => setDialog(dialog));

    const restore = (node, name, value) =>
      Object.getOwnPropertyDescriptor(
        node.constructor.prototype,
        name,
      ).set.call(node, value);
    const portal = dialog.firstChild;
    restore(find('text'), 'value', 'hi');
    restore(find('radio-b'), 'checked', true);
    restore(portal, 'value', 'hey');
    find('select').value = 'b';
    const show = () =>
      act(() => {
        window.dispatchEvent(new Event('pageshow'));
      });
    await show();
    // Each once. In which order depends on jsdom.
    expect(log.sort()).toEqual([
      'portal hey',
      'radio-b b',
      'select b',
      'text hi',
    ]);
    expect(find('text').value).toBe('state');
    expect(find('select').value).toBe('a');
    expect(find('radio-a').checked).toBe(true);
    expect(portal.value).toBe('state');

    log = [];
    await show();
    expect(log).toEqual([]);
    document.body.removeChild(dialog);
  });

  it('does not call onChange for what the browser made of a value', async () => {
    let setIsUpdated;
    function App() {
      const [isUpdated, _setIsUpdated] = React.useState(false);
      setIsUpdated = _setIsUpdated;
      const change = e => log.push(e.target.id);
      return (
        <>
          <input
            id="range"
            type="range"
            max={100}
            value={isUpdated ? 150 : 50}
            onChange={change}
          />
          <textarea
            id="textarea"
            value={isUpdated ? 'one\r\ntwo' : 'one'}
            onChange={change}
          />
        </>
      );
    }
    await act(() => root.render(<App />));
    await act(() => setIsUpdated(true));
    expect(find('range').value).toBe('100');
    expect(find('textarea').value).toBe('one\ntwo');
    // The page has loaded, and nobody changed anything.
    await act(() => {
      window.dispatchEvent(new Event('pageshow'));
    });
    expect(log).toEqual([]);
  });

  it('shows the value of the props if the HTML has another one', async () => {
    const App = ({value}) => (
      <>
        <input
          id="text"
          value={value}
          onChange={e => log.push(e.target.value)}
        />
        <input id="hidden" type="hidden" value={value} />
        <input id="uncontrolled" defaultValue={value} />
        <input id="checkbox" type="checkbox" value={value} />
        <textarea id="textarea" value={value} onChange={() => {}} />
        <textarea id="uncontrolled-textarea" defaultValue={value} />
      </>
    );
    replaceContainer();
    container.innerHTML = ReactDOMServer.renderToString(<App value="server" />);
    await act(() => {
      ReactDOMClient.hydrateRoot(container, <App value="client" />);
    });
    expect(
      Array.from(container.children, field => [field.id, field.value]),
    ).toEqual([
      ['text', 'client'],
      ['hidden', 'client'],
      ['uncontrolled', 'client'],
      ['checkbox', 'client'],
      ['textarea', 'client'],
      ['uncontrolled-textarea', 'client'],
    ]);
    expect(find('hidden').getAttribute('value')).toBe('client');

    // Nobody changed anything yet, and what was in the HTML is a change now.
    expect(log).toEqual([]);
    await act(() => typeText(find('text'), 'server'));
    expect(log).toEqual(['server']);
    expect(find('text').value).toBe('client');
  });

  it('resets a checkbox to the props if the HTML has something else', async () => {
    const App = ({checked}) => (
      <form>
        <input
          id="checkbox"
          type="checkbox"
          defaultChecked={checked}
          suppressHydrationWarning={true}
        />
      </form>
    );
    replaceContainer();
    container.innerHTML = ReactDOMServer.renderToString(
      <App checked={false} />,
    );
    await act(() => {
      ReactDOMClient.hydrateRoot(container, <App checked={true} />);
    });
    await act(() => container.firstChild.reset());
    expect(find('checkbox').checked).toBe(true);
  });

  it('calls the reset function of a form if a library replaced it', async () => {
    const form = React.createRef();
    await act(() =>
      root.render(
        <form ref={form} action={() => {}}>
          <input id="text" />
        </form>,
      ),
    );
    const {reset} = form.current;
    form.current.reset = function () {
      log.push('reset');
      reset.call(this);
    };
    find('text').value = 'typed';
    await act(() => form.current.requestSubmit());
    expect(log).toEqual(['reset']);
    expect(find('text').value).toBe('');
  });

  // https://github.com/react/react/issues/26998
  it.each(['input', 'textarea'])(
    'calls onChange if the %s shows a default that changed',
    async Type => {
      const onChange = event => log.push(event.target.value);
      const render = defaultValue =>
        act(() =>
          root.render(
            <Type id="field" defaultValue={defaultValue} onChange={onChange} />,
          ),
        );
      await render('');
      await render('new');
      expect(find('field').value).toBe('new');
      await act(() => typeText(find('field'), ''));
      expect(log).toEqual(['']);
      // Now it doesn't show the default anymore.
      await render('newer');
      expect(find('field').value).toBe('');
      await act(() => typeText(find('field'), 'x'));
      expect(log).toEqual(['', 'x']);
    },
  );

  // https://github.com/react/react/issues/29036
  it('calls onChange if another listener changes the value first', async () => {
    function App() {
      const [value, setValue] = React.useState('');
      return (
        <input
          id="field"
          value={value}
          onChange={event => {
            log.push(event.target.value);
            setValue(event.target.value);
          }}
        />
      );
    }
    await act(() => root.render(<App />));
    const node = find('field');
    node.addEventListener('input', () => {
      node.value = node.value.replace(/\D/g, '');
      // This is the second change of the same event.
      node.value = node.value && '+' + node.value;
    });
    await act(() => typeText(node, '1'));
    expect(log).toEqual(['+1']);
    expect(node.value).toBe('+1');
    // The listener undoes this, so nothing changed.
    await act(() => typeText(node, '+1a'));
    expect(log).toEqual(['+1']);
    await act(() => node.dispatchEvent(new Event('change', {bubbles: true})));
    expect(log).toEqual(['+1']);
    await act(() => typeText(node, '+12'));
    expect(log).toEqual(['+1', '+12']);
  });

  it('does not call onChange if a script sets a value and dispatches an event', async () => {
    await act(() =>
      root.render(<input id="field" onChange={() => log.push('change')} />),
    );
    await act(() => {
      find('field').value = 'a';
      find('field').dispatchEvent(new Event('input', {bubbles: true}));
    });
    expect(log).toEqual([]);
  });

  it.each(['an action', 'a button', 'a script'])(
    'keeps what is in an <output> if %s resets the form',
    async how => {
      let setCount;
      function App() {
        const [count, _setCount] = React.useState(0);
        setCount = _setCount;
        return (
          <form id="form" action={how === 'an action' ? () => {} : undefined}>
            <output id="output" form="form">
              {count % 2 === 0 ? <b>even</b> : null}
              {count}/{10}
            </output>
            <output id="text">{'text ' + count}</output>
            <button
              id="button"
              type={how === 'an action' ? 'submit' : 'reset'}
            />
          </form>
        );
      }
      await act(() => root.render(<App />));
      const output = find('output');
      const nodes = Array.from(output.childNodes);
      for (let i = 1; i < 4; i++) {
        await act(() =>
          how === 'a script' ? find('form').reset() : find('button').click(),
        );
        if (how !== 'an action') {
          jest.runAllTimers();
        }
        expect(output.outerHTML).toContain('form="form"');
        await act(() => setCount(i));
        expect(output.textContent).toBe(
          (i % 2 === 0 ? 'even' : '') + i + '/10',
        );
        expect(find('text').textContent).toBe('text ' + i);
        expect(output.lastChild).toBe(nodes[3]);
      }
    },
  );

  it('keeps the text of a component in an <output> if the form is reset', async () => {
    function Text({value}) {
      return value;
    }
    const render = value =>
      root.render(
        <form id="form">
          <output id="output">
            <Text value={value} />
          </output>
        </form>,
      );
    await act(() => render('first'));
    const text = find('output').firstChild;
    find('form').reset();
    jest.runAllTimers();
    await act(() => render('second'));
    expect(find('output').firstChild).toBe(text);
    expect(find('output').textContent).toBe('second');
  });

  it('finds an <output> in the form while onReset is called', async () => {
    await act(() =>
      root.render(
        <form
          id="form"
          onReset={event => log.push(event.target.elements.sum.textContent)}>
          <output name="sum">
            {1} + {2}
          </output>
        </form>,
      ),
    );
    find('form').reset();
    expect(log).toEqual(['1 + 2']);
    jest.runAllTimers();
    expect(find('form').elements.sum.outerHTML).toBe(
      '<output name="sum">1 + 2</output>',
    );
  });
});

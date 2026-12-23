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
  it.each(['an action', 'a person', 'a script'])(
    'keeps the defaults of controlled fields if %s resets the form',
    async how => {
      let setState;
      function App() {
        const [state, _setState] = React.useState('a');
        setState = _setState;
        const onChange = () => {};
        return (
          <form action={() => {}}>
            <input
              id="box"
              type="checkbox"
              checked={state === 'b'}
              onChange={onChange}
            />
            <input
              id="radio-a"
              type="radio"
              name="radio"
              checked={state === 'a'}
              onChange={onChange}
            />
            <input
              id="radio-b"
              type="radio"
              name="radio"
              checked={state === 'b'}
              onChange={onChange}
            />
            <select id="select" value={state} onChange={onChange}>
              <option>a</option>
              <option>b</option>
            </select>
            <select
              id="multiple"
              multiple={true}
              value={['c', state]}
              onChange={onChange}>
              <option>a</option>
              <option>b</option>
              <option>c</option>
            </select>
            <button id="submit" />
            <button id="reset" type="reset" />
          </form>
        );
      }
      await act(() => root.render(<App />));
      const form = container.firstChild;
      const getDefaults = () => [
        ...Array.from(form.querySelectorAll('input'), it => it.defaultChecked),
        ...Array.from(
          form.querySelectorAll('option'),
          it => it.defaultSelected,
        ),
      ];
      const getState = () => [
        ...Array.from(form.querySelectorAll('input'), it => it.checked),
        find('select').value,
        Array.from(find('multiple').selectedOptions, it => it.value).join(),
      ];
      const stateA = [false, true, false, 'a', 'a,c'];
      const stateB = [true, false, true, 'b', 'b,c'];
      const defaults = getDefaults();
      expect(getState()).toEqual(stateA);
      const states = ['b', 'a', 'b'];
      for (let i = 0; i < states.length; i++) {
        const next = states[i];
        const expected = next === 'a' ? stateA : stateB;
        await act(() => setState(next));
        await act(() => {
          if (how === 'a script') {
            form.reset();
          } else {
            find(how === 'an action' ? 'submit' : 'reset').click();
          }
          expect(getState()).toEqual(expected);
        });
        // The browser doesn't tell when it's done.
        jest.runAllTimers();
        expect(getState()).toEqual(expected);
        expect(getDefaults()).toEqual(defaults);
      }
    },
  );

  it('keeps the state of a radio button that was added later if its form is reset', async () => {
    const Radio = ({id, checked}) => (
      <input
        id={id}
        type="radio"
        name="radio"
        checked={checked}
        onChange={() => {}}
      />
    );
    await act(() =>
      root.render(
        <form>
          <Radio id="first" checked={true} />
        </form>,
      ),
    );
    await act(() =>
      root.render(
        <form>
          <Radio id="first" checked={false} />
          <Radio id="added" checked={true} />
        </form>,
      ),
    );
    // Each of them was checked when it mounted.
    expect(find('first').defaultChecked).toBe(true);
    expect(find('added').defaultChecked).toBe(true);
    for (let i = 0; i < 2; i++) {
      await act(() => container.firstChild.reset());
      jest.runAllTimers();
      expect(find('added').checked).toBe(true);
      expect(find('first').checked).toBe(false);
      expect(find('first').defaultChecked).toBe(true);
      expect(find('added').defaultChecked).toBe(true);
    }
  });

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

  it.each(['checkbox', 'radio', 'input', 'textarea', 'select'])(
    'uses the original event once when it hydrates %s',
    async kind => {
      const checkable = kind === 'checkbox' || kind === 'radio';
      function App() {
        const [value, setValue] = React.useState(checkable ? false : '');
        const handlers = {
          onClick: event => log.push(event.nativeEvent),
          onInput: event => log.push(event.nativeEvent),
          onChange: event => {
            log.push(event.nativeEvent);
            setValue(checkable ? previous => !previous : event.target.value);
          },
        };
        if (checkable) {
          return <input type={kind} checked={value} {...handlers} />;
        }
        if (kind === 'select') {
          return (
            <select value={value} {...handlers}>
              <option value="" />
              <option>b</option>
            </select>
          );
        }
        return React.createElement(kind, {value, ...handlers});
      }
      await act(() => root.unmount());
      container.innerHTML = ReactDOMServer.renderToString(<App />);
      const field = container.firstChild;
      const first = checkable
        ? new MouseEvent('click', {bubbles: true})
        : new Event('input', {bubbles: true});
      const change = new Event('change', {bubbles: true});
      await act(() => {
        root = ReactDOMClient.hydrateRoot(container, <App />);
        if (!checkable) {
          field.value = 'b';
        }
        field.dispatchEvent(first);
        if (kind === 'select') {
          field.dispatchEvent(change);
        }
      });
      expect(log).toHaveLength(checkable ? 3 : 2);
      expect(log[0]).toBe(first);
      expect(log[1]).toBe(kind === 'select' ? change : first);
      expect(checkable ? field.checked : field.value).toBe(
        checkable ? true : 'b',
      );
    },
  );

  it.each(['native', 'missing', 'stopped'])(
    'keeps a selection during hydration when the change after input is %s',
    async kind => {
      const input = new Event('input', {bubbles: true});
      const change = new Event('change', {bubbles: true});
      function App() {
        const [text, setText] = React.useState('');
        return (
          <>
            <input
              id="text"
              value={text}
              onChange={e => setText(e.target.value)}
            />
            <select
              id="select"
              title={text}
              value="a"
              onInput={e => log.push(e.nativeEvent)}
              onChange={e => log.push(e.nativeEvent, e.target.value)}>
              <option>a</option>
              <option>b</option>
            </select>
          </>
        );
      }
      await act(() => root.unmount());
      container.innerHTML = ReactDOMServer.renderToString(<App />);
      const select = find('select');
      select.value = 'b';
      await act(async () => {
        root = ReactDOMClient.hydrateRoot(container, <App />);
        select.dispatchEvent(input);
        await null;
        typeText(find('text'), 'hi');
        if (kind === 'stopped') {
          select.addEventListener('change', event => event.stopPropagation(), {
            once: true,
          });
        }
        if (kind !== 'missing') {
          select.dispatchEvent(change);
        }
      });
      expect(log).toHaveLength(3);
      expect(log[0]).toBe(input);
      if (kind === 'native') {
        expect(log[1]).toBe(change);
      } else {
        expect(log[1]).not.toBe(change);
      }
      expect(log[2]).toBe('b');
      expect(select.value).toBe('a');
      expect(find('text').value).toBe('hi');
    },
  );

  it('replays another edited field before the click that hydrates a checkbox', async () => {
    function App() {
      const [text, setText] = React.useState('');
      const [checked, setChecked] = React.useState(false);
      return (
        <>
          <input
            id="checkbox"
            type="checkbox"
            checked={checked}
            title={text}
            onChange={e => {
              log.push(e.target.checked);
              setChecked(previous => !previous);
            }}
          />
          <input
            id="text"
            value={text}
            onChange={e => {
              log.push(e.target.value);
              setText(e.target.value);
            }}
          />
        </>
      );
    }
    await act(() => root.unmount());
    container.innerHTML = ReactDOMServer.renderToString(<App />);
    find('text').value = 'hi';
    await act(() => {
      root = ReactDOMClient.hydrateRoot(container, <App />);
      find('checkbox').click();
    });
    expect(log).toEqual(['hi', true]);
    expect(find('checkbox').checked).toBe(true);
    expect(find('text').value).toBe('hi');
    await act(() => find('checkbox').click());
    expect(log).toEqual(['hi', true, false]);
    expect(find('checkbox').checked).toBe(false);
  });

  it('keeps the edit that hydrates a field when a replayed change sets its value', async () => {
    function App() {
      const [value, setValue] = React.useState('');
      return (
        <>
          <input
            id="first"
            defaultValue=""
            onChange={event => {
              log.push(event.target.value);
              setValue('from first');
            }}
          />
          <input
            id="second"
            value={value}
            onChange={event => {
              log.push(event.target.value);
              setValue(event.target.value);
            }}
          />
        </>
      );
    }
    await act(() => root.unmount());
    container.innerHTML = ReactDOMServer.renderToString(<App />);
    find('first').value = 'one';
    await act(() => {
      root = ReactDOMClient.hydrateRoot(container, <App />);
      typeText(find('second'), 'two');
    });
    jest.runAllTimers();
    expect(log).toEqual(['one', 'two']);
    expect(find('second').value).toBe('two');
  });

  it('replays a click once if the checkbox stays suspended during the click', async () => {
    let suspended = false;
    let finish;
    const promise = new Promise(resolve => {
      finish = resolve;
    });
    function App() {
      const [checked, setChecked] = React.useState(false);
      if (suspended) {
        throw promise;
      }
      return (
        <input
          type="checkbox"
          checked={checked}
          onChange={event => {
            log.push(event.target.checked);
            setChecked(previous => !previous);
          }}
        />
      );
    }
    const app = (
      <React.Suspense fallback={null}>
        <App />
      </React.Suspense>
    );
    await act(() => root.unmount());
    container.innerHTML = ReactDOMServer.renderToString(app);
    suspended = true;
    const field = container.firstElementChild;
    await act(() => {
      root = ReactDOMClient.hydrateRoot(container, app);
      field.click();
    });
    expect(log).toEqual([]);
    suspended = false;
    await act(async () => finish());
    expect(log).toEqual([true]);
    expect(field.checked).toBe(true);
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

  describe.each(['the page', 'an iframe', 'a shadow root'])(
    'if an event in %s hydrates the field that it changes',
    place => {
      let field;
      let otherField;

      async function hydrate(kind, sendEvent) {
        const isCheckable = kind === 'checkbox' || kind === 'radio';
        function TwoFields() {
          const [isOn, setIsOn] = React.useState(false);
          const [value, setValue] = React.useState('1');
          const [other, setOther] = React.useState('');
          const props = {
            id: 'field',
            onClick: () => log.push('click'),
            onInput: () => log.push('input'),
            onChange(event) {
              log.push('change');
              setIsOn(previous => !previous);
              setValue(event.target.value);
            },
          };
          return (
            <>
              <input
                id="other"
                value={other}
                onChange={event => {
                  log.push('other');
                  setOther(event.target.value);
                }}
              />
              {kind === 'textarea' ? (
                <textarea {...props} value={value} />
              ) : kind === 'select' ? (
                <select {...props} value={value}>
                  <option>1</option>
                  <option>2</option>
                </select>
              ) : isCheckable ? (
                <input {...props} type={kind} checked={isOn} />
              ) : (
                <input {...props} type={kind} value={value} />
              )}
            </>
          );
        }
        const App = () => (
          <React.Suspense fallback="Loading">
            <TwoFields />
          </React.Suspense>
        );
        await act(() => root.unmount());
        const host = container;
        if (place === 'an iframe') {
          const frame = document.createElement('iframe');
          host.appendChild(frame);
          container = frame.contentDocument.body;
        } else if (place === 'a shadow root') {
          container = document.createElement('div');
          host.attachShadow({mode: 'open'}).appendChild(container);
        }
        container.innerHTML = ReactDOMServer.renderToString(<App />);
        field = find('field');
        otherField = find('other');
        const {Event: FieldEvent} = field.ownerDocument.defaultView;
        // Someone changed this one before React was there.
        otherField.value = 'earlier';
        await act(() => {
          root = ReactDOMClient.hydrateRoot(container, <App />);
          sendEvent(type =>
            field.dispatchEvent(new FieldEvent(type, {bubbles: true})),
          );
        });
        jest.runAllTimers();
        expect(find('field')).toBe(field);
        expect(otherField.value).toBe('earlier');
        container = host;
      }

      it.each(['checkbox', 'radio', 'text', 'range', 'textarea', 'select'])(
        'calls the handlers of a %s once',
        async kind => {
          const isCheckable = kind === 'checkbox' || kind === 'radio';
          await hydrate(kind, dispatch => {
            if (isCheckable) {
              field.click();
            } else {
              field.value = '2';
              dispatch('input');
              dispatch('change');
            }
          });
          expect(log.sort()).toEqual(
            isCheckable
              ? ['change', 'click', 'input', 'other']
              : ['change', 'input', 'other'],
          );
          expect(isCheckable ? field.checked : field.value).toBe(
            isCheckable ? true : '2',
          );
        },
      );

      it('still tells about a change if another event hydrates the field', async () => {
        await hydrate('checkbox', dispatch => {
          field.checked = true;
          dispatch('mousedown');
        });
        expect(log.sort()).toEqual(['change', 'click', 'input', 'other']);
        expect(field.checked).toBe(true);
      });

      it('does not call handlers if something stops the event', async () => {
        await hydrate('checkbox', () => {
          field.parentNode.addEventListener(
            'click',
            event => event.stopPropagation(),
            true,
          );
          field.click();
        });
        expect(log.sort()).toEqual(['input', 'other']);
      });
    },
  );

  it.each([true, false])(
    'renders between two changes from before hydration (a click hydrates them: %s)',
    async isHydratedByClick => {
      function App() {
        const [count, setCount] = React.useState(0);
        const onChange = () => setCount(count + 1);
        return (
          <React.Suspense fallback="Loading">
            <button id="button">{count}</button>
            <input type="checkbox" id="first" onChange={onChange} />
            <input type="checkbox" id="second" onChange={onChange} />
          </React.Suspense>
        );
      }
      await act(() => root.unmount());
      container.innerHTML = ReactDOMServer.renderToString(<App />);
      find('first').click();
      find('second').click();
      await act(() => {
        root = ReactDOMClient.hydrateRoot(container, <App />);
        if (isHydratedByClick) {
          find('button').click();
        }
      });
      expect(find('button').textContent).toBe('2');
      expect(find('first').checked).toBe(true);
      expect(find('second').checked).toBe(true);
    },
  );

  it('replays each restored value once when inputs share a name and state', async () => {
    const quantities = Array.from({length: 12}, (_, i) => String(i + 1));
    function OrderForm() {
      const [values, setValues] = React.useState(() =>
        quantities.map(() => ''),
      );
      return (
        <form>
          {values.map((value, index) => (
            <input
              key={index}
              name="quantity"
              value={value}
              onChange={event => {
                const quantity = event.target.value;
                log.push(quantity);
                setValues(previous => {
                  const next = previous.slice();
                  next[index] = quantity;
                  return next;
                });
              }}
            />
          ))}
        </form>
      );
    }

    await act(() => root.unmount());
    container.innerHTML = ReactDOMServer.renderToString(<OrderForm />);
    const fields = Array.from(container.querySelectorAll('input'));
    fields.forEach((field, index) => {
      field.value = quantities[index];
    });
    await act(() => {
      root = ReactDOMClient.hydrateRoot(container, <OrderForm />);
    });
    expect(log).toEqual(quantities);
    expect(fields.map(field => field.value)).toEqual(quantities);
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

  it('uses the latest change handler on each field sharing a value', async () => {
    function App() {
      const [value, setValue] = React.useState('a');
      function change(event) {
        log.push([value, event.target.value]);
        setValue(event.target.value);
      }
      return (
        <>
          <input id="first" value={value} onChange={change} />
          <textarea id="second" value={value} onChange={change} />
        </>
      );
    }
    await act(() => root.render(<App />));
    await act(() => typeText(find('first'), 'b'));
    expect(find('second').value).toBe('b');
    await act(() => typeText(find('second'), 'c'));
    expect(find('first').value).toBe('c');
    expect(find('first').defaultValue).toBe('c');
    expect(log).toEqual([
      ['a', 'b'],
      ['b', 'c'],
    ]);
  });

  it('does not ask other fields with the same state for the event or their value again', async () => {
    let setValue;
    function App() {
      const [value, _setValue] = React.useState('a');
      setValue = _setValue;
      return <input id="field" value={value} onChange={() => {}} />;
    }
    await act(() => root.render(<App />));
    // What each of these asks for is slow, and a form can have hundreds of them.
    let reads = 0;
    let eventReads = 0;
    const {prototype} = HTMLInputElement;
    const valueDescriptor = Object.getOwnPropertyDescriptor(prototype, 'value');
    const eventDescriptor = Object.getOwnPropertyDescriptor(window, 'event');
    const node = find('field');
    const ownDescriptor = Object.getOwnPropertyDescriptor(node, 'value');
    Object.defineProperty(node, 'value', {
      ...ownDescriptor,
      get() {
        reads++;
        return valueDescriptor.get.call(this);
      },
    });
    Object.defineProperty(window, 'event', {
      configurable: true,
      get() {
        // Only what the field asks for. React also needs it for the priority.
        if (/inputValueTracking/.test(new Error().stack)) {
          eventReads++;
        }
        return undefined;
      },
    });
    try {
      await act(() => setValue('b'));
    } finally {
      if (eventDescriptor) {
        Object.defineProperty(window, 'event', eventDescriptor);
      } else {
        delete window.event;
      }
    }
    expect(valueDescriptor.get.call(node)).toBe('b');
    expect(node.getAttribute('value')).toBe('b');
    expect(reads).toBe(1);
    expect(eventReads).toBe(0);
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

  it('calls onReset for an event of another element with that name', async () => {
    const calls = [];
    await act(() =>
      root.render(
        <form onReset={() => calls.push('form')}>
          <my-filter onReset={() => calls.push('own')} />
        </form>,
      ),
    );
    const onError = event => {
      event.preventDefault();
      calls.push(event.error.message);
    };
    window.addEventListener('error', onError);
    try {
      await act(() => {
        container
          .querySelector('my-filter')
          .dispatchEvent(new CustomEvent('reset', {bubbles: true}));
      });
    } finally {
      window.removeEventListener('error', onError);
    }
    expect(calls).toEqual(['own', 'form']);
  });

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

  describe('if a handler renders before onChange is called', () => {
    let element;
    let setState;

    // Renders two fields inside of a parent. The handlers get a function that renders
    // everything again right away, without another state of the fields.
    async function renderFields(getParentProps, getFieldProps = () => ({})) {
      function App() {
        const [count, setCount] = React.useState(0);
        const [state, _setState] = React.useState({box: false, text: 'a'});
        setState = change => _setState(old => ({...old, ...change}));
        const update = () => ReactDOM.flushSync(() => setCount(n => n + 1));
        return (
          <div data-count={count} {...getParentProps(update)}>
            <input
              id="box"
              type="checkbox"
              checked={state.box}
              onChange={e => {
                log.push(e.target.checked);
                setState({box: e.target.checked});
              }}
              {...getFieldProps(update)}
            />
            <input
              id="text"
              value={state.text}
              onChange={e => {
                log.push(e.target.value);
                setState({text: e.target.value});
              }}
              {...getFieldProps(update)}
            />
            <input id="other" onFocus={update} />
          </div>
        );
      }
      await act(() => root.render(<App />));
    }

    beforeEach(() => {
      element = container;
    });

    const get = id => element.querySelector('#' + id);
    const click = () =>
      act(() => {
        get('box').dispatchEvent(
          new MouseEvent('click', {
            bubbles: true,
            cancelable: true,
            composed: true,
          }),
        );
      });
    const type = text => act(() => typeText(get('text'), text));
    const read = () => [get('box').checked, get('text').value];

    it('keeps the change in a shadow root', async () => {
      element = container.attachShadow({mode: 'open'});
      root = ReactDOMClient.createRoot(element);
      await renderFields(update => ({onClick: update, onInput: update}));
      await click();
      await type('ab');
      expect(log).toEqual([true, 'ab']);
      expect(read()).toEqual([true, 'ab']);
    });

    it('keeps the change if the handler causes another event', async () => {
      await renderFields(() => ({onClick: () => get('other').focus()}));
      await click();
      expect(log).toEqual([true]);
      expect(read()).toEqual([true, 'a']);
    });

    it('keeps the outer change pending while a nested input dispatches', async () => {
      await renderFields(update => ({
        onClick() {
          typeText(get('text'), 'ab');
          update();
          log.push(get('box').checked);
        },
        onInput(event) {
          if (event.target === get('text')) {
            event.stopPropagation();
            update();
            log.push(event.target.value);
          }
        },
      }));
      await click();
      expect(log).toEqual(['ab', 'ab', true, true]);
      expect(read()).toEqual([true, 'ab']);
    });

    // An app that rejects a letter puts the caret back, or measures the field.
    // https://github.com/react/react/issues/31358
    it('writes the state before layout effects if onChange rejects a change', async () => {
      function App() {
        const [count, setCount] = React.useState(0);
        const onChange = () => setCount(count + 1);
        React.useLayoutEffect(() => {
          log.push([
            get('box').checked,
            get('text').value,
            get('select').value,
          ]);
          if (count > 0) {
            get('text').setSelectionRange(2, 2);
          }
        });
        return (
          <div data-count={count}>
            <input
              id="box"
              type="checkbox"
              checked={false}
              onChange={onChange}
            />
            <textarea id="text" value="1234" onChange={onChange} />
            <select id="select" value="a" onChange={onChange}>
              <option>a</option>
              <option>b</option>
            </select>
          </div>
        );
      }
      await act(() => root.render(<App />));
      await click();
      await type('12x34');
      expect(get('text').selectionStart).toBe(2);
      await act(() => {
        get('select').value = 'b';
        get('select').dispatchEvent(new Event('change', {bubbles: true}));
      });
      const state = [false, '1234', 'a'];
      expect(log).toEqual([state, state, state, state]);
    });

    it('writes the state if onChange renders right away', async () => {
      await renderFields(
        update => ({onInput: update}),
        update => ({
          onChange(event) {
            log.push(event.target.value);
            update();
            log.push(event.target.value);
            event.target.setSelectionRange(0, 0);
          },
        }),
      );
      await type('ab');
      expect(log).toEqual(['ab', 'a']);
      expect(get('text').selectionStart).toBe(0);
    });

    it('shows the state if it stays the same', async () => {
      const parentProps = update => ({onClick: update, onInput: update});
      await renderFields(parentProps, () => ({onChange() {}}));
      await click();
      await type('ab');
      expect(read()).toEqual([false, 'a']);
      await renderFields(parentProps, () => ({
        onChange: undefined,
        readOnly: true,
      }));
      await click();
      await type('ab');
      expect(read()).toEqual([false, 'a']);
    });

    it('shows the state if the click is prevented', async () => {
      await renderFields(update => ({
        onClick(event) {
          update();
          event.preventDefault();
          update();
        },
      }));
      for (let i = 0; i < 2; i++) {
        await click();
        jest.runAllTimers();
        expect(read()).toEqual([false, 'a']);
      }
      expect(log).toEqual([]);
    });

    it('shows the state if the handlers throw', async () => {
      const onError = event => event.preventDefault();
      window.addEventListener('error', onError);
      const fail = () => {
        throw new Error('fail');
      };
      try {
        await renderFields(
          update => ({
            onClick() {
              update();
              fail();
            },
          }),
          () => ({onChange: fail}),
        );
        // Both errors are reported.
        await expect(click).rejects.toMatchObject({errors: {length: 2}});
        expect(read()).toEqual([false, 'a']);
        await act(() => setState({box: true}));
        expect(read()).toEqual([true, 'a']);
      } finally {
        window.removeEventListener('error', onError);
      }
    });

    it('shows the state if a listener is not a function', async () => {
      const onError = event => event.preventDefault();
      window.addEventListener('error', onError);
      try {
        await renderFields(() => ({onChange: 'invalid'}));
        assertConsoleErrorDev([
          'Expected `onChange` listener to be a function, instead got a value of `string` type.\n' +
            '    in div (at **)\n' +
            '    in App (at **)',
        ]);
        await expect(click).rejects.toThrow(
          'Expected `onChange` listener to be',
        );
        expect(read()).toEqual([false, 'a']);
        // Nothing waits for onChange anymore.
        await act(() => {
          get('box').checked = true;
          setState({text: 'b'});
        });
        expect(read()).toEqual([false, 'b']);
      } finally {
        window.removeEventListener('error', onError);
      }
    });

    it('shows the state if a handler stops the event', async () => {
      await renderFields(update => ({
        onInputCapture(event) {
          update();
          event.stopPropagation();
        },
      }));
      await type('ab');
      jest.runAllTimers();
      expect(log).toEqual([]);
      expect(read()).toEqual([false, 'a']);
    });

    it('writes another state of the handler right away', async () => {
      await renderFields(update => ({
        onInput() {
          ReactDOM.flushSync(() => setState({text: 'other'}));
          log.push(get('text').value);
          update();
        },
      }));
      await type('ab');
      expect(log).toEqual(['other', 'other']);
      expect(read()).toEqual([false, 'other']);
    });

    it('checks the right radio buttons in two forms with the same name', async () => {
      function App() {
        const [count, setCount] = React.useState(0);
        const [choice, setChoice] = React.useState('1');
        return (
          <div
            data-count={count}
            onClick={() => ReactDOM.flushSync(() => setCount(n => n + 1))}>
            {['x', 'y'].map(form => (
              <form key={form}>
                {['1', '2'].map(option => (
                  <input
                    key={option}
                    id={form + option}
                    type="radio"
                    name="choice"
                    checked={choice === option}
                    onChange={() => setChoice(option)}
                  />
                ))}
              </form>
            ))}
          </div>
        );
      }
      await act(() => root.render(<App />));
      await act(() => get('x2').click());
      expect(['x1', 'x2', 'y1', 'y2'].map(id => get(id).checked)).toEqual([
        false,
        true,
        false,
        true,
      ]);
    });
  });

  it('shows updates of a field that was gone while someone composed text in it', async () => {
    const compose = (node, type) =>
      node.dispatchEvent(new CompositionEvent(type, {bubbles: true}));
    let setText;
    function ComposedFields() {
      const [text, _setText] = React.useState('a');
      setText = _setText;
      return (
        <>
          <input id="first" value={text} onChange={() => {}} />
          <input id="second" defaultValue="c" />
        </>
      );
    }
    await act(() => root.render(<ComposedFields />));
    const [first, second] = container.childNodes;
    first.focus();
    compose(first, 'compositionstart');
    // In Firefox and Safari, there's no event for that.
    first.remove();
    second.focus();
    compose(second, 'compositionstart');
    compose(second, 'compositionend');
    container.insertBefore(first, second);
    first.focus();
    await act(() => setText('b'));
    expect(first.value).toBe('b');
  });
});

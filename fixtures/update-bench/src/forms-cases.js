import {useState, useEffect, useRef, useActionState, Suspense} from 'react';
import {flushSync, useFormStatus} from 'react-dom';
import {createRoot} from 'react-dom/client';

// Every case is a small form. check-forms.js uses it like a person would, and
// then compares the page with the state.
const log = (window.log = []);
const states = (window.states = {});

function useField(name, initial) {
  const [value, setValue] = useState(initial);
  states[name] = value;
  return [value, setValue];
}

function Controlled({
  name,
  initial = '',
  change = value => value,
  as: Tag = 'input',
  ...props
}) {
  const [value, setValue] = useField(name, initial);
  return (
    <Tag
      {...props}
      id={name}
      value={value}
      onChange={event => {
        log.push(`${name}=${event.target.value}`);
        setValue(old => change(event.target.value, old));
      }}
    />
  );
}

function Checkbox({name, initial = false, ...props}) {
  const [checked, setChecked] = useField(name, initial);
  return (
    <input
      {...props}
      type="checkbox"
      id={name}
      checked={checked}
      onChange={event => {
        log.push(`${name}=${event.target.checked}`);
        setChecked(event.target.checked);
      }}
    />
  );
}

function Radios({name = 'radio', initial = 'a', type = 'radio', ignore}) {
  const [value, setValue] = useField(name, initial);
  return ['a', 'b', 'c'].map(option => (
    <input
      key={option}
      type={type}
      name={name}
      id={name + '-' + option}
      checked={value === option}
      onChange={() => {
        log.push(`${name}=${option}`);
        if (!ignore) {
          setValue(option);
        }
      }}
    />
  ));
}

function Select({name = 'select', initial = 'a', children, ...props}) {
  const [value, setValue] = useField(name, initial);
  return (
    <select
      {...props}
      id={name}
      value={value}
      onChange={event => {
        log.push(`${name}=${event.target.value}`);
        setValue(
          props.multiple
            ? Array.from(event.target.selectedOptions, option => option.value)
            : event.target.value
        );
      }}>
      {children ?? (
        <>
          <option value="a">a</option>
          <option value="b">b</option>
          <option value="c">c</option>
        </>
      )}
    </select>
  );
}

function AllFields() {
  return (
    <>
      <Controlled name="text" />
      <Controlled name="number" type="number" />
      <Controlled name="textarea" as="textarea" />
      <Checkbox name="checkbox" />
      <Radios />
      <Select />
      <Select name="multiple" multiple={true} initial={['a']} />
    </>
  );
}

function useNativeListener(type, capture) {
  const ref = useRef(null);
  const [count, setCount] = useState(0);
  useEffect(() => {
    const listener = () => setCount(old => old + 1);
    document.body.addEventListener(type, listener, capture);
    ref.current.addEventListener(type, listener, capture);
  }, []);
  return [ref, count];
}

function LateOptions() {
  const [options, setOptions] = useState(['a']);
  window.showOptions = options => flushSync(() => setOptions(options));
  return options.map(option => <option key={option}>{option}</option>);
}

function Status() {
  const status = useFormStatus();
  if (status.pending) {
    log.push(`method=${typeof status.method}:${String(status.method)}`);
  }
  return null;
}

// The checkbox stays, and shares how it's built inside of the browser with the other field.
function RemovedForm() {
  const [isOpen, setIsOpen] = useState(true);
  const [count, setCount] = useState(0);
  window.closeForm = () => flushSync(() => setIsOpen(false));
  window.update = () => flushSync(() => setCount(it => it + 1));
  return (
    <>
      {isOpen ? (
        <form>
          <input defaultValue="text" />
        </form>
      ) : null}
      <input key="stays" type="checkbox" />
      <p>{count}</p>
    </>
  );
}

const html = {__html: '<div id="form"></div>'};

// The form has its own root, in a frame or in the HTML of a <body>. That's removed without
// unmounting the root of the form.
function FrameWithForm() {
  const [isOpen, setIsOpen] = useState(true);
  const [count, setCount] = useState(0);
  const frame = useRef(null);
  window.openForm = () => {
    const frameDocument = frame.current.contentDocument;
    const frameRoot = createRoot(frameDocument);
    const renderPage = body =>
      flushSync(() =>
        frameRoot.render(
          <html>
            <head />
            {body}
          </html>
        )
      );
    renderPage(<body dangerouslySetInnerHTML={html} />);
    flushSync(() =>
      createRoot(frameDocument.getElementById('form')).render(
        <form>
          <input defaultValue="text" />
        </form>
      )
    );
    window.closeBody = () => renderPage(null);
    window.form = new WeakRef(frameDocument.querySelector('form'));
    frameDocument.querySelector('input').focus();
  };
  window.closeFrame = () => {
    window.closeBody = null;
    flushSync(() => setIsOpen(false));
  };
  window.update = () => flushSync(() => setCount(it => it + 1));
  return (
    <>
      {isOpen ? <iframe ref={frame} /> : null}
      <p>{count}</p>
    </>
  );
}

// In Firefox and Safari, a field that's removed while someone composes text gets no event.
function RemovedWhileComposing() {
  const [isOpen, setIsOpen] = useState(true);
  const [text, setText] = useState('a');
  const [count, setCount] = useState(0);
  window.update = () => flushSync(() => setCount(it => it + 1));
  window.changeText = () => flushSync(() => setText('b'));
  window.closeForm = () => flushSync(() => setIsOpen(false));
  return (
    <>
      {isOpen ? (
        <form>
          <input
            id="text"
            value={text}
            onChange={event => setText(event.target.value)}
          />
        </form>
      ) : null}
      <p>
        {text} {count}
      </p>
    </>
  );
}

function MovedEditor({withFields}) {
  const [moved, setMoved] = useState(false);
  window.move = () => flushSync(() => setMoved(true));
  const editor = (
    <p
      key="editor"
      id="editor"
      contentEditable={true}
      suppressContentEditableWarning={true}>
      <b>one</b>
      {moved ? ' tw' : ' two'}
    </p>
  );
  const line = <hr key="line" />;
  const children = moved ? [line, editor] : [editor, line];
  if (!withFields) {
    return <div>{children}</div>;
  }
  return (
    <div>
      <input value={moved ? 'after' : 'before'} readOnly={true} />
      <span>{moved ? 'second' : 'first'}</span>
      <input type="checkbox" id="toggleFocus" checked={moved} readOnly={true} />
      {children}
    </div>
  );
}

export const cases = {
  removedWhileComposing: RemovedWhileComposing,
  removedForm: RemovedForm,
  frameWithForm: FrameWithForm,
  resetByAction() {
    const [, action] = useActionState(async () => {
      log.push('action');
    }, null);
    return (
      <form action={action}>
        <AllFields />
        <button id="submit">Save</button>
      </form>
    );
  },
  resetByButton() {
    return (
      <form>
        <AllFields />
        <button id="reset" type="reset">
          Reset
        </button>
      </form>
    );
  },
  resetByHandler() {
    const form = useRef(null);
    return (
      <form ref={form}>
        <AllFields />
        <button id="handler" type="button" onClick={() => form.current.reset()}>
          Reset
        </button>
      </form>
    );
  },
  resetWithNewState() {
    const [checked, setChecked] = useField('checkbox', false);
    const [value, setValue] = useField('select', 'a');
    return (
      <form
        onReset={() => {
          setChecked(true);
          setValue('c');
        }}>
        <input type="checkbox" id="checkbox" checked={checked} readOnly />
        <select id="select" value={value} onChange={() => {}}>
          <option>a</option>
          <option>b</option>
          <option>c</option>
        </select>
        <button id="reset" type="reset">
          Reset
        </button>
      </form>
    );
  },
  newDefaults() {
    const [saved, setSaved] = useState('a');
    return (
      <form action={data => setSaved(data.get('text'))}>
        <input id="text" name="text" defaultValue={saved} />
        <select id="select" defaultValue={saved}>
          <option>a</option>
          <option>b</option>
          <option>c</option>
        </select>
        <select id="multiple" multiple={true} defaultValue={[saved]}>
          <option>a</option>
          <option>b</option>
          <option>c</option>
        </select>
        <button id="save">Save</button>
        <button id="change" type="button" onClick={() => setSaved('c')}>
          Change
        </button>
        <button id="back" type="reset">
          Reset
        </button>
      </form>
    );
  },
  resetUncontrolled() {
    const onChange = event =>
      log.push(event.target.id + '=' + (event.target.checked ?? ''));
    return (
      <form>
        <input type="checkbox" id="checkbox" onChange={onChange} />
        <input type="radio" name="r" id="r1" onChange={onChange} />
        <input
          type="text"
          id="text"
          onChange={event => log.push('text=' + event.target.value)}
        />
        <button id="reset" type="reset">
          Reset
        </button>
      </form>
    );
  },
  preventDefaultAndChange() {
    const [checked, setChecked] = useField('checkbox', false);
    return (
      <input
        type="checkbox"
        id="checkbox"
        checked={checked}
        onClick={event => event.preventDefault()}
        onChange={event => {
          log.push('change');
          setChecked(event.target.checked);
        }}
      />
    );
  },
  preventDefaultAndSet() {
    const [checked, setChecked] = useField('checkbox', false);
    return (
      <input
        type="checkbox"
        id="checkbox"
        checked={checked}
        readOnly
        onClick={event => {
          event.preventDefault();
          setChecked(!checked);
        }}
      />
    );
  },
  parentClick() {
    const [, setCount] = useState(0);
    return (
      <div onClick={() => setCount(old => old + 1)}>
        <Checkbox name="checkbox" />
        <Radios />
      </div>
    );
  },
  nativeClickListener() {
    const [ref, count] = useNativeListener('click', false);
    const [checked, setChecked] = useField('checkbox', false);
    const [radio, setRadio] = useField('radio', 'a');
    return (
      <div ref={ref} data-count={count}>
        <input
          type="checkbox"
          id="checkbox"
          checked={checked}
          onChange={event => setChecked(event.target.checked)}
        />
        {['a', 'b'].map(option => (
          <input
            key={option}
            id={'radio-' + option}
            type="radio"
            name="radio"
            checked={radio === option}
            onChange={() => setRadio(option)}
          />
        ))}
      </div>
    );
  },
  nativeInputListener() {
    const [ref, count] = useNativeListener('input', true);
    const [text, setText] = useField('text', '');
    const [textarea, setTextarea] = useField('textarea', '');
    return (
      <div ref={ref} data-count={count}>
        <input
          id="text"
          value={text}
          onChange={event => setText(event.target.value)}
        />
        <textarea
          id="textarea"
          value={textarea}
          onChange={event => setTextarea(event.target.value)}
        />
      </div>
    );
  },
  nativeChangeListener() {
    const [ref, count] = useNativeListener('change', true);
    const [select, setSelect] = useField('select', 'a');
    return (
      <div ref={ref} data-count={count}>
        <select
          id="select"
          value={select}
          onChange={event => setSelect(event.target.value)}>
          <option>a</option>
          <option>b</option>
        </select>
      </div>
    );
  },
  parentRendersFirst() {
    const [, setCount] = useState(0);
    const update = () => flushSync(() => setCount(old => old + 1));
    return (
      <div onInput={update} onClick={update}>
        <Controlled name="text" />
        <Checkbox name="checkbox" />
        <Radios />
      </div>
    );
  },
  ignoredRadios: () => <Radios ignore={true} />,
  uppercaseRadios: () => <Radios ignore={true} type="RADIO" />,
  number: () => <Controlled name="number" type="number" />,
  numberParsed: () => (
    <Controlled
      name="number"
      type="number"
      initial={0}
      change={value => (value === '' ? '' : Number(value))}
    />
  ),
  numberIgnored: () => (
    <Controlled
      name="number"
      type="number"
      initial={3}
      change={(value, old) => old}
    />
  ),
  numberDefault() {
    // The first repro of #11877 has both an uncontrolled field and a parent that
    // renders again with what was typed.
    const [value, setValue] = useField('number', 1);
    return (
      <input
        id="number"
        type="number"
        defaultValue={value}
        onChange={event => {
          log.push('number=' + event.target.value);
          setValue(event.target.value);
        }}
      />
    );
  },
  numberStep: () => (
    <Controlled name="number" type="number" initial="7" step={5} />
  ),
  email: () => <Controlled name="email" type="email" />,
  emailIgnored: () => (
    <Controlled name="email" type="email" change={(value, old) => old} />
  ),
  text: () => <Controlled name="text" initial="abcd" />,
  textAsync() {
    const [value, setValue] = useField('text', 'abcd');
    return (
      <input
        id="text"
        value={value}
        onChange={event => {
          const next = event.target.value;
          setTimeout(() => setValue(next), 0);
        }}
      />
    );
  },
  upper: () => <Controlled name="text" change={value => value.toUpperCase()} />,
  upperInMiddle: () => (
    <Controlled
      name="text"
      initial="ABCD"
      change={value => value.toUpperCase()}
    />
  ),
  textareaUpper: () => (
    <Controlled
      name="text"
      as="textarea"
      change={value => value.toUpperCase()}
    />
  ),
  compositionPlain: () => <Controlled name="text" />,
  compositionShort: () => (
    <Controlled name="text" change={value => value.slice(0, 3)} />
  ),
  compositionReplace: () => (
    <Controlled name="text" change={value => value.replace(/に/g, 'ニ')} />
  ),
  compositionLater() {
    const [value, setValue] = useField('text', '');
    return (
      <input
        id="text"
        value={value}
        onChange={event => {
          const next = event.target.value.toUpperCase();
          setTimeout(() => setValue(next), 20);
        }}
      />
    );
  },
  compositionIgnored: () => (
    <Controlled name="text" change={(value, old) => old} />
  ),
  undo: () => (
    <>
      <Controlled name="first" />
      <input id="second" />
      <Controlled name="third" as="textarea" />
    </>
  ),
  lateOptions: () => (
    <Select name="select" initial="b">
      <LateOptions />
    </Select>
  ),
  suspendedOptions() {
    return (
      <Select name="select" initial="b">
        <Suspense fallback={<option>loading</option>}>
          <LateOptions />
        </Suspense>
      </Select>
    );
  },
  submitDefaultValue: () => (
    <input type="submit" id="submit" defaultValue="Save" />
  ),
  minLength() {
    const [type, setType] = useState('password');
    return (
      <form>
        <input id="text" type={type} minLength={8} />
        <button type="button" id="toggle" onClick={() => setType('text')}>
          Show
        </button>
      </form>
    );
  },
  fieldNamedReset() {
    return (
      <form
        action={() => {
          log.push('action');
        }}>
        <input id="text" name="reset" defaultValue="old" />
        <input type="hidden" name="method" defaultValue="DELETE" />
        <Status />
        <button id="submit">Save</button>
      </form>
    );
  },
  fieldNamedNodeName() {
    return (
      <form
        onSubmit={event => {
          event.preventDefault();
          log.push('submit');
        }}>
        <input name="nodeName" />
        <button id="submit">Save</button>
      </form>
    );
  },
  replacedSubmitter() {
    const [submitted, setSubmitted] = useState(false);
    return (
      <form
        onSubmit={() => flushSync(() => setSubmitted(true))}
        action={data => {
          log.push('action ' + JSON.stringify([...data]));
        }}>
        <input name="message" defaultValue="Initial" />
        {submitted ? (
          <span>Submitting</span>
        ) : (
          <button id="submit" name="intent" value="save">
            Save
          </button>
        )}
      </form>
    );
  },
  selectFocus() {
    const [focused, setFocused] = useState(false);
    return (
      <div data-focused={focused}>
        <Select
          name="multiple"
          multiple={true}
          initial={[]}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
        />
      </div>
    );
  },
  defaultCheckedUpdate() {
    const [checked, setChecked] = useState(false);
    return (
      <>
        <input type="checkbox" id="checkbox" defaultChecked={checked} />
        <button id="toggle" onClick={() => setChecked(!checked)} />
      </>
    );
  },
  rangeWithSteps() {
    const [value, setValue] = useState('1');
    const [changes, setChanges] = useState(0);
    return (
      <>
        <input
          type="range"
          id="range"
          max={5}
          value={value}
          title={changes}
          onChange={() => setChanges(changes + 1)}
        />
        <button id="toggle" onClick={() => setValue('7.3')} />
      </>
    );
  },
  movedEditor: MovedEditor,
  movedEditorDuringWrite: () => <MovedEditor withFields={true} />,
  movedFields() {
    const [moved, setMoved] = useState(false);
    window.move = () => flushSync(() => setMoved(true));
    const props = {value: moved ? 'abcde' : 'abcdef', readOnly: true};
    const fields = (
      <p key="fields">
        <input id="input" {...props} />
        <textarea id="textarea" {...props} />
      </p>
    );
    const line = <hr key="line" />;
    return <div>{moved ? [line, fields] : [fields, line]}</div>;
  },
  hydrated: () => (
    <form>
      <AllFields />
      <input
        id="uncontrolled"
        defaultValue="x"
        onChange={event => log.push('uncontrolled=' + event.target.value)}
      />
    </form>
  ),
};

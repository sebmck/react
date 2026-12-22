import {Suspense, use, useState} from 'react';
import {createPortal} from 'react-dom';

const page = globalThis;

function Late({waitFor, children}) {
  if (waitFor !== null) {
    use(waitFor);
  }
  return children;
}

export function RestoredFields({isRejected, waitFor, portal}) {
  const [values, setValues] = useState({
    text: '',
    textarea: '',
    checkbox: false,
    radio: 'a',
    select: 'a',
    multiple: ['a'],
    portal: '',
  });
  page.state = values;
  const change = name => event => {
    const {type, checked, value, selectedOptions, multiple} = event.target;
    page.calls.push(name);
    const next =
      type === 'checkbox'
        ? checked
        : multiple
          ? Array.from(selectedOptions, option => option.value)
          : value;
    if (!isRejected) {
      setValues(previous => ({...previous, [name]: next}));
    }
  };
  const options = ['a', 'b', 'c'];
  const portalField = (
    <input
      id="portal-text"
      name="portal"
      value={values.portal}
      onChange={change('portal')}
    />
  );
  return (
    <form>
      <input
        id="text"
        name="text"
        value={values.text}
        onChange={change('text')}
      />
      <input
        id="uncontrolled"
        name="uncontrolled"
        onChange={() => page.calls.push('uncontrolled')}
      />
      <Suspense fallback={null}>
        <Late waitFor={waitFor}>
          <textarea
            id="textarea"
            name="textarea"
            value={values.textarea}
            onChange={change('textarea')}
          />
          <input
            id="checkbox"
            name="checkbox"
            type="checkbox"
            checked={values.checkbox}
            onChange={change('checkbox')}
          />
        </Late>
      </Suspense>
      {options.map(option => (
        <input
          key={option}
          id={`radio-${option}`}
          name="radio"
          type="radio"
          value={option}
          checked={values.radio === option}
          onChange={change('radio')}
        />
      ))}
      <select
        id="select"
        name="select"
        value={values.select}
        onChange={change('select')}>
        {options.map(option => (
          <option key={option}>{option}</option>
        ))}
      </select>
      <select
        id="multiple"
        name="multiple"
        multiple={true}
        value={values.multiple}
        onChange={change('multiple')}>
        {options.map(option => (
          <option key={option}>{option}</option>
        ))}
      </select>
      {portal ? createPortal(portalField, portal) : null}
    </form>
  );
}

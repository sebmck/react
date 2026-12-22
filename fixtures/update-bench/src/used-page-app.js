import {Suspense, use, useState} from 'react';

// A page that someone uses while it loads. Each element says which of its handlers were
// called, for which event. `window.log` is only there in a browser.
const EVENTS = [
  'onPointerDown',
  'onMouseDown',
  'onMouseUp',
  'onClick',
  'onMouseOver',
  'onMouseEnter',
  'onMouseLeave',
  'onFocus',
  'onBlur',
  'onKeyDown',
  'onInput',
  'onChange',
];

function listen(id) {
  const props = {id};
  for (const name of EVENTS) {
    props[name] = event => {
      window.logCall(name, id, event);
    };
  }
  return props;
}

function Counter({id}) {
  const [count, setCount] = useState(0);
  const props = listen(id);
  return (
    <button
      type="button"
      {...props}
      onClick={event => {
        props.onClick(event);
        setCount(value => value + 1);
      }}>
      {id} {count}
    </button>
  );
}

function Field({id, type: Type = 'input'}) {
  const [value, setValue] = useState('');
  const props = listen(id);
  return (
    <Type
      {...props}
      value={value}
      data-state={value}
      onChange={event => {
        props.onChange(event);
        setValue(event.target.value);
      }}
    />
  );
}

function Checkbox({id}) {
  const [checked, setChecked] = useState(false);
  const props = listen(id);
  return (
    <input
      {...props}
      type="checkbox"
      checked={checked}
      data-state={checked}
      onChange={event => {
        props.onChange(event);
        setChecked(event.target.checked);
      }}
    />
  );
}

function Form({id}) {
  const [sent, setSent] = useState('nothing');
  return (
    <form
      {...listen(id)}
      onSubmit={event => {
        event.preventDefault();
        window.logCall('onSubmit', id, event);
        setSent(new FormData(event.target).get('field'));
      }}>
      <input {...listen(id + '-field')} name="field" />
      <button {...listen(id + '-send')}>sent {sent}</button>
    </form>
  );
}

function Panel({id, data, children}) {
  use(data[id]);
  return (
    <section {...listen(id)}>
      <Counter id={id + '-counter'} />
      <Field id={id + '-text'} />
      {children}
    </section>
  );
}

function Boundary({id, data, children}) {
  return (
    <div className="slot" {...listen(id + '-slot')}>
      <Suspense fallback={<i id={id + '-fallback'}>Loading</i>}>
        <Panel id={id} data={data}>
          {children}
        </Panel>
      </Suspense>
    </div>
  );
}

const STYLES = `
  body { margin: 0; font: 14px sans-serif; }
  .slot { height: 120px; } .slot .slot { height: 40px; }
  i { display: block; height: 100%; }
  p { height: 20px; margin: 0; }
  h1 { font-size: 8px; height: 40px; margin: 0; overflow: hidden; }
`;

function Content({data}) {
  return (
    <main {...listen('main')}>
      {/* WebKit doesn't show a page that's still loading before it has some text. */}
      <h1>{'A page that is still loading. '.repeat(12)}</h1>
      <nav {...listen('nav')}>
        <a href="#there" {...listen('link')}>
          Link
        </a>
        <Counter id="first" />
        <Checkbox id="check" />
      </nav>
      <Field id="text" />
      <Field id="area" type="textarea" />
      <Form id="form" />
      <Boundary id="outer" data={data}>
        <Boundary id="inner" data={data} />
      </Boundary>
      {/* The server has this right away, but the client still has to load its code. */}
      <Boundary id="lazy" data={data} />
      <Boundary id="other" data={data} />
      {Array.from({length: 5}, (_, i) => (
        <p key={i}>Paragraph {i}</p>
      ))}
      <Counter id="last" />
    </main>
  );
}

export function UsedPage({isDocument, data}) {
  return isDocument ? (
    <html lang="en">
      <head>
        <title>Loading</title>
        <style>{STYLES}</style>
      </head>
      <body>
        <Content data={data} />
      </body>
    </html>
  ) : (
    <>
      <style>{STYLES}</style>
      <Content data={data} />
    </>
  );
}

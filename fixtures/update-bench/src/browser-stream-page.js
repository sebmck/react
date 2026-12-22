import {Suspense, use, useEffect, useState} from 'react';

function Counter({id, children}) {
  const [count, setCount] = useState(0);
  return (
    <button
      id={id}
      onClick={() => {
        globalThis.log.push(`click ${id}`);
        setCount(it => it + 1);
      }}>
      {children} {count}
    </button>
  );
}

function Late({promise}) {
  return <Counter id="late">{use(promise)}</Counter>;
}

function LateText({promise}) {
  return <p>{use(promise)}</p>;
}

export function StreamedApp({promises}) {
  const [text, setText] = useState('');
  useEffect(() => {
    globalThis.log.push('hydrated');
  }, []);
  return (
    <main>
      <input
        id="early"
        value={text}
        onChange={event => {
          globalThis.log.push(`change ${event.target.value}`);
          setText(event.target.value);
        }}
      />
      <Counter id="counter">counter</Counter>
      <p id="text">{text}</p>
      <Suspense fallback={<i>waiting</i>}>
        <Late promise={promises[0]} />
        <Suspense fallback={<i>waiting more</i>}>
          <LateText promise={promises[1]} />
        </Suspense>
      </Suspense>
      <select id="select" defaultValue="b">
        <option>a</option>
        <option>b</option>
      </select>
    </main>
  );
}

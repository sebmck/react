import {Suspense, use, useEffect, useState} from 'react';

function Counter({name}) {
  const [count, setCount] = useState(0);
  useEffect(() => {
    globalThis.log?.push('effect ' + name);
  }, [name]);
  return (
    <button id={name} onClick={() => setCount(count + 1)}>
      {name} {count}
    </button>
  );
}

function Slow({promise}) {
  use(promise);
  return (
    <section>
      <Counter name="slow" />
    </section>
  );
}

// `missing` renders something at the end that the server didn't.
function Content({promise, missing}) {
  return (
    <>
      <header>
        <h1>A title that's long enough to be cut in half</h1>
        <Counter name="first" />
      </header>
      <main>
        {Array.from({length: 20}, (_, i) => (
          <p key={i}>
            Paragraph <b>{i}</b>, and some text after it.
          </p>
        ))}
        <Suspense fallback={<i>Loading</i>}>
          <Slow promise={promise} />
        </Suspense>
        <Counter name="last" />
        {missing ? <u>only on the client</u> : null}
      </main>
    </>
  );
}

export function Page({isDocument, ...props}) {
  return isDocument ? (
    <html lang="en">
      <head>
        <title>Loading</title>
        <script async={true} src="/client.js" />
      </head>
      <body>
        <Content {...props} />
      </body>
    </html>
  ) : (
    <Content {...props} />
  );
}

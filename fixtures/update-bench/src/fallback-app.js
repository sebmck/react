import {Suspense, use, useEffect, useState} from 'react';
import {browser} from 'react-dom';

const isServer = typeof document === 'undefined';

function Content({kind, promise}) {
  if (isServer) {
    if (kind === 'browser') {
      use(browser());
    }
    if (kind === 'error') {
      throw new Error('on the server');
    }
  }
  return <b>{use(promise)}</b>;
}

// What someone notices if it starts over: an animation, and what an iframe loaded.
function Fallback() {
  const [clicks, setClicks] = useState(0);
  const [effects, setEffects] = useState(0);
  useEffect(() => setEffects(count => count + 1), []);
  return (
    <div id="fallback">
      <div id="spinner" />
      <iframe srcDoc="<script>parent.iframeLoads++</script>" />
      <button onClick={() => setClicks(clicks + 1)}>
        {clicks} clicks, {effects} effects
      </button>
    </div>
  );
}

export function App({kind, promise}) {
  return (
    <main>
      <h1>{kind}</h1>
      <Suspense fallback={<Fallback />}>
        <Content kind={kind} promise={promise} />
      </Suspense>
    </main>
  );
}

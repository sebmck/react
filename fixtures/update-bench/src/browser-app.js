import {
  Activity,
  Suspense,
  ViewTransition,
  startTransition,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import {createPortal, flushSync} from 'react-dom';
import {createRoot} from 'react-dom/client';

// What browsers do differently: the focus, the selection, the mouse, media, and view
// transitions. check-browsers.js uses these pages like a person would.
const log = (window.log = []);
const set = (window.set = {});

function useWindowState(name, initial) {
  const [value, setValue] = useState(initial);
  set[name] = next => flushSync(() => setValue(next));
  set[name + 'InTransition'] = next => startTransition(() => setValue(next));
  return value;
}

const logEvent = event =>
  log.push(`${event.type} ${event.target.id || event.target.tagName}`);
const logCurrent = event =>
  log.push(`${event.type} ${event.currentTarget.id || 'none'}`);

// A WAV file with two seconds of silence, because every browser can play that.
function createSound() {
  const samples = 16000;
  const bytes = new Uint8Array(44 + samples);
  const view = new DataView(bytes.buffer);
  const write = (offset, text) =>
    [...text].forEach((it, i) => view.setUint8(offset + i, it.charCodeAt(0)));
  write(0, 'RIFF');
  view.setUint32(4, 36 + samples, true);
  write(8, 'WAVEfmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, 8000, true);
  view.setUint32(28, 8000, true);
  view.setUint16(32, 1, true);
  view.setUint16(34, 8, true);
  write(36, 'data');
  view.setUint32(40, samples, true);
  bytes.fill(128, 44);
  return URL.createObjectURL(new Blob([bytes], {type: 'audio/wav'}));
}

const cases = {
  // Rows with a component and rows of plain elements take different ways through React.
  focusInList() {
    const keys = useWindowState('keys', ['a', 'b', 'c', 'd', 'e']);
    const count = useWindowState('count', 0);
    return (
      <div onFocus={logEvent} onBlur={logEvent} data-count={count}>
        {keys.map(key => (
          <p key={key}>
            <input id={key} defaultValue={'text ' + key} />
            <b>{count}</b>
          </p>
        ))}
      </div>
    );
  },
  focusInRows() {
    const keys = useWindowState('keys', ['a', 'b', 'c', 'd', 'e']);
    const count = useWindowState('count', 0);
    return (
      <div onFocus={logEvent} onBlur={logEvent}>
        {keys.map(key => (
          <Row key={key} id={key} count={count} />
        ))}
      </div>
    );
  },
  selectionInText() {
    const keys = useWindowState('keys', ['a', 'b', 'c']);
    const count = useWindowState('count', 0);
    return (
      <div onSelect={logEvent}>
        <i>{count}</i>
        {keys.map(key => (
          <p key={key} id={key}>
            some text in {key}
          </p>
        ))}
        <div id="editable" contentEditable suppressContentEditableWarning>
          editable text
        </div>
        <textarea id="textarea" defaultValue={'one\ntwo\nthree'} />
      </div>
    );
  },
  mouse() {
    const isShown = useWindowState('shown', true);
    const box = {width: 80, height: 40, display: 'block'};
    const handlers = {
      onMouseEnter: logCurrent,
      onMouseLeave: logCurrent,
      onPointerEnter: logCurrent,
      onPointerLeave: logCurrent,
    };
    return (
      <div id="outer" style={{padding: 20, width: 300}} {...handlers}>
        <div id="first" style={box} {...handlers}>
          <span id="inner" style={{...box, height: 20}} {...handlers} />
        </div>
        {isShown && <div id="removed" style={box} {...handlers} />}
        <div id="last" style={box} {...handlers} />
        {createPortal(
          <div
            id="portal"
            style={{...box, position: 'fixed', top: 300, left: 0}}
            {...handlers}
          />,
          document.body
        )}
      </div>
    );
  },
  disabledButtons() {
    const style = {
      width: 100,
      height: 40,
      margin: 0,
      padding: 0,
      border: 0,
      display: 'block',
    };
    const handlers = {onMouseEnter: logCurrent, onMouseLeave: logCurrent};
    return (
      <div>
        <div id="wrapper" {...handlers}>
          <button id="disabled" disabled style={style} {...handlers}>
            disabled
          </button>
        </div>
        <button id="enabled" style={style} {...handlers}>
          enabled
        </button>
        <button id="disabled-too" disabled style={style}>
          disabled
        </button>
        <div id="after" style={style} {...handlers} />
      </div>
    );
  },
  touch() {
    const names = [
      'onTouchStart',
      'onTouchEnd',
      'onPointerDown',
      'onPointerUp',
      'onMouseDown',
      'onClick',
      'onClickCapture',
    ];
    const handlers = Object.fromEntries(names.map(name => [name, logCurrent]));
    return (
      <div id="outer" {...handlers}>
        <button id="button" {...handlers}>
          tap
        </button>
      </div>
    );
  },
  textEvents() {
    const names = [
      'onCompositionStart',
      'onCompositionUpdate',
      'onCompositionEnd',
      'onBeforeInput',
      'onInput',
      'onChange',
      'onKeyDown',
      'onKeyUp',
      'onPaste',
    ];
    const handlers = Object.fromEntries(
      names.map(name => [
        name,
        event => log.push(`${name} ${event.data ?? event.key ?? ''}`),
      ])
    );
    return (
      <>
        <input id="input" {...handlers} />
        <div
          id="editable"
          contentEditable
          suppressContentEditableWarning
          {...handlers}
        />
      </>
    );
  },
  otherEvents() {
    return (
      <div
        onScroll={() => log.push('bubbled scroll')}
        onWheel={() => log.push('wheel')}>
        <div
          id="scroller"
          style={{height: 50, width: 100, overflow: 'auto'}}
          onScroll={() => log.push('scroll')}
          onScrollEnd={() => log.push('scrollend')}>
          <div style={{height: 500}} />
        </div>
        <details id="details" onToggle={() => log.push('toggle')}>
          <summary id="summary">more</summary>text
        </details>
        <button
          id="menu"
          onContextMenu={() => log.push('contextmenu')}
          onDoubleClick={() => log.push('dblclick')}
          onAuxClick={() => log.push('auxclick')}>
          menu
        </button>
        <dialog
          id="dialog"
          onClose={() => log.push('close')}
          onCancel={() => log.push('cancel')}>
          <input id="in-dialog" autoFocus />
        </dialog>
        <div
          id="animated"
          onAnimationEnd={() => log.push('animationend')}
          onTransitionEnd={() => log.push('transitionend')}
        />
      </div>
    );
  },
  media() {
    const keys = useWindowState('keys', ['a', 'video', 'b', 'iframe', 'c']);
    const count = useWindowState('count', 0);
    const [sound] = useState(createSound);
    return (
      <div data-count={count}>
        {keys.map(key => (
          <div key={key} title={String(count)}>
            {key === 'video' ? (
              <video
                id="video"
                src={sound}
                muted
                loop
                autoPlay
                onPause={() => log.push('pause')}
              />
            ) : key === 'iframe' ? (
              <iframe
                id="iframe"
                srcDoc="<p>inside</p>"
                onLoad={() => log.push('load')}
              />
            ) : (
              key
            )}
          </div>
        ))}
      </div>
    );
  },
  activity() {
    const mode = useWindowState('mode', 'visible');
    const count = useWindowState('count', 0);
    return (
      <Activity mode={mode}>
        <Child count={count} />
      </Activity>
    );
  },
  suspense() {
    const promise = useWindowState('promise', null);
    return (
      <Suspense fallback={<i id="fallback">waiting</i>}>
        <input id="kept" defaultValue="x" />
        <Loaded promise={promise} />
      </Suspense>
    );
  },
  viewTransition() {
    const keys = useWindowState('keys', ['a', 'b']);
    const isLarge = useWindowState('large', false);
    const logType = name => instance => {
      const names = document
        .getAnimations()
        .map(it => it.effect.pseudoElement)
        .filter(it => it?.startsWith('::view-transition'));
      log.push(`${name} ${instance.name} ${names.length > 0}`);
    };
    return (
      <>
        <style>{'::view-transition-group(*) {animation-duration: 50ms}'}</style>
        {keys.map(key => (
          <ViewTransition
            key={key}
            name={'row-' + key}
            onEnter={logType('enter')}
            onExit={logType('exit')}
            onUpdate={logType('update')}>
            <p id={key}>{key}</p>
          </ViewTransition>
        ))}
        {isLarge ? (
          <section>
            <ViewTransition name="shared" onShare={logType('share')}>
              <h1 id="shared">shared</h1>
            </ViewTransition>
          </section>
        ) : (
          <ViewTransition name="shared" onShare={logType('share')}>
            <h4 id="shared">shared</h4>
          </ViewTransition>
        )}
      </>
    );
  },
  layout() {
    const count = useWindowState('count', 0);
    const ref = useRef(null);
    useLayoutEffect(() => {
      log.push(
        `width ${Math.round(ref.current.getBoundingClientRect().width)}`
      );
    });
    return (
      <div ref={ref} style={{width: 50 + count * 10, zIndex: count}}>
        <svg viewBox="0 0 10 10" width="20">
          <path d="M0 0" strokeWidth={count} />
          <foreignObject>
            <p>{count}</p>
          </foreignObject>
        </svg>
        <math>
          <mi>{count}</mi>
        </math>
        <progress value={count} max="5" />
        <template>
          <i>{count}</i>
        </template>
      </div>
    );
  },
  selectWithMouseUp() {
    const [title, setTitle] = useState('');
    const [value, setValue] = useState('a');
    const update = () => setTitle(String(Math.random()));
    return (
      <div data-title={title}>
        <select
          id="list"
          size={3}
          title={title}
          value={value}
          onMouseDown={update}
          onMouseUp={update}
          onPointerUp={update}
          onFocus={update}
          onKeyDown={update}
          onChange={event => setValue(event.target.value)}>
          <option id="option-a">a</option>
          <option id="option-b">b</option>
          <option id="option-c">c</option>
        </select>
        <output id="value">{value}</output>
      </div>
    );
  },
  movedIframe() {
    const keys = useWindowState('keys', ['frame', 'x', 'y']);
    const ref = useRef(null);
    useEffect(() => {
      ref.current.addEventListener('load', () => log.push('native load'));
    }, []);
    return keys.map(key =>
      key === 'frame' ? (
        <iframe
          key={key}
          ref={ref}
          srcDoc="<p>inside</p>"
          onLoad={() => log.push('onLoad')}
        />
      ) : (
        <p key={key}>{key}</p>
      )
    );
  },
  // A root in the page of an iframe that's gone. Its document has no window anymore.
  removedIframe() {
    const ref = useRef(null);
    useEffect(() => {
      const root = createRoot(ref.current.contentDocument.body);
      window.inside = ref.current.contentDocument;
      window.unmountInside = () => root.unmount();
      flushSync(() => root.render(<InsideOfIframe />));
    }, []);
    return <iframe ref={ref} id="frame" />;
  },
  // Rows of a dialog that's in an iframe, and shapes in an SVG. Both are portals, so what's
  // added there has to be created in another document and namespace than what's around them.
  rowsInPortals() {
    const keys = useWindowState('keys', ['a', 'b', 'c']);
    const frame = useRef(null);
    const svg = useRef(null);
    const [containers, setContainers] = useState(null);
    useLayoutEffect(() => {
      setContainers([frame.current.contentDocument.body, svg.current]);
    }, []);
    return (
      <div onFocus={logEvent} onBlur={logEvent} onClick={logEvent}>
        <iframe ref={frame} id="frame" />
        <svg ref={svg} id="svg" width="200" height="50" />
        {containers !== null &&
          createPortal(
            <ul>
              {keys.map(key => (
                <RowInIframe key={key} name={key} count={keys.length} />
              ))}
            </ul>,
            containers[0]
          )}
        {containers !== null &&
          createPortal(
            <g>
              {keys.map((key, i) => (
                <g key={key} id={'shape-' + key}>
                  <circle cx={20 + i * 40} cy="20" r="15" />
                  <foreignObject width="10" height="10">
                    <b>{key}</b>
                  </foreignObject>
                </g>
              ))}
            </g>,
            containers[1]
          )}
      </div>
    );
  },
};

function RowInIframe({name, count}) {
  const ref = useRef(null);
  useLayoutEffect(() => {
    const node = ref.current;
    const isInside = node.ownerDocument === window.frame.contentDocument;
    log.push(`mount ${name} ${isInside} ${node.isConnected}`);
    return () => log.push(`unmount ${name}`);
  }, [name]);
  return (
    <li ref={ref} id={'row-' + name}>
      <input id={'input-' + name} defaultValue={name} />
      <i>{count}</i>
    </li>
  );
}

function InsideOfIframe() {
  const keys = useWindowState('insideKeys', ['a', 'b']);
  useLayoutEffect(() => {
    log.push('commit ' + keys);
  }, [keys]);
  useEffect(() => () => log.push('cleanup'), []);
  return (
    <main onFocus={logEvent} onBlur={logEvent}>
      {keys.map(key => (
        <p key={key} onMouseEnter={logCurrent}>
          <input id={'input-' + key} defaultValue={key} />
        </p>
      ))}
      <input id="controlled" value={keys.join()} onChange={logEvent} />
      <select value={keys[0]} onChange={logEvent}>
        {keys.map(key => (
          <option key={key}>{key}</option>
        ))}
      </select>
      <x-inside keys={keys} />
    </main>
  );
}

function Row({id, count}) {
  const [own] = useState(id);
  return (
    <p>
      <input id={own} defaultValue={'text ' + id} />
      <b>{count}</b>
    </p>
  );
}

function Child({count}) {
  useEffect(() => {
    log.push('effect');
    return () => log.push('cleanup');
  }, []);
  return (
    <div id="child" style={{height: 40, overflow: 'auto'}}>
      <input id="kept" defaultValue="x" />
      <div style={{height: 300}}>{count}</div>
    </div>
  );
}

function Loaded({promise}) {
  if (promise !== null && !promise.isDone) {
    throw promise;
  }
  return <b id="loaded">loaded</b>;
}
window.suspend = () => {
  let resolve;
  const promise = new Promise(it => (resolve = it));
  window.finish = () => {
    promise.isDone = true;
    resolve();
  };
  set.promise(promise);
};

window.mount = name => {
  const App = cases[name];
  flushSync(() => createRoot(document.getElementById('root')).render(<App />));
};

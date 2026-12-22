import {
  Suspense,
  ViewTransition,
  startTransition,
  unstable_startGestureTransition as startGestureTransition,
  use,
  useLayoutEffect,
  useOptimistic,
  useState,
} from 'react';
import {flushSync} from 'react-dom';
import {createRoot} from 'react-dom/client';

// Several apps on one page, each with a box that moves when it changes.
const setters = [];
const optimisticSetters = [];
const roots = [];
const errors = [];

function Styled({index, count}) {
  return (
    <link
      rel="stylesheet"
      href={`/slow.css?${index}-${count}`}
      precedence="default"
    />
  );
}

function App({index}) {
  const [ownState, setState] = useState({count: 0});
  const [state, setOptimisticState] = useOptimistic(ownState);
  setters[index] = setState;
  optimisticSetters[index] = setOptimisticState;
  const {count, data, image, stylesheet, onShow} = state;
  if (data) {
    use(data);
  }
  useLayoutEffect(() => onShow?.(), [onShow]);
  return (
    <ViewTransition>
      <div className="box" data-index={index} style={{width: 50 + count * 20}}>
        {count}
        {image ? <img src={`/slow.png?${index}-${count}`} /> : null}
        {stylesheet ? <Styled index={index} count={count} /> : null}
      </div>
    </ViewTransition>
  );
}

window.app = {
  roots,
  errors,
  mount(count) {
    for (let index = 0; index < count; index++) {
      const container = document.body.appendChild(
        document.createElement('div')
      );
      const root = createRoot(container, {
        onRecoverableError: error => errors.push(error.message),
        onUncaughtError: error => errors.push(error.message),
      });
      roots.push(root);
      flushSync(() =>
        root.render(
          <Suspense fallback="loading">
            <App index={index} />
          </Suspense>
        )
      );
    }
  },
  update(index, state) {
    startTransition(() => setters[index](state));
  },
  // Returns a function that ends the gesture, which goes back to the old state.
  startGesture(index, state) {
    return startGestureTransition(document.timeline, () =>
      optimisticSetters[index](state)
    );
  },
  // Like a router, which finishes a navigation some time after the page is there.
  navigate(index, state, delay) {
    const show = onShow =>
      startTransition(() => setters[index]({...state, onShow}));
    if (!window.navigation) {
      show();
      return;
    }
    navigation.addEventListener('navigate', event => {
      if (event.info === 'router') {
        event.intercept({
          handler: () =>
            new Promise(resolve => show(() => setTimeout(resolve, delay))),
        });
      }
    });
    navigation.navigate('#next', {info: 'router'});
  },
  updateSync(index, state) {
    flushSync(() => setters[index](state));
  },
  read() {
    return Array.from(document.querySelectorAll('.box'), box =>
      Number(box.textContent)
    );
  },
};

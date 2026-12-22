/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @emails react-core
 */

'use strict';

// A compiler tells React which Action continues after an `await`. The async
// functions in here are what it prints for code like this:
//
//   async () => {
//     await work('save');
//     setSaved(true);
//   }
//
// In most tests another Action is running at the same time. Without a compiler,
// an update after an `await` could be part of either of them.
describe('ReactDOMCompiledActions', () => {
  let act;
  let assertConsoleErrorDev;
  let captureAction;
  let container;
  let pauseAction;
  let pendingWork;
  let React;
  let ReactDOMClient;
  let resumeAction;
  let startTransition;
  let useActionState;
  let useOptimistic;
  let useState;
  let useTransition;

  beforeEach(() => {
    jest.resetModules();
    global.IS_REACT_ACT_ENVIRONMENT = true;
    React = require('react');
    ({
      captureAction,
      pauseAction,
      resumeAction,
    } = require('react/compiler-runtime'));
    ReactDOMClient = require('react-dom/client');
    act = require('internal-test-utils').act;
    assertConsoleErrorDev =
      require('internal-test-utils').assertConsoleErrorDev;
    startTransition = React.startTransition;
    useActionState = React.useActionState;
    useOptimistic = React.useOptimistic;
    useState = React.useState;
    useTransition = React.useTransition;
    pendingWork = new Map();
    container = document.createElement('div');
    document.body.appendChild(container);
  });

  afterEach(() => {
    document.body.removeChild(container);
  });

  // Returns a promise that settles when the test calls `finish` or `fail` with
  // the same name.
  function work(name) {
    return new Promise((resolve, reject) => {
      pendingWork.set(name, {resolve, reject});
    });
  }

  async function finish(name) {
    const {resolve} = pendingWork.get(name);
    pendingWork.delete(name);
    await act(() => resolve());
  }

  async function fail(name) {
    const {reject} = pendingWork.get(name);
    pendingWork.delete(name);
    await act(() => reject(new Error(name)));
  }

  async function click(id) {
    await act(() => document.getElementById(id).click());
  }

  function text(id) {
    return document.getElementById(id).textContent;
  }

  async function render(element) {
    const root = ReactDOMClient.createRoot(container);
    await act(() => root.render(element));
    return root;
  }

  // Updates its state after an await, and then waits once more.
  function SaveButton({id}) {
    const [saves, setSaves] = useState(0);
    const [isPending, start] = useTransition();
    return (
      <button
        id={id}
        onClick={() =>
          start(async () => {
            const action = captureAction();
            try {
              resumeAction(action, await pauseAction(action, work(id + ' 1')));
              setSaves(count => count + 1);
              resumeAction(action, await pauseAction(action, work(id + ' 2')));
            } finally {
              pauseAction(action);
            }
          })
        }>
        {isPending ? 'saving' : 'saved'} {saves}
      </button>
    );
  }

  // Nothing in here says when it finishes, so updates that could be part of any
  // Action wait for it.
  function SlowButton() {
    const [isPending, start] = useTransition();
    return (
      <button id="slow" onClick={() => start(() => work('slow'))}>
        {isPending ? 'pending' : 'idle'}
      </button>
    );
  }

  it('keeps overlapping Actions apart that finish in the other order', async () => {
    await render(
      <>
        <SaveButton id="first" />
        <SaveButton id="second" />
      </>,
    );
    await click('first');
    await click('second');
    await finish('first 1');
    await finish('second 1');
    // Neither of the updates is shown before its own Action has finished.
    expect(text('first')).toBe('saving 0');
    expect(text('second')).toBe('saving 0');

    await finish('second 2');
    expect(text('first')).toBe('saving 0');
    expect(text('second')).toBe('saved 1');

    await finish('first 2');
    expect(text('first')).toBe('saved 1');
    expect(text('second')).toBe('saved 1');
  });

  it('knows the Action of a Transition that starts after an await', async () => {
    function App() {
      const [name, setName] = useState('old');
      return (
        <button
          id="rename"
          onClick={() =>
            startTransition(async () => {
              const action = captureAction();
              try {
                resumeAction(action, await pauseAction(action, work('1')));
                startTransition(() => setName('new'));
                resumeAction(action, await pauseAction(action, work('2')));
              } finally {
                pauseAction(action);
              }
            })
          }>
          {name}
        </button>
      );
    }
    await render(
      <>
        <SlowButton />
        <App />
      </>,
    );
    await click('slow');
    await click('rename');
    await finish('1');
    expect(text('rename')).toBe('old');
    await finish('2');
    expect(text('rename')).toBe('new');
    expect(text('slow')).toBe('pending');
  });

  it('knows the Action in the async functions that it calls', async () => {
    let setName;
    async function send() {
      const action = captureAction();
      try {
        resumeAction(action, await pauseAction(action, work('send')));
        setName('sent');
      } finally {
        pauseAction(action);
      }
    }
    async function save() {
      const action = captureAction();
      try {
        resumeAction(action, await pauseAction(action, work('save')));
        // This is captured while the Action continues, and not when it starts.
        const sending = send();
        // The other function has stopped, but this one didn't.
        setName('sending');
        resumeAction(action, await pauseAction(action, sending));
        resumeAction(action, await pauseAction(action, work('end')));
      } finally {
        pauseAction(action);
      }
    }
    function App() {
      const [name, _setName] = useState('old');
      setName = _setName;
      return (
        <button id="rename" onClick={() => startTransition(save)}>
          {name}
        </button>
      );
    }
    await render(
      <>
        <SlowButton />
        <App />
      </>,
    );
    await click('slow');
    await click('rename');
    await finish('save');
    expect(text('rename')).toBe('old');
    await finish('send');
    expect(text('rename')).toBe('old');
    await finish('end');
    expect(text('rename')).toBe('sent');
    expect(text('slow')).toBe('pending');
  });

  it('shows an Action that starts after an await together with the outer one', async () => {
    function App() {
      const [outer, setOuter] = useState(0);
      const [inner, setInner] = useState(0);
      const [isInnerPending, startInner] = useTransition();
      return (
        <>
          <button
            id="start"
            onClick={() =>
              startTransition(async () => {
                const action = captureAction();
                try {
                  resumeAction(
                    action,
                    await pauseAction(action, work('outer 1')),
                  );
                  startInner(async () => {
                    const innerAction = captureAction();
                    try {
                      resumeAction(
                        innerAction,
                        await pauseAction(innerAction, work('inner')),
                      );
                      setInner(1);
                    } finally {
                      pauseAction(innerAction);
                    }
                  });
                  setOuter(1);
                  resumeAction(
                    action,
                    await pauseAction(action, work('outer 2')),
                  );
                } finally {
                  pauseAction(action);
                }
              })
            }
          />
          <b id="state">
            {outer} {inner} {isInnerPending ? 'pending' : 'idle'}
          </b>
        </>
      );
    }
    await render(
      <>
        <SlowButton />
        <App />
      </>,
    );
    await click('slow');
    await click('start');
    await finish('outer 1');
    expect(text('state')).toBe('0 0 pending');
    await finish('outer 2');
    expect(text('state')).toBe('0 0 pending');
    await finish('inner');
    expect(text('state')).toBe('1 1 idle');
    expect(text('slow')).toBe('pending');
  });

  it('continues an Action that calls the function of its own useTransition', async () => {
    function App() {
      const [name, setName] = useState('old');
      const [isPending, start] = useTransition();
      return (
        <button
          id="rename"
          onClick={() =>
            start(async () => {
              const action = captureAction();
              try {
                resumeAction(action, await pauseAction(action, work('1')));
                start(() => setName('new'));
                resumeAction(action, await pauseAction(action, work('2')));
              } finally {
                pauseAction(action);
              }
            })
          }>
          {name} {isPending ? 'pending' : 'idle'}
        </button>
      );
    }
    await render(
      <>
        <SlowButton />
        <App />
      </>,
    );
    await click('slow');
    await click('rename');
    await finish('1');
    expect(text('rename')).toBe('old pending');
    await finish('2');
    expect(text('rename')).toBe('new idle');
    expect(text('slow')).toBe('pending');
  });

  it('is part of its own Action when it starts something in the queue of another', async () => {
    let start;
    function Shared() {
      const [isPending, _start] = useTransition();
      start = _start;
      return <b id="shared">{isPending ? 'pending' : 'idle'}</b>;
    }
    function App() {
      const [name, setName] = useState('old');
      return (
        <>
          <button id="other" onClick={() => start(() => work('other'))} />
          <button
            id="rename"
            onClick={() =>
              startTransition(async () => {
                const action = captureAction();
                try {
                  resumeAction(action, await pauseAction(action, work('1')));
                  start(() => setName('new'));
                  resumeAction(action, await pauseAction(action, work('2')));
                } finally {
                  pauseAction(action);
                }
              })
            }>
            {name}
          </button>
        </>
      );
    }
    await render(
      <>
        <Shared />
        <App />
      </>,
    );
    await click('other');
    await click('rename');
    await finish('1');
    await finish('other');
    // Without knowing the Action, this would have been part of the other one.
    expect(text('rename')).toBe('old');
    expect(text('shared')).toBe('pending');
    await finish('2');
    expect(text('rename')).toBe('new');
    expect(text('shared')).toBe('idle');
  });

  it('keeps the Action when an await throws', async () => {
    function App() {
      const [error, setError] = useState('none');
      return (
        <button
          id="save"
          onClick={() =>
            startTransition(async () => {
              const action = captureAction();
              try {
                try {
                  resumeAction(action, await pauseAction(action, work('1')));
                } catch (x) {
                  resumeAction(action);
                  setError(x.message);
                }
                resumeAction(action, await pauseAction(action, work('2')));
              } finally {
                pauseAction(action);
              }
            })
          }>
          {error}
        </button>
      );
    }
    await render(
      <>
        <SlowButton />
        <App />
      </>,
    );
    await click('slow');
    await click('save');
    await fail('1');
    expect(text('save')).toBe('none');
    await finish('2');
    expect(text('save')).toBe('1');
    expect(text('slow')).toBe('pending');
  });

  it('shows the error of an Action that throws after an await', async () => {
    class ErrorBoundary extends React.Component {
      state = {error: null};
      static getDerivedStateFromError(error) {
        return {error};
      }
      render() {
        return this.state.error !== null ? (
          <b id="error">{this.state.error.message}</b>
        ) : (
          this.props.children
        );
      }
    }
    let setOther;
    function Other() {
      const [other, _setOther] = useState(0);
      setOther = _setOther;
      return <b id="other">{other}</b>;
    }
    function App() {
      const [name, setName] = useState('old');
      const [, start] = useTransition();
      return (
        <button
          id="rename"
          onClick={() =>
            start(async () => {
              const action = captureAction();
              try {
                resumeAction(action, await pauseAction(action, work('1')));
                // This is a part of the same Action, so it doesn't hide the error.
                start(() => setName('new'));
                throw new Error('Oops');
              } finally {
                pauseAction(action);
              }
            })
          }>
          {name}
        </button>
      );
    }
    await render(
      <>
        <SlowButton />
        <Other />
        <ErrorBoundary>
          <App />
        </ErrorBoundary>
      </>,
    );
    await click('slow');
    await click('rename');
    await finish('1');
    expect(text('error')).toBe('Oops');
    expect(text('slow')).toBe('pending');
    // Nothing is left of the Action.
    await act(() => setOther(1));
    expect(text('other')).toBe('1');
  });

  it('does not wait for other Actions when its own has finished already', async () => {
    let setName;
    let log = null;
    async function sendLog() {
      const action = captureAction();
      try {
        resumeAction(action, await pauseAction(action, work('log')));
        setName('logged');
        startTransition(() => {
          log = 'done';
          setName(name => name + '!');
        });
      } finally {
        pauseAction(action);
      }
    }
    function App() {
      const [name, _setName] = useState('old');
      setName = _setName;
      return (
        <button
          id="rename"
          onClick={() =>
            startTransition(async () => {
              const action = captureAction();
              try {
                // Nothing waits for this.
                sendLog();
                resumeAction(action, await pauseAction(action, work('1')));
                setName('new');
              } finally {
                pauseAction(action);
              }
            })
          }>
          {name}
        </button>
      );
    }
    await render(
      <>
        <SlowButton />
        <App />
      </>,
    );
    await click('rename');
    await click('slow');
    await finish('1');
    expect(text('rename')).toBe('new');
    expect(text('slow')).toBe('pending');
    await finish('log');
    expect(log).toBe('done');
    expect(text('rename')).toBe('logged!');
    expect(text('slow')).toBe('pending');
  });

  it('does not make a Transition out of code that has no Action', async () => {
    function App() {
      const [name, setName] = useState('old');
      return (
        <button
          id="rename"
          onClick={async () => {
            const action = captureAction();
            try {
              resumeAction(action, await pauseAction(action, work('1')));
              setName('new');
            } finally {
              pauseAction(action);
            }
          }}>
          {name}
        </button>
      );
    }
    await render(
      <>
        <SlowButton />
        <App />
      </>,
    );
    await click('slow');
    await click('rename');
    await finish('1');
    expect(text('rename')).toBe('new');
  });

  // The event handler isn't an Action, but it starts one after an await.
  function SaveAfterCheckButton({id}) {
    const [saves, setSaves] = useState(0);
    return (
      <button
        id={id}
        onClick={async () => {
          const action = captureAction();
          try {
            resumeAction(action, await pauseAction(action, work(id + ' 1')));
            startTransition(async () => {
              const saveAction = captureAction();
              try {
                resumeAction(
                  saveAction,
                  await pauseAction(saveAction, work(id + ' 2')),
                );
                setSaves(count => count + 1);
                resumeAction(
                  saveAction,
                  await pauseAction(saveAction, work(id + ' 3')),
                );
              } finally {
                pauseAction(saveAction);
              }
            });
          } finally {
            pauseAction(action);
          }
        }}>
        {saves}
      </button>
    );
  }

  it('starts an independent Action after an await in an event handler', async () => {
    await render(
      <>
        <SlowButton />
        <SaveAfterCheckButton id="save" />
      </>,
    );
    await click('slow');
    await click('save');
    await finish('save 1');
    await finish('save 2');
    expect(text('save')).toBe('0');
    await finish('save 3');
    expect(text('save')).toBe('1');
    expect(text('slow')).toBe('pending');
  });

  it('starts an independent Transition after an await in an event handler', async () => {
    let setName;
    async function load() {
      const action = captureAction();
      try {
        resumeAction(action, await pauseAction(action, work('load')));
        startTransition(() => setName('loaded'));
        throw new Error('Oops');
      } finally {
        pauseAction(action);
      }
    }
    function App() {
      const [name, _setName] = useState('old');
      setName = _setName;
      return (
        <button
          id="load"
          onClick={async () => {
            const action = captureAction();
            try {
              resumeAction(action, await pauseAction(action, work('1')));
              try {
                // This is captured outside of the event, but we still know.
                resumeAction(action, await pauseAction(action, load()));
              } catch (error) {
                resumeAction(action);
                startTransition(() => setName(n => n + ' ' + error.message));
              } finally {
                resumeAction(action);
                startTransition(() => setName(n => n + '!'));
              }
            } finally {
              pauseAction(action);
            }
          }}>
          {name}
        </button>
      );
    }
    await render(
      <>
        <SlowButton />
        <App />
      </>,
    );
    await click('slow');
    await click('load');
    await finish('1');
    await finish('load');
    expect(text('load')).toBe('loaded Oops!');
    expect(text('slow')).toBe('pending');
  });

  it('does not affect code that runs after an event handler without an Action', async () => {
    let setName;
    function App() {
      const [name, _setName] = useState('old');
      setName = _setName;
      return (
        <button
          id="check"
          onClick={async () => {
            const action = captureAction();
            try {
              resumeAction(action, await pauseAction(action, work('1')));
              // This function isn't compiled, so we don't know what it's part of.
              Promise.resolve().then(() =>
                startTransition(() => setName('new')),
              );
              resumeAction(action, await pauseAction(action, work('2')));
            } finally {
              pauseAction(action);
            }
          }}>
          {name}
        </button>
      );
    }
    await render(
      <>
        <SlowButton />
        <App />
      </>,
    );
    await click('slow');
    await click('check');
    await finish('1');
    expect(text('check')).toBe('old');
    await finish('2');
    await act(() => startTransition(() => setName('newer')));
    expect(text('check')).toBe('old');
    await finish('slow');
    expect(text('check')).toBe('newer');
  });

  it('does not know the Action of a function that is called outside of an event', async () => {
    let load;
    function App() {
      const [name, setName] = useState('old');
      load = async () => {
        const action = captureAction();
        try {
          resumeAction(action, await pauseAction(action, work('load')));
          startTransition(() => setName('new'));
        } finally {
          pauseAction(action);
        }
      };
      return <b id="name">{name}</b>;
    }
    await render(
      <>
        <SlowButton />
        <App />
      </>,
    );
    await click('slow');
    // This could be code in the slow Action that isn't compiled.
    await act(() => {
      load();
    });
    await finish('load');
    expect(text('name')).toBe('old');
    await finish('slow');
    expect(text('name')).toBe('new');
  });

  it('starts an independent Action when an Action dispatches an event', async () => {
    function App() {
      const [count, setCount] = useState(0);
      const [tab, setTab] = useState('Home');
      return (
        <>
          <button
            id="outer"
            onClick={() =>
              startTransition(async () => {
                const action = captureAction();
                try {
                  resumeAction(action, await pauseAction(action, work('1')));
                  document.getElementById('about').click();
                  document.getElementById('save').click();
                  // This is still a part of the Action.
                  startTransition(() => setCount(1));
                  resumeAction(action, await pauseAction(action, work('2')));
                } finally {
                  pauseAction(action);
                }
              })
            }
          />
          <button
            id="about"
            onClick={() => startTransition(() => setTab('About'))}
          />
          <SaveAfterCheckButton id="save" />
          <b id="count">{count}</b>
          <b id="tab">{tab}</b>
        </>
      );
    }
    await render(
      <>
        <SlowButton />
        <App />
      </>,
    );
    await click('slow');
    await click('outer');
    await finish('1');
    expect(text('tab')).toBe('About');
    expect(text('count')).toBe('0');
    await finish('save 1');
    await finish('save 2');
    await finish('save 3');
    expect(text('save')).toBe('1');
    expect(text('count')).toBe('0');
    await finish('2');
    expect(text('count')).toBe('1');
    expect(text('slow')).toBe('pending');
  });

  it('works with useActionState', async () => {
    function App({id}) {
      const [step, setStep] = useState(0);
      const [state, dispatch, isPending] = useActionState(async count => {
        const action = captureAction();
        try {
          resumeAction(action, await pauseAction(action, work(id + ' 1')));
          setStep(s => s + 1);
          resumeAction(action, await pauseAction(action, work(id + ' 2')));
          return count + 1;
        } finally {
          pauseAction(action);
        }
      }, 0);
      return (
        <button id={id} onClick={() => startTransition(() => dispatch())}>
          {step} {state} {isPending ? 'pending' : 'idle'}
        </button>
      );
    }
    await render(
      <>
        <SlowButton />
        <App id="a" />
      </>,
    );
    await click('a');
    // This one waits until the first has finished. It has the lane of its own
    // event.
    await click('a');
    await click('slow');
    await finish('a 1');
    expect(text('a')).toBe('0 0 pending');
    await finish('a 2');
    await finish('a 1');
    await finish('a 2');
    expect(text('a')).toBe('2 2 idle');
    expect(text('slow')).toBe('pending');
  });

  it('knows the Action when it dispatches to useActionState after an await', async () => {
    function App() {
      const [state, dispatch] = useActionState(async count => {
        const action = captureAction();
        try {
          resumeAction(action, await pauseAction(action, work('dispatched')));
          return count + 1;
        } finally {
          pauseAction(action);
        }
      }, 0);
      return (
        <button
          id="save"
          onClick={() =>
            startTransition(async () => {
              const action = captureAction();
              try {
                resumeAction(action, await pauseAction(action, work('1')));
                dispatch();
                resumeAction(action, await pauseAction(action, work('2')));
              } finally {
                pauseAction(action);
              }
            })
          }>
          {state}
        </button>
      );
    }
    await render(
      <>
        <SlowButton />
        <App />
      </>,
    );
    await click('slow');
    await click('save');
    // Outside of an Action, this would be an error.
    await finish('1');
    await finish('dispatched');
    expect(text('save')).toBe('0');
    await finish('2');
    expect(text('save')).toBe('1');
    expect(text('slow')).toBe('pending');
  });

  it('works with the action of a form', async () => {
    function App() {
      const [name, setName] = useState('old');
      return (
        <form
          action={async formData => {
            const action = captureAction();
            try {
              resumeAction(action, await pauseAction(action, work('1')));
              setName(formData.get('name'));
              resumeAction(action, await pauseAction(action, work('2')));
            } finally {
              pauseAction(action);
            }
          }}>
          <input name="name" defaultValue="new" />
          <button id="submit" />
          <b id="name">{name}</b>
        </form>
      );
    }
    await render(
      <>
        <SlowButton />
        <App />
      </>,
    );
    await click('slow');
    await click('submit');
    await finish('1');
    expect(text('name')).toBe('old');
    await finish('2');
    expect(text('name')).toBe('new');
    expect(text('slow')).toBe('pending');
  });

  it('reverts optimistic state from after an await with its own Action', async () => {
    function App() {
      const [name, setName] = useOptimistic('saved');
      return (
        <button
          id="save"
          onClick={() =>
            startTransition(async () => {
              const action = captureAction();
              try {
                resumeAction(action, await pauseAction(action, work('1')));
                setName('saving');
                resumeAction(action, await pauseAction(action, work('2')));
              } finally {
                pauseAction(action);
              }
            })
          }>
          {name}
        </button>
      );
    }
    await render(
      <>
        <SlowButton />
        <App />
      </>,
    );
    await click('slow');
    await click('save');
    await finish('1');
    expect(text('save')).toBe('saving');
    await finish('2');
    expect(text('save')).toBe('saved');
    expect(text('slow')).toBe('pending');
  });

  it('does not affect code that runs after it', async () => {
    const setters = {};
    function Other({id}) {
      const [count, setCount] = useState(0);
      setters[id] = setCount;
      return <b id={id}>{count}</b>;
    }
    async function update() {
      // This function isn't compiled.
      await null;
      setters['after an await'](1);
      startTransition(() => setters.transition(1));
    }
    function App() {
      return (
        <button
          id="save"
          onClick={() =>
            startTransition(async () => {
              const action = captureAction();
              try {
                resumeAction(action, await pauseAction(action, work('1')));
                update();
                Promise.resolve().then(() => setters['in a callback'](1));
                resumeAction(action, await pauseAction(action, work('2')));
              } finally {
                pauseAction(action);
              }
            })
          }
        />
      );
    }
    await render(
      <>
        <SlowButton />
        <App />
        <Other id="after an await" />
        <Other id="in a callback" />
        <Other id="transition" />
      </>,
    );
    await click('slow');
    await click('save');
    await finish('1');
    // These are urgent, like without a compiler.
    expect(text('after an await')).toBe('1');
    expect(text('in a callback')).toBe('1');
    // And we don't know what this is part of.
    expect(text('transition')).toBe('0');
    await finish('2');
    expect(text('transition')).toBe('0');
    await finish('slow');
    expect(text('transition')).toBe('1');
  });

  describe('Transition types', () => {
    let viewTransitionTypes;

    beforeEach(() => {
      viewTransitionTypes = [];
      document.startViewTransition = ({update, types}) => {
        viewTransitionTypes.push(types);
        const ready = Promise.resolve().then(update);
        return {ready, finished: ready, skipTransition() {}};
      };
      // The parts of the View Transition API that React needs, since JSDOM
      // doesn't implement it.
      global.CSS = {escape: name => name};
      document.fonts = {status: 'loaded'};
      document.documentElement.getAnimations = () => [];
      document.documentElement.animate = () => ({cancel() {}});
    });

    afterEach(() => {
      delete document.startViewTransition;
      delete global.CSS;
      delete document.fonts;
      delete document.documentElement.getAnimations;
      delete document.documentElement.animate;
    });

    // @gate enableViewTransition
    it('can be added after an await', async () => {
      function App() {
        const [name, setName] = useState('old');
        return (
          <>
            <button
              id="rename"
              onClick={() =>
                startTransition(async () => {
                  const action = captureAction();
                  try {
                    React.addTransitionType('start');
                    resumeAction(action, await pauseAction(action, work('1')));
                    setName('new');
                    React.addTransitionType('renamed');
                  } finally {
                    pauseAction(action);
                  }
                })
              }
            />
            <React.ViewTransition>
              <b id="name">{name}</b>
            </React.ViewTransition>
          </>
        );
      }
      await render(
        <>
          <SlowButton />
          <App />
        </>,
      );
      await click('slow');
      await click('rename');
      await finish('1');
      expect(text('name')).toBe('new');
      expect(viewTransitionTypes).toEqual([['start', 'renamed']]);
      expect(text('slow')).toBe('pending');
    });
  });

  // @gate enableGestureTransition
  it('does not continue a gesture after an await', async () => {
    function App() {
      const [name, setName] = useState('old');
      return (
        <button
          id="rename"
          onClick={() => {
            const cancel = React.unstable_startGestureTransition({}, () => {
              (async () => {
                const action = captureAction();
                try {
                  resumeAction(action, await pauseAction(action, work('1')));
                  // This would throw during a gesture.
                  setName('new');
                } finally {
                  pauseAction(action);
                }
              })();
            });
            cancel();
          }}>
          {name}
        </button>
      );
    }
    await render(<App />);
    await click('rename');
    await finish('1');
    expect(text('rename')).toBe('new');
  });

  it('still warns about optimistic state outside of an Action', async () => {
    let setName;
    function App() {
      const [name, _setName] = useOptimistic('saved');
      setName = _setName;
      return (
        <button
          id="save"
          onClick={() =>
            startTransition(async () => {
              const action = captureAction();
              try {
                resumeAction(action, await pauseAction(action, work('1')));
              } finally {
                pauseAction(action);
              }
            })
          }>
          {name}
        </button>
      );
    }
    await render(<App />);
    await click('save');
    await finish('1');
    await act(() => setName('saving'));
    assertConsoleErrorDev([
      'An optimistic state update occurred outside a transition or ' +
        'action. To fix, move the update to an action, or wrap ' +
        'with startTransition.',
    ]);
  });
});

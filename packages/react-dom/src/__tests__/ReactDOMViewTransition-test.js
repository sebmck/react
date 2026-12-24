/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @emails react-core
 */

'use strict';

let React;
let ReactDOM;
let ReactDOMClient;
let Activity;
let Suspense;
let SuspenseList;
let ViewTransition;
let act;
let assertConsoleErrorDev;
let assertLog;
let Scheduler;
let textCache;
let startTransition;

describe('ReactDOMViewTransition', () => {
  let container;

  beforeEach(() => {
    jest.resetModules();
    React = require('react');
    ReactDOM = require('react-dom');
    ReactDOMClient = require('react-dom/client');
    Scheduler = require('scheduler');
    act = require('internal-test-utils').act;
    ({assertConsoleErrorDev, assertLog} = require('internal-test-utils'));
    Activity = React.Activity;
    Suspense = React.Suspense;
    ViewTransition = React.ViewTransition;
    startTransition = React.startTransition;
    if (gate(flags => flags.enableSuspenseList)) {
      SuspenseList = React.SuspenseList;
    }
    container = document.createElement('div');
    document.body.appendChild(container);

    textCache = new Map();
  });

  afterEach(() => {
    document.body.removeChild(container);
  });

  function resolveText(text) {
    const record = textCache.get(text);
    if (record === undefined) {
      const newRecord = {
        status: 'resolved',
        value: text,
      };
      textCache.set(text, newRecord);
    } else if (record.status === 'pending') {
      const thenable = record.value;
      record.status = 'resolved';
      record.value = text;
      thenable.pings.forEach(t => t());
    }
  }

  function readText(text) {
    const record = textCache.get(text);
    if (record !== undefined) {
      switch (record.status) {
        case 'pending':
          Scheduler.log(`Suspend! [${text}]`);
          throw record.value;
        case 'rejected':
          throw record.value;
        case 'resolved':
          return record.value;
      }
    } else {
      Scheduler.log(`Suspend! [${text}]`);
      const thenable = {
        pings: [],
        then(resolve) {
          if (newRecord.status === 'pending') {
            thenable.pings.push(resolve);
          } else {
            Promise.resolve().then(() => resolve(newRecord.value));
          }
        },
      };

      const newRecord = {
        status: 'pending',
        value: thenable,
      };
      textCache.set(text, newRecord);

      throw thenable;
    }
  }

  function Text({text}) {
    Scheduler.log(text);
    return text;
  }

  function AsyncText({text}) {
    readText(text);
    Scheduler.log(text);
    return text;
  }

  // @gate enableSuspenseList
  it('handles ViewTransition wrapping Suspense inside SuspenseList', async () => {
    function Card({id}) {
      return (
        <div>
          <AsyncText text={`Card ${id}`} />
        </div>
      );
    }

    function CardSkeleton({n}) {
      return <Text text={`Skeleton ${n}`} />;
    }

    function App() {
      return (
        <div>
          <SuspenseList revealOrder="together">
            <ViewTransition>
              <Suspense fallback={<CardSkeleton n={1} />}>
                <Card id={1} />
              </Suspense>
            </ViewTransition>
            <ViewTransition>
              <Suspense fallback={<CardSkeleton n={2} />}>
                <Card id={2} />
              </Suspense>
            </ViewTransition>
            <ViewTransition>
              <Suspense fallback={<CardSkeleton n={3} />}>
                <Card id={3} />
              </Suspense>
            </ViewTransition>
          </SuspenseList>
        </div>
      );
    }

    const root = ReactDOMClient.createRoot(container);

    // Initial render - all cards should suspend
    await act(() => {
      root.render(<App />);
    });

    assertLog([
      'Suspend! [Card 1]',
      'Skeleton 1',
      'Suspend! [Card 2]',
      'Skeleton 2',
      'Suspend! [Card 3]',
      'Skeleton 3',
      'Skeleton 1',
      'Skeleton 2',
      'Skeleton 3',
    ]);

    await act(() => {
      resolveText('Card 1');
      resolveText('Card 2');
      resolveText('Card 3');
    });

    assertLog(['Card 1', 'Card 2', 'Card 3']);

    // All cards should be visible
    expect(container.textContent).toContain('Card 1');
    expect(container.textContent).toContain('Card 2');
    expect(container.textContent).toContain('Card 3');
  });

  describe('ViewTransition event callbacks', () => {
    let originalGetBoundingClientRect;
    let originalGetAnimations;
    let originalAnimate;
    let originalStartViewTransition;

    beforeEach(() => {
      // Save originals
      originalGetBoundingClientRect = Element.prototype.getBoundingClientRect;
      originalGetAnimations = Element.prototype.getAnimations;
      originalAnimate = Element.prototype.animate;
      originalStartViewTransition = document.startViewTransition;

      // Mock CSS.escape if it doesn't exist
      if (typeof CSS === 'undefined') {
        global.CSS = {escape: str => str};
      } else if (!CSS.escape) {
        CSS.escape = str => str;
      }

      // Mock document.fonts
      if (!document.fonts) {
        Object.defineProperty(document, 'fonts', {
          value: {status: 'loaded', ready: Promise.resolve()},
          configurable: true,
        });
      }

      // Mock getAnimations on Element.prototype (Web Animations API)
      Element.prototype.getAnimations = function () {
        return [];
      };

      // Mock animate on Element.prototype (Web Animations API)
      Element.prototype.animate = function () {
        return {cancel() {}, finished: Promise.resolve()};
      };

      // Mock getBoundingClientRect to return content-length-based sizes
      // so that hasInstanceChanged can detect updates when text changes.
      Element.prototype.getBoundingClientRect = function () {
        const text = this.textContent || '';
        const width = text.length * 10 + 10;
        const height = 20;
        return new DOMRect(0, 0, width, height);
      };

      // Mock document.startViewTransition
      document.startViewTransition = function ({update}) {
        update();
        return {
          ready: Promise.resolve(),
          finished: Promise.resolve(),
          skipTransition() {},
        };
      };
    });

    afterEach(() => {
      Element.prototype.getBoundingClientRect = originalGetBoundingClientRect;
      Element.prototype.getAnimations = originalGetAnimations;
      Element.prototype.animate = originalAnimate;
      if (originalStartViewTransition) {
        document.startViewTransition = originalStartViewTransition;
      } else {
        delete document.startViewTransition;
      }
    });

    // Regression test for https://github.com/react/react/issues/37765
    it('can animate in a root whose container is a ShadowRoot', async () => {
      const shadowRoot = container.attachShadow({mode: 'open'});
      const root = ReactDOMClient.createRoot(shadowRoot);
      function App({step}) {
        return step === 1 ? (
          <ViewTransition>
            <p>Shown</p>
          </ViewTransition>
        ) : null;
      }
      const htmlStyle = document.documentElement.style;
      // JSDOM doesn't know this property.
      htmlStyle.viewTransitionName = '';
      for (let step = 0; step < 4; step++) {
        await act(() => {
          startTransition(() => root.render(<App step={step % 2} />));
        });
        expect(shadowRoot.textContent).toBe(step % 2 === 1 ? 'Shown' : '');
        expect(htmlStyle.viewTransitionName).toBe('');
      }
    });

    it('does not wait for a view transition whose iframe was removed', async () => {
      const {waitForAll} = require('internal-test-utils');
      const iframe = document.body.appendChild(
        document.createElement('iframe'),
      );
      const page = iframe.contentDocument;
      page.fonts = document.fonts;
      // The page of an iframe has its own prototypes, without what's mocked above.
      page.documentElement.animate = Element.prototype.animate;
      page.documentElement.getAnimations = Element.prototype.getAnimations;
      page.startViewTransition = jest.fn(({update}) => {
        update();
        // Some browsers never finish it once the iframe is gone.
        return {
          ready: Promise.resolve(),
          finished: new Promise(() => {}),
          skipTransition() {},
        };
      });
      const pageContainer = page.body.appendChild(page.createElement('div'));
      function App({value}) {
        return (
          <ViewTransition>
            <p>{value}</p>
          </ViewTransition>
        );
      }
      const root = ReactDOMClient.createRoot(pageContainer);
      await act(() => root.render(null));
      // These aren't in act, because that doesn't wait.
      startTransition(() => root.render(<App value="b" />));
      await waitForAll([]);
      expect(pageContainer.textContent).toBe('b');
      expect(page.startViewTransition).toHaveBeenCalledTimes(1);
      iframe.remove();
      startTransition(() => root.render(<App value="c" />));
      await waitForAll([]);
      expect(pageContainer.textContent).toBe('c');
      await act(() => root.unmount());
    });

    it('does not schedule anything for a root that has none', async () => {
      const {waitForPaint} = require('internal-test-utils');
      let setText;
      function App() {
        const [text, _setText] = React.useState('a');
        setText = _setText;
        return <p title={text}>text</p>;
      }
      const root = ReactDOMClient.createRoot(container);
      await act(() => root.render(<App />));
      startTransition(() => setText('b'));
      await waitForPaint([]);
      expect(container.firstChild.title).toBe('b');
      // Its passive phase has nothing to do, so the commit doesn't add a task for that.
      expect(Scheduler.unstable_hasPendingWork()).toBe(false);
    });

    it('waits for the view transition of another root', async () => {
      const {waitForAll} = require('internal-test-utils');
      let finish;
      document.startViewTransition = ({update}) => {
        update();
        return {
          ready: Promise.resolve(),
          finished: new Promise(resolve => (finish = resolve)),
          skipTransition() {},
        };
      };
      const otherContainer = document.createElement('div');
      document.body.appendChild(otherContainer);
      const root = ReactDOMClient.createRoot(container);
      const otherRoot = ReactDOMClient.createRoot(otherContainer);
      await act(() => {
        root.render(null);
        otherRoot.render(<p>a</p>);
      });
      await act(() =>
        startTransition(() =>
          root.render(
            <ViewTransition>
              <p>Shown</p>
            </ViewTransition>,
          ),
        ),
      );
      expect(container.textContent).toBe('Shown');
      // It has no ViewTransition itself, but what it changes may be in the picture.
      // This isn't in act, because that doesn't wait.
      startTransition(() => otherRoot.render(<p>b</p>));
      await waitForAll([]);
      expect(otherContainer.textContent).toBe('a');
      finish();
      await waitForAll([]);
      expect(otherContainer.textContent).toBe('b');
      await act(() => {
        root.unmount();
        otherRoot.unmount();
      });
      document.body.removeChild(otherContainer);
    });

    it('fires onEnter when a ViewTransition mounts', async () => {
      const onEnter = jest.fn();
      const startViewTransitionSpy = jest.fn(document.startViewTransition);
      document.startViewTransition = startViewTransitionSpy;

      function App({show}) {
        if (!show) {
          return null;
        }
        return (
          <ViewTransition onEnter={onEnter}>
            <div>Hello</div>
          </ViewTransition>
        );
      }

      const root = ReactDOMClient.createRoot(container);

      // Initial render without the ViewTransition
      await act(() => {
        root.render(<App show={false} />);
      });
      expect(onEnter).not.toHaveBeenCalled();
      expect(startViewTransitionSpy).not.toHaveBeenCalled();

      // Mount the ViewTransition inside startTransition
      await act(() => {
        startTransition(() => {
          root.render(<App show={true} />);
        });
      });

      expect(startViewTransitionSpy).toHaveBeenCalled();
      expect(onEnter).toHaveBeenCalledTimes(1);
    });

    it('fires onExit when a ViewTransition unmounts', async () => {
      const onExit = jest.fn();

      function App({show}) {
        if (!show) {
          return null;
        }
        return (
          <ViewTransition onExit={onExit}>
            <div>Goodbye</div>
          </ViewTransition>
        );
      }

      const root = ReactDOMClient.createRoot(container);

      // Initial render with the ViewTransition
      await act(() => {
        startTransition(() => {
          root.render(<App show={true} />);
        });
      });
      expect(onExit).not.toHaveBeenCalled();

      // Unmount the ViewTransition inside startTransition
      await act(() => {
        startTransition(() => {
          root.render(<App show={false} />);
        });
      });

      expect(onExit).toHaveBeenCalledTimes(1);
    });

    it('does not fire onExit for a hidden ViewTransition when it unmounts', async () => {
      const onExit = jest.fn();
      const onExitHidden = jest.fn();

      function App({show}) {
        if (!show) {
          return null;
        }
        return (
          <>
            <ViewTransition onExit={onExit}>
              <div>Visible</div>
            </ViewTransition>
            <Activity mode="hidden">
              <ViewTransition onExit={onExitHidden}>
                <div>Hidden</div>
              </ViewTransition>
            </Activity>
          </>
        );
      }

      const root = ReactDOMClient.createRoot(container);

      // Initial render. The hidden content is prerendered.
      await act(() => {
        root.render(<App show={true} />);
      });
      expect(container.innerHTML).toBe(
        '<div>Visible</div><div style="display: none;">Hidden</div>',
      );

      // Unmount both inside startTransition
      await act(() => {
        startTransition(() => {
          root.render(<App show={false} />);
        });
      });

      // The hidden tree was not on the screen, so it does not exit.
      expect(container.innerHTML).toBe('');
      expect(onExit).toHaveBeenCalledTimes(1);
      expect(onExitHidden).not.toHaveBeenCalled();
    });

    it('does not fire onExit for a hidden ViewTransition that is replaced when its parent is revealed', async () => {
      const onExit = jest.fn();
      const onEnter = jest.fn();

      function App({mode, id}) {
        return (
          <Activity mode={mode}>
            <ViewTransition key={id} onExit={onExit} onEnter={onEnter}>
              <div>{'Item ' + id}</div>
            </ViewTransition>
          </Activity>
        );
      }

      const root = ReactDOMClient.createRoot(container);

      // Initial render. The content is prerendered, but it is hidden.
      await act(() => {
        root.render(<App mode="hidden" id={1} />);
      });
      expect(container.innerHTML).toBe(
        '<div style="display: none;">Item 1</div>',
      );

      // Reveal the Activity with a different item inside startTransition
      await act(() => {
        startTransition(() => {
          root.render(<App mode="visible" id={2} />);
        });
      });

      // The first item was never on the screen, so it does not exit. The
      // second one enters.
      expect(container.innerHTML).toBe('<div style="">Item 2</div>');
      expect(onExit).not.toHaveBeenCalled();
      expect(onEnter).toHaveBeenCalledTimes(1);
    });

    it('does not fire onEnter for a hidden ViewTransition when its parent is revealed', async () => {
      const onEnter = jest.fn();
      const onEnterHidden = jest.fn();

      const children = (
        <>
          <ViewTransition onEnter={onEnter}>
            <div>Visible</div>
          </ViewTransition>
          <Activity mode="hidden">
            <ViewTransition onEnter={onEnterHidden}>
              <div>Hidden</div>
            </ViewTransition>
          </Activity>
        </>
      );

      function App({mode}) {
        return <Activity mode={mode}>{children}</Activity>;
      }

      const root = ReactDOMClient.createRoot(container);

      // Initial render. Everything is prerendered, but it is hidden.
      await act(() => {
        root.render(<App mode="hidden" />);
      });

      // Reveal the outer tree inside startTransition
      await act(() => {
        startTransition(() => {
          root.render(<App mode="visible" />);
        });
      });

      // The inner tree is still hidden, so it does not enter.
      expect(container.innerHTML).toBe(
        '<div style="">Visible</div>' +
          '<div style="display: none;">Hidden</div>',
      );
      expect(onEnter).toHaveBeenCalledTimes(1);
      expect(onEnterHidden).not.toHaveBeenCalled();
    });

    it('fires onUpdate when content inside a ViewTransition changes', async () => {
      const onUpdate = jest.fn();
      const onEnter = jest.fn();

      function App({text}) {
        return (
          <ViewTransition onUpdate={onUpdate} onEnter={onEnter}>
            <div>{text}</div>
          </ViewTransition>
        );
      }

      const root = ReactDOMClient.createRoot(container);

      // Initial render
      await act(() => {
        startTransition(() => {
          root.render(<App text="Short" />);
        });
      });

      onEnter.mockClear();
      expect(onUpdate).not.toHaveBeenCalled();

      // Update content inside startTransition (different text length
      // produces different getBoundingClientRect values in our mock)
      await act(() => {
        startTransition(() => {
          root.render(<App text="Much longer content here" />);
        });
      });

      expect(onUpdate).toHaveBeenCalledTimes(1);
      // onEnter should NOT fire on an update
      expect(onEnter).not.toHaveBeenCalled();
    });

    it('restores the names of what stays if something next to it is removed', async () => {
      const onUpdate = jest.fn();
      const App = ({items}) => (
        <ViewTransition onUpdate={onUpdate}>
          {items.map(item => (
            <p key={item} style={{viewTransitionName: item}}>
              {item}
            </p>
          ))}
        </ViewTransition>
      );
      const root = ReactDOMClient.createRoot(container);
      const show = items =>
        act(() => startTransition(() => root.render(<App items={items} />)));
      await show(['a', 'b', 'c', 'd']);
      const stays = container.childNodes[1];
      const steps = [
        ['b', 'c'],
        ['b', 'e', 'c'],
        ['c', 'b'],
      ];
      for (let i = 0; i < steps.length; i++) {
        const items = steps[i];
        onUpdate.mockClear();
        await show(items);
        expect(onUpdate).toHaveBeenCalledTimes(1);
        expect(container.textContent).toBe(items.join(''));
        expect(stays.style.viewTransitionName).toBe('b');
      }
    });

    it.each(['none', 'auto'])(
      'animates from one to another that is inside of one that enters with %s',
      async enter => {
        const names = [];
        const start = document.startViewTransition;
        document.startViewTransition = function ({update}) {
          return start.call(this, {
            update() {
              update();
              names.push(container.querySelector('p').style.viewTransitionName);
            },
          });
        };
        const root = ReactDOMClient.createRoot(container);
        const show = page =>
          act(() => startTransition(() => root.render(<div>{page}</div>)));
        const picture = (
          <ViewTransition name="picture" share="move">
            <p>Picture</p>
          </ViewTransition>
        );
        await show(<section key="list">{picture}</section>);
        names.length = 0;
        await show(
          <ViewTransition key="page" enter={enter}>
            <section>{picture}</section>
          </ViewTransition>,
        );
        expect(names).toEqual(['picture']);
      },
    );

    it('only animates the root for a portal if something in it changed its size', async () => {
      const originalGetComputedStyle = window.getComputedStyle;
      window.getComputedStyle = () => ({
        position: 'static',
        clipPath: 'none',
        overflow: 'visible',
        filter: 'none',
        mask: 'none',
        borderRadius: '0px',
      });
      // When the root does not animate, React cancels its name by hiding its group.
      let isRootAnimated = true;
      const mockAnimate = Element.prototype.animate;
      Element.prototype.animate = function (keyframes, options) {
        if (options.pseudoElement === '::view-transition-group(root)') {
          isRootAnimated = false;
        }
        return mockAnimate.apply(this, arguments);
      };
      const {createPortal} = require('react-dom');
      const portalContainer = document.createElement('div');
      document.body.appendChild(portalContainer);
      const root = ReactDOMClient.createRoot(container);
      const show = text => {
        isRootAnimated = true;
        return act(() =>
          startTransition(() =>
            root.render(
              <ViewTransition>
                <div>
                  {createPortal(
                    <ViewTransition>
                      <p>{text}</p>
                    </ViewTransition>,
                    portalContainer,
                  )}
                </div>
              </ViewTransition>,
            ),
          ),
        );
      };
      try {
        await show('one');
        await show('two');
        expect(isRootAnimated).toBe(false);
        await show('three');
        expect(isRootAnimated).toBe(true);
      } finally {
        window.getComputedStyle = originalGetComputedStyle;
        Element.prototype.animate = mockAnimate;
        document.body.removeChild(portalContainer);
      }
    });

    it('keeps the ref of a ViewTransition as long as it has the same name', async () => {
      const refs = [];
      const ref = instance => {
        refs.push(instance);
      };
      const root = ReactDOMClient.createRoot(container);
      const show = (name, key) =>
        act(() =>
          startTransition(() =>
            root.render(
              <Activity mode={key}>
                <ViewTransition name={name} ref={ref}>
                  <p>{name}</p>
                </ViewTransition>
              </Activity>,
            ),
          ),
        );
      await show('a', 'visible');
      expect(refs.map(instance => instance.name)).toEqual(['a']);
      const [first] = refs;
      // Its ref is attached again when it shows again.
      await show('a', 'hidden');
      await show('a', 'visible');
      expect(refs).toEqual([first, null, first]);
      expect(refs[2]).toBe(first);
      await show('a', 'hidden');
      await show('b', 'visible');
      expect(refs.length).toBe(5);
      expect(refs[4].name).toBe('b');
    });

    it('preserves first occurrence order for many nested transition types', async () => {
      const calls = [];
      const start = document.startViewTransition;
      document.startViewTransition = function (options) {
        calls.push(options.types);
        return start.call(this, options);
      };
      const root = ReactDOMClient.createRoot(container);
      const types = Array.from({length: 64}, (_, i) => 'type' + i);
      await act(() =>
        startTransition(() => {
          types.slice(0, 32).forEach(React.addTransitionType);
          startTransition(() => {
            types.forEach(React.addTransitionType);
            root.render(
              <ViewTransition>
                <p>new</p>
              </ViewTransition>,
            );
          });
          types.slice().reverse().forEach(React.addTransitionType);
        }),
      );
      expect(calls).toEqual([types]);
    });

    it('uses the classes of all types of a transition', async () => {
      const classNames = [];
      const measure = Element.prototype.getBoundingClientRect;
      const start = document.startViewTransition;
      const root = ReactDOMClient.createRoot(container);
      const show = (text, types) =>
        act(() =>
          startTransition(() => {
            types.forEach(React.addTransitionType);
            root.render(
              <ViewTransition
                update={{default: 'other', a: 'one', b: 'two', c: 'none'}}>
                <p>{text}</p>
              </ViewTransition>,
            );
          }),
        );
      document.startViewTransition = function (options) {
        classNames.push(container.firstChild?.style.viewTransitionClass);
        return start.call(this, options);
      };
      Element.prototype.getBoundingClientRect = measure;
      await show('first', []);
      classNames.length = 0;
      await show('second', []);
      await show('third text', ['a']);
      await show('fourth', ['a', 'b']);
      expect(classNames).toEqual(['other', 'one', 'one two']);
    });

    it('does not change the name of an element around the root', async () => {
      const root = ReactDOMClient.createRoot(container);
      // JSDOM doesn't know this property.
      container.style.viewTransitionName = 'mine';
      const texts = ['first', 'second one'];
      for (let i = 0; i < texts.length; i++) {
        await act(() =>
          startTransition(() =>
            root.render(
              <ViewTransition>
                <p>{texts[i]}</p>
              </ViewTransition>,
            ),
          ),
        );
        expect(container.style.viewTransitionName).toBe('mine');
      }
    });

    it('fires onUpdate when an Activity inside a ViewTransition is revealed or hidden', async () => {
      const onUpdate = jest.fn();

      // By default, jsdom has no computed value for the properties that make
      // an element clip its children, so every element is treated as changed.
      // Report the initial values so that only real changes count.
      const originalGetComputedStyle = window.getComputedStyle;
      window.getComputedStyle = () => ({
        position: 'static',
        clipPath: 'none',
        overflow: 'visible',
        filter: 'none',
        mask: 'none',
        borderRadius: '0px',
      });

      let setMode;
      function Details() {
        const [mode, _setMode] = React.useState('hidden');
        setMode = _setMode;
        return (
          <Activity mode={mode}>
            <div>Details</div>
          </Activity>
        );
      }

      const root = ReactDOMClient.createRoot(container);
      try {
        await act(() => {
          root.render(
            <ViewTransition onUpdate={onUpdate}>
              <div>Title</div>
              <Details />
            </ViewTransition>,
          );
        });
        expect(onUpdate).not.toHaveBeenCalled();

        // Reveal the details. The title does not change.
        await act(() => {
          startTransition(() => {
            setMode('visible');
          });
        });
        expect(onUpdate).toHaveBeenCalledTimes(1);

        // Hide the details again.
        await act(() => {
          startTransition(() => {
            setMode('hidden');
          });
        });
        expect(onUpdate).toHaveBeenCalledTimes(2);
      } finally {
        window.getComputedStyle = originalGetComputedStyle;
      }
    });

    it('does not fire onUpdate when an Activity with a nested ViewTransition is revealed or hidden', async () => {
      const onUpdate = jest.fn();
      const onEnter = jest.fn();
      const onExit = jest.fn();

      // See the test above.
      const originalGetComputedStyle = window.getComputedStyle;
      window.getComputedStyle = () => ({
        position: 'static',
        clipPath: 'none',
        overflow: 'visible',
        filter: 'none',
        mask: 'none',
        borderRadius: '0px',
      });

      let setMode;
      function Details() {
        const [mode, _setMode] = React.useState('hidden');
        setMode = _setMode;
        return (
          <Activity mode={mode}>
            <ViewTransition onEnter={onEnter} onExit={onExit}>
              <div>Details</div>
            </ViewTransition>
          </Activity>
        );
      }

      const root = ReactDOMClient.createRoot(container);
      try {
        await act(() => {
          root.render(
            <ViewTransition onUpdate={onUpdate}>
              <div>Title</div>
              <Details />
            </ViewTransition>,
          );
        });

        await act(() => {
          startTransition(() => {
            setMode('visible');
          });
        });
        expect(onEnter).toHaveBeenCalledTimes(1);
        expect(onUpdate).not.toHaveBeenCalled();

        await act(() => {
          startTransition(() => {
            setMode('hidden');
          });
        });
        expect(onUpdate).not.toHaveBeenCalled();
      } finally {
        window.getComputedStyle = originalGetComputedStyle;
      }
    });

    it('does not fire onUpdate when an Activity with only a portal is revealed or hidden', async () => {
      const onUpdate = jest.fn();

      // See the test above.
      const originalGetComputedStyle = window.getComputedStyle;
      window.getComputedStyle = () => ({
        position: 'static',
        clipPath: 'none',
        overflow: 'visible',
        filter: 'none',
        mask: 'none',
        borderRadius: '0px',
      });

      const {createPortal} = require('react-dom');
      const portalContainer = document.createElement('div');
      document.body.appendChild(portalContainer);

      let setTitle;
      function Title() {
        const [title, _setTitle] = React.useState('Title');
        setTitle = _setTitle;
        return <div>{title}</div>;
      }

      let setMode;
      function Details() {
        const [mode, _setMode] = React.useState('hidden');
        setMode = _setMode;
        return (
          <Activity mode={mode}>
            {createPortal(<div>Details</div>, portalContainer)}
          </Activity>
        );
      }

      const root = ReactDOMClient.createRoot(container);
      try {
        await act(() => {
          root.render(
            <ViewTransition onUpdate={onUpdate}>
              <Title />
              <Details />
            </ViewTransition>,
          );
        });

        await act(() => {
          startTransition(() => {
            setMode('visible');
          });
        });
        expect(onUpdate).not.toHaveBeenCalled();

        await act(() => {
          startTransition(() => {
            setMode('hidden');
          });
        });
        expect(onUpdate).not.toHaveBeenCalled();

        // A change inside the boundary still updates it.
        await act(() => {
          startTransition(() => {
            setTitle('New title');
          });
        });
        expect(onUpdate).toHaveBeenCalledTimes(1);
      } finally {
        window.getComputedStyle = originalGetComputedStyle;
        document.body.removeChild(portalContainer);
      }
    });

    it('animates the root when an Activity with a portal in a nested ViewTransition is revealed or hidden', async () => {
      // See the test above.
      const originalGetComputedStyle = window.getComputedStyle;
      window.getComputedStyle = () => ({
        position: 'static',
        clipPath: 'none',
        overflow: 'visible',
        filter: 'none',
        mask: 'none',
        borderRadius: '0px',
      });

      // When the root does not animate, React cancels its name by hiding its
      // group.
      let rootCancelCount = 0;
      const mockAnimate = Element.prototype.animate;
      Element.prototype.animate = function (keyframes, options) {
        if (
          this === document.documentElement &&
          options.pseudoElement === '::view-transition-group(root)'
        ) {
          rootCancelCount++;
        }
        return mockAnimate.apply(this, arguments);
      };

      const mockStartViewTransition = document.startViewTransition;
      const startViewTransition = jest.fn(mockStartViewTransition);
      document.startViewTransition = startViewTransition;

      const {createPortal} = require('react-dom');
      const portalContainer = document.createElement('div');
      document.body.appendChild(portalContainer);

      let setMode;
      function Details() {
        const [mode, _setMode] = React.useState('hidden');
        setMode = _setMode;
        return (
          <Activity mode={mode}>
            <ViewTransition>
              {createPortal(<div>Details</div>, portalContainer)}
            </ViewTransition>
          </Activity>
        );
      }

      const root = ReactDOMClient.createRoot(container);
      try {
        await act(() => {
          root.render(
            <ViewTransition>
              <div>
                <Details />
              </div>
            </ViewTransition>,
          );
        });
        rootCancelCount = 0;

        await act(() => {
          startTransition(() => {
            setMode('visible');
          });
        });
        expect(startViewTransition).toHaveBeenCalledTimes(1);
        expect(rootCancelCount).toBe(0);

        await act(() => {
          startTransition(() => {
            setMode('hidden');
          });
        });
        expect(startViewTransition).toHaveBeenCalledTimes(2);
        expect(rootCancelCount).toBe(0);
      } finally {
        window.getComputedStyle = originalGetComputedStyle;
        Element.prototype.animate = mockAnimate;
        document.startViewTransition = mockStartViewTransition;
        document.body.removeChild(portalContainer);
      }
    });

    it('does not animate the root when an Activity with a portal in a nested ViewTransition with update none is revealed or hidden', async () => {
      // See the test above.
      const originalGetComputedStyle = window.getComputedStyle;
      window.getComputedStyle = () => ({
        position: 'static',
        clipPath: 'none',
        overflow: 'visible',
        filter: 'none',
        mask: 'none',
        borderRadius: '0px',
      });

      // When the root does not animate, React cancels its name by hiding its
      // group.
      let rootCancelCount = 0;
      const mockAnimate = Element.prototype.animate;
      Element.prototype.animate = function (keyframes, options) {
        if (
          this === document.documentElement &&
          options.pseudoElement === '::view-transition-group(root)'
        ) {
          rootCancelCount++;
        }
        return mockAnimate.apply(this, arguments);
      };

      const {createPortal} = require('react-dom');
      const portalContainer = document.createElement('div');
      document.body.appendChild(portalContainer);

      let setMode;
      function Details() {
        const [mode, _setMode] = React.useState('hidden');
        setMode = _setMode;
        return (
          <Activity mode={mode}>
            <ViewTransition update="none">
              {createPortal(<div>Details</div>, portalContainer)}
            </ViewTransition>
          </Activity>
        );
      }

      const root = ReactDOMClient.createRoot(container);
      try {
        await act(() => {
          root.render(
            <ViewTransition>
              <div>
                <Details />
              </div>
            </ViewTransition>,
          );
        });
        rootCancelCount = 0;

        await act(() => {
          startTransition(() => {
            setMode('visible');
          });
        });
        expect(rootCancelCount).toBe(1);

        await act(() => {
          startTransition(() => {
            setMode('hidden');
          });
        });
        expect(rootCancelCount).toBe(2);
      } finally {
        window.getComputedStyle = originalGetComputedStyle;
        Element.prototype.animate = mockAnimate;
        document.body.removeChild(portalContainer);
      }
    });

    it('does not animate the root when the nested ViewTransition with update none is inside a host element', async () => {
      // See the test above.
      const originalGetComputedStyle = window.getComputedStyle;
      window.getComputedStyle = () => ({
        position: 'static',
        clipPath: 'none',
        overflow: 'visible',
        filter: 'none',
        mask: 'none',
        borderRadius: '0px',
      });

      // When the root does not animate, React cancels its name by hiding its
      // group.
      let rootCancelCount = 0;
      const mockAnimate = Element.prototype.animate;
      Element.prototype.animate = function (keyframes, options) {
        if (
          this === document.documentElement &&
          options.pseudoElement === '::view-transition-group(root)'
        ) {
          rootCancelCount++;
        }
        return mockAnimate.apply(this, arguments);
      };

      const {createPortal} = require('react-dom');
      const portalContainer = document.createElement('div');
      document.body.appendChild(portalContainer);

      let setMode;
      function Details() {
        const [mode, _setMode] = React.useState('hidden');
        setMode = _setMode;
        return (
          <Activity mode={mode}>
            <div>
              <ViewTransition update="none">
                {createPortal(<div>Details</div>, portalContainer)}
              </ViewTransition>
            </div>
          </Activity>
        );
      }

      const root = ReactDOMClient.createRoot(container);
      try {
        await act(() => {
          root.render(
            <ViewTransition>
              <div>
                <Details />
              </div>
            </ViewTransition>,
          );
        });
        rootCancelCount = 0;

        await act(() => {
          startTransition(() => {
            setMode('visible');
          });
        });
        expect(rootCancelCount).toBe(1);

        await act(() => {
          startTransition(() => {
            setMode('hidden');
          });
        });
        expect(rootCancelCount).toBe(2);
      } finally {
        window.getComputedStyle = originalGetComputedStyle;
        Element.prototype.animate = mockAnimate;
        document.body.removeChild(portalContainer);
      }
    });

    it.each(['100px', '80px'])(
      'omits redundant keyframe properties when the underlying width is %s',
      async width => {
        const pseudoElement = '::view-transition-group(card)';
        const size = {width: '100px', height: '20px'};
        const writes = [];
        Element.prototype.getAnimations = () => [
          {
            cancel() {},
            effect: {
              target: document.documentElement,
              pseudoElement,
              getKeyframes: () => [
                {...size, offset: 0, transform: 'none'},
                {...size, offset: 0.5, transform: 'scale(2)'},
                {...size, offset: 1, opacity: '1'},
              ],
              setKeyframes(frames) {
                // Capture each write before React can restore the dimensions.
                writes.push(frames.map(frame => ({...frame})));
              },
            },
          },
        ];
        const originalGetComputedStyle = window.getComputedStyle;
        window.getComputedStyle = (node, pseudo) =>
          pseudo === pseudoElement
            ? {width, height: size.height}
            : originalGetComputedStyle(node, pseudo);
        try {
          const root = ReactDOMClient.createRoot(container);
          await act(() => {
            startTransition(() => {
              root.render(
                <ViewTransition name="card">
                  <p>Card</p>
                </ViewTransition>,
              );
            });
          });
        } finally {
          window.getComputedStyle = originalGetComputedStyle;
        }

        // An absent property and one set to undefined animate differently.
        expect(writes[0]).toStrictEqual([
          {offset: 0},
          {offset: 0.5, transform: 'scale(2)'},
          {offset: 1, opacity: '1'},
        ]);
        if (width === size.width) {
          expect(writes).toHaveLength(1);
        } else {
          expect(writes).toHaveLength(2);
          expect(writes[1]).toStrictEqual([
            {...size, offset: 0},
            {offset: 0.5, transform: 'scale(2)'},
            {...size, offset: 1, opacity: '1'},
          ]);
        }
      },
    );

    it('keeps the overlay of a transition in the top left corner of the page', async () => {
      const keyframesOf = {};
      const mockAnimate = Element.prototype.animate;
      Element.prototype.animate = function (keyframes, options) {
        keyframesOf[options.pseudoElement] = keyframes;
        return mockAnimate.call(this, keyframes, options);
      };
      try {
        const App = ({text}) => (
          <ViewTransition>
            <div>{text}</div>
          </ViewTransition>
        );
        const root = ReactDOMClient.createRoot(container);
        await act(() => startTransition(() => root.render(<App text="a" />)));
        await act(() => startTransition(() => root.render(<App text="b" />)));
        // It has no size, but would still be attached to all sides. From right to left,
        // that moves it, and everything in it, to the right side of the page.
        expect(keyframesOf['::view-transition']).toEqual({
          width: [0, 0],
          height: [0, 0],
          right: ['auto', 'auto'],
          bottom: ['auto', 'auto'],
        });
      } finally {
        Element.prototype.animate = mockAnimate;
      }
    });

    it('fires onShare for paired named transitions instead of onEnter/onExit', async () => {
      const onShareA = jest.fn();
      const onExitA = jest.fn();
      const onShareB = jest.fn();
      const onEnterB = jest.fn();

      function App({page}) {
        if (page === 'a') {
          return (
            <ViewTransition
              key="a"
              name="hero"
              onShare={onShareA}
              onExit={onExitA}>
              <div>Page A</div>
            </ViewTransition>
          );
        }
        return (
          <ViewTransition
            key="b"
            name="hero"
            onShare={onShareB}
            onEnter={onEnterB}>
            <div>Page B</div>
          </ViewTransition>
        );
      }

      const root = ReactDOMClient.createRoot(container);

      // Render page A
      await act(() => {
        startTransition(() => {
          root.render(<App page="a" />);
        });
      });

      // Clear any enter callbacks from initial mount
      onShareA.mockClear();
      onExitA.mockClear();
      onShareB.mockClear();
      onEnterB.mockClear();

      // Switch from page A to page B inside startTransition
      await act(() => {
        startTransition(() => {
          root.render(<App page="b" />);
        });
      });

      // onShare should fire on the exiting side (page A)
      expect(onShareA).toHaveBeenCalledTimes(1);
      // onExit should NOT fire when share takes precedence
      expect(onExitA).not.toHaveBeenCalled();
      // onEnter should NOT fire on the entering side when paired
      expect(onEnterB).not.toHaveBeenCalled();
    });

    it('fires onEnter when Suspense content resolves', async () => {
      const onEnter = jest.fn();

      function App() {
        return (
          <ViewTransition onEnter={onEnter}>
            <Suspense fallback={<div>Loading...</div>}>
              <div>
                <AsyncText text="Loaded" />
              </div>
            </Suspense>
          </ViewTransition>
        );
      }

      const root = ReactDOMClient.createRoot(container);

      // Initial render - content suspends
      await act(() => {
        startTransition(() => {
          root.render(<App />);
        });
      });

      assertLog(['Suspend! [Loaded]', 'Suspend! [Loaded]']);
      // onEnter fires for the fallback appearing
      const enterCallsAfterFallback = onEnter.mock.calls.length;
      onEnter.mockClear();

      // Resolve the suspended content
      await act(() => {
        resolveText('Loaded');
      });
      assertLog(['Loaded']);

      expect(container.textContent).toBe('Loaded');
      // The reveal of the resolved content should trigger enter
      // (or it may have triggered on the initial fallback mount)
      expect(
        onEnter.mock.calls.length + enterCallsAfterFallback,
      ).toBeGreaterThanOrEqual(1);
    });

    it('does not fire onExit/onEnter on nested ViewTransition when the subtree is removed as one unit', async () => {
      const onParentExit = jest.fn();
      const onParentEnter = jest.fn();
      const onNestedExit = jest.fn();
      const onNestedEnter = jest.fn();

      function App({show}) {
        if (!show) {
          return null;
        }
        return (
          <ViewTransition
            exit="page-exit"
            enter="page-enter"
            onExit={onParentExit}
            onEnter={onParentEnter}>
            <div>
              <ViewTransition
                exit="nested-exit"
                enter="nested-enter"
                onExit={onNestedExit}
                onEnter={onNestedEnter}>
                <div>Item</div>
              </ViewTransition>
            </div>
          </ViewTransition>
        );
      }

      const root = ReactDOMClient.createRoot(container);

      await act(() => {
        startTransition(() => {
          root.render(<App show={false} />);
        });
      });

      onParentEnter.mockClear();
      onNestedEnter.mockClear();

      await act(() => {
        startTransition(() => {
          root.render(<App show={true} />);
        });
      });

      expect(onParentEnter).toHaveBeenCalledTimes(1);
      expect(onNestedEnter).not.toHaveBeenCalled();

      onParentExit.mockClear();
      onNestedExit.mockClear();

      await act(() => {
        startTransition(() => {
          root.render(<App show={false} />);
        });
      });

      expect(onParentExit).toHaveBeenCalledTimes(1);
      expect(onNestedExit).not.toHaveBeenCalled();
    });

    // @gate enableViewTransitionParentEnterExit
    it('fires onParentExit when ancestor ViewTransition exits', async () => {
      const onParentExit = jest.fn();
      const onNestedExit = jest.fn();
      const onParentExitNested = jest.fn();

      function App({show}) {
        if (!show) {
          return null;
        }
        return (
          <ViewTransition exit="page-exit" onExit={onParentExit}>
            <div>
              <ViewTransition
                exit="nested-exit"
                onExit={onNestedExit}
                parentExit="nested-parent-exit"
                onParentExit={onParentExitNested}>
                <div>Item</div>
              </ViewTransition>
            </div>
          </ViewTransition>
        );
      }

      const root = ReactDOMClient.createRoot(container);

      await act(() => {
        startTransition(() => {
          root.render(<App show={true} />);
        });
      });

      onParentExit.mockClear();
      onNestedExit.mockClear();
      onParentExitNested.mockClear();

      await act(() => {
        startTransition(() => {
          root.render(<App show={false} />);
        });
      });

      expect(onParentExit).toHaveBeenCalledTimes(1);
      expect(onNestedExit).not.toHaveBeenCalled();
      expect(onParentExitNested).toHaveBeenCalledTimes(1);
    });

    // @gate enableViewTransitionParentEnterExit
    it('fires onParentEnter when ancestor ViewTransition enters', async () => {
      const onParentEnter = jest.fn();
      const onNestedEnter = jest.fn();
      const onParentEnterNested = jest.fn();

      function App({show}) {
        if (!show) {
          return null;
        }
        return (
          <ViewTransition enter="page-enter" onEnter={onParentEnter}>
            <div>
              <ViewTransition
                enter="nested-enter"
                onEnter={onNestedEnter}
                parentEnter="nested-parent-enter"
                onParentEnter={onParentEnterNested}>
                <div>Item</div>
              </ViewTransition>
            </div>
          </ViewTransition>
        );
      }

      const root = ReactDOMClient.createRoot(container);

      await act(() => {
        startTransition(() => {
          root.render(<App show={false} />);
        });
      });

      onParentEnter.mockClear();
      onNestedEnter.mockClear();
      onParentEnterNested.mockClear();

      await act(() => {
        startTransition(() => {
          root.render(<App show={true} />);
        });
      });

      expect(onParentEnter).toHaveBeenCalledTimes(1);
      expect(onNestedEnter).not.toHaveBeenCalled();
      expect(onParentEnterNested).toHaveBeenCalledTimes(1);
    });

    // @gate enableViewTransitionParentEnterExit
    it('breaks parentExit chain when intermediate ViewTransition lacks parentExit', async () => {
      const onParentExit1 = jest.fn();
      const onParentExit2 = jest.fn();

      function App({show}) {
        if (!show) {
          return null;
        }
        return (
          <ViewTransition exit="page-exit">
            <div>
              <ViewTransition parentExit="relay-exit">
                <div>
                  <ViewTransition>
                    <div>
                      <ViewTransition
                        parentExit="nested-exit"
                        onParentExit={onParentExit1}>
                        <div>Deep</div>
                      </ViewTransition>
                    </div>
                  </ViewTransition>
                </div>
              </ViewTransition>
              <ViewTransition
                parentExit="nested-exit"
                onParentExit={onParentExit2}>
                <div>Shallow</div>
              </ViewTransition>
            </div>
          </ViewTransition>
        );
      }

      const root = ReactDOMClient.createRoot(container);

      await act(() => {
        startTransition(() => {
          root.render(<App show={true} />);
        });
      });

      onParentExit1.mockClear();
      onParentExit2.mockClear();

      await act(() => {
        startTransition(() => {
          root.render(<App show={false} />);
        });
      });

      expect(onParentExit1).not.toHaveBeenCalled();
      expect(onParentExit2).toHaveBeenCalledTimes(1);
    });

    // @gate enableViewTransitionParentEnterExit
    it('stops the parentExit relay when an intermediate class is "none"', async () => {
      const onParentExitDeep = jest.fn();
      const onParentExitSibling = jest.fn();

      function App({show}) {
        if (!show) {
          return null;
        }
        return (
          <ViewTransition exit="page-exit">
            <div>
              <ViewTransition parentExit="none">
                <div>
                  <ViewTransition
                    parentExit="nested-exit"
                    onParentExit={onParentExitDeep}>
                    <div>Deep</div>
                  </ViewTransition>
                </div>
              </ViewTransition>
              <ViewTransition
                parentExit="nested-exit"
                onParentExit={onParentExitSibling}>
                <div>Shallow</div>
              </ViewTransition>
            </div>
          </ViewTransition>
        );
      }

      const root = ReactDOMClient.createRoot(container);

      await act(() => {
        startTransition(() => {
          root.render(<App show={true} />);
        });
      });

      onParentExitDeep.mockClear();
      onParentExitSibling.mockClear();

      await act(() => {
        startTransition(() => {
          root.render(<App show={false} />);
        });
      });

      // The "none" class stops the relay so nested activations below it never fire.
      expect(onParentExitDeep).not.toHaveBeenCalled();
      // A sibling that is not behind a "none" boundary still relays.
      expect(onParentExitSibling).toHaveBeenCalledTimes(1);
    });

    // @gate enableViewTransitionParentEnterExit
    it('stops the parentEnter relay when an intermediate class is "none"', async () => {
      const onParentEnterDeep = jest.fn();
      const onParentEnterSibling = jest.fn();

      function App({show}) {
        if (!show) {
          return null;
        }
        return (
          <ViewTransition enter="page-enter">
            <div>
              <ViewTransition parentEnter="none">
                <div>
                  <ViewTransition
                    parentEnter="nested-enter"
                    onParentEnter={onParentEnterDeep}>
                    <div>Deep</div>
                  </ViewTransition>
                </div>
              </ViewTransition>
              <ViewTransition
                parentEnter="nested-enter"
                onParentEnter={onParentEnterSibling}>
                <div>Shallow</div>
              </ViewTransition>
            </div>
          </ViewTransition>
        );
      }

      const root = ReactDOMClient.createRoot(container);

      await act(() => {
        startTransition(() => {
          root.render(<App show={false} />);
        });
      });

      await act(() => {
        startTransition(() => {
          root.render(<App show={true} />);
        });
      });

      // The "none" class stops the relay so nested activations below it never fire.
      expect(onParentEnterDeep).not.toHaveBeenCalled();
      // A sibling that is not behind a "none" boundary still relays.
      expect(onParentEnterSibling).toHaveBeenCalledTimes(1);
    });

    it('does not fire onParentEnter when ancestor exits', async () => {
      const onParentEnter = jest.fn();

      function App({show}) {
        if (!show) {
          return null;
        }
        return (
          <ViewTransition exit="page-exit">
            <div>
              <ViewTransition parentExit="relay-exit">
                <ViewTransition
                  parentEnter="nested-enter"
                  onParentEnter={onParentEnter}>
                  <div>Item</div>
                </ViewTransition>
              </ViewTransition>
            </div>
          </ViewTransition>
        );
      }

      const root = ReactDOMClient.createRoot(container);

      await act(() => {
        startTransition(() => {
          root.render(<App show={true} />);
        });
      });

      onParentEnter.mockClear();

      await act(() => {
        startTransition(() => {
          root.render(<App show={false} />);
        });
      });

      expect(onParentEnter).not.toHaveBeenCalled();
    });

    it('does not fire onParentExit when ancestor shares instead of exiting', async () => {
      const onShare = jest.fn();
      const onParentExit = jest.fn();

      function App({page}) {
        if (page === 'a') {
          return (
            <ViewTransition key="a" name="hero" onShare={onShare}>
              <ViewTransition
                parentExit="child-parent-exit"
                onParentExit={onParentExit}>
                <div>Page A</div>
              </ViewTransition>
            </ViewTransition>
          );
        }
        return (
          <ViewTransition key="b" name="hero">
            <ViewTransition
              parentExit="child-parent-exit"
              onParentExit={onParentExit}>
              <div>Page B</div>
            </ViewTransition>
          </ViewTransition>
        );
      }

      const root = ReactDOMClient.createRoot(container);

      await act(() => {
        startTransition(() => {
          root.render(<App page="a" />);
        });
      });

      onShare.mockClear();
      onParentExit.mockClear();

      await act(() => {
        startTransition(() => {
          root.render(<App page="b" />);
        });
      });

      expect(onShare).toHaveBeenCalledTimes(1);
      expect(onParentExit).not.toHaveBeenCalled();
    });

    it('does not fire onParentEnter when ancestor shares instead of entering', async () => {
      const onShare = jest.fn();
      const onParentEnter = jest.fn();

      function App({page}) {
        if (page === 'a') {
          return (
            <ViewTransition key="a" name="hero" onShare={onShare}>
              <ViewTransition
                parentEnter="child-parent-enter"
                onParentEnter={onParentEnter}>
                <div>Page A</div>
              </ViewTransition>
            </ViewTransition>
          );
        }
        return (
          <ViewTransition key="b" name="hero">
            <ViewTransition
              parentEnter="child-parent-enter"
              onParentEnter={onParentEnter}>
              <div>Page B</div>
            </ViewTransition>
          </ViewTransition>
        );
      }

      const root = ReactDOMClient.createRoot(container);

      await act(() => {
        startTransition(() => {
          root.render(<App page="a" />);
        });
      });

      onShare.mockClear();
      onParentEnter.mockClear();

      await act(() => {
        startTransition(() => {
          root.render(<App page="b" />);
        });
      });

      expect(onShare).toHaveBeenCalledTimes(1);
      expect(onParentEnter).not.toHaveBeenCalled();
    });

    it('does not fire onParentExit when ancestor exit is none', async () => {
      const onParentExit = jest.fn();

      function App({show}) {
        if (!show) {
          return null;
        }
        return (
          <ViewTransition exit="none">
            <ViewTransition
              parentExit="nested-parent-exit"
              onParentExit={onParentExit}>
              <div>Item</div>
            </ViewTransition>
          </ViewTransition>
        );
      }

      const root = ReactDOMClient.createRoot(container);

      await act(() => {
        startTransition(() => {
          root.render(<App show={true} />);
        });
      });

      onParentExit.mockClear();

      await act(() => {
        startTransition(() => {
          root.render(<App show={false} />);
        });
      });

      expect(onParentExit).not.toHaveBeenCalled();
    });

    it('does not fire onParentEnter when ancestor enter is none', async () => {
      const onParentEnter = jest.fn();

      function App({show}) {
        if (!show) {
          return null;
        }
        return (
          <ViewTransition enter="none">
            <ViewTransition
              parentEnter="nested-parent-enter"
              onParentEnter={onParentEnter}>
              <div>Item</div>
            </ViewTransition>
          </ViewTransition>
        );
      }

      const root = ReactDOMClient.createRoot(container);

      await act(() => {
        startTransition(() => {
          root.render(<App show={false} />);
        });
      });

      onParentEnter.mockClear();

      await act(() => {
        startTransition(() => {
          root.render(<App show={true} />);
        });
      });

      expect(onParentEnter).not.toHaveBeenCalled();
    });

    // @gate enableViewTransitionParentEnterExit
    it('relays parentExit chain through unstyled parentExit', async () => {
      const onParentExit = jest.fn();

      function App({show}) {
        if (!show) {
          return null;
        }
        return (
          <ViewTransition exit="page-exit">
            <div>
              <ViewTransition parentExit="auto">
                <ViewTransition
                  parentExit="nested-exit"
                  onParentExit={onParentExit}>
                  <div>Item</div>
                </ViewTransition>
              </ViewTransition>
            </div>
          </ViewTransition>
        );
      }

      const root = ReactDOMClient.createRoot(container);

      await act(() => {
        startTransition(() => {
          root.render(<App show={true} />);
        });
      });

      onParentExit.mockClear();

      await act(() => {
        startTransition(() => {
          root.render(<App show={false} />);
        });
      });

      expect(onParentExit).toHaveBeenCalledTimes(1);
    });

    // @gate enableViewTransitionParentEnterExit
    it('fires onParentExit when ancestor ViewTransition exits with handler only', async () => {
      const onParentExit = jest.fn();
      const onRelayParentExit = jest.fn();
      const onParentExitDeep = jest.fn();

      function App({show}) {
        if (!show) {
          return null;
        }
        return (
          <ViewTransition onExit={onParentExit}>
            <div>
              <ViewTransition onParentExit={onRelayParentExit}>
                <ViewTransition onParentExit={onParentExitDeep}>
                  <div>Item</div>
                </ViewTransition>
              </ViewTransition>
            </div>
          </ViewTransition>
        );
      }

      const root = ReactDOMClient.createRoot(container);

      await act(() => {
        startTransition(() => {
          root.render(<App show={true} />);
        });
      });

      onParentExit.mockClear();
      onRelayParentExit.mockClear();
      onParentExitDeep.mockClear();

      await act(() => {
        startTransition(() => {
          root.render(<App show={false} />);
        });
      });

      expect(onParentExit).toHaveBeenCalledTimes(1);
      expect(onRelayParentExit).toHaveBeenCalledTimes(1);
      expect(onParentExitDeep).toHaveBeenCalledTimes(1);
    });

    // @gate enableViewTransitionParentEnterExit
    it('fires onParentEnter when ancestor ViewTransition enters with handler only', async () => {
      const onParentEnter = jest.fn();
      const onRelayParentEnter = jest.fn();
      const onParentEnterDeep = jest.fn();

      function App({show}) {
        if (!show) {
          return null;
        }
        return (
          <ViewTransition onEnter={onParentEnter}>
            <div>
              <ViewTransition onParentEnter={onRelayParentEnter}>
                <ViewTransition onParentEnter={onParentEnterDeep}>
                  <div>Item</div>
                </ViewTransition>
              </ViewTransition>
            </div>
          </ViewTransition>
        );
      }

      const root = ReactDOMClient.createRoot(container);

      await act(() => {
        startTransition(() => {
          root.render(<App show={false} />);
        });
      });

      onParentEnter.mockClear();
      onRelayParentEnter.mockClear();
      onParentEnterDeep.mockClear();

      await act(() => {
        startTransition(() => {
          root.render(<App show={true} />);
        });
      });

      expect(onParentEnter).toHaveBeenCalledTimes(1);
      expect(onRelayParentEnter).toHaveBeenCalledTimes(1);
      expect(onParentEnterDeep).toHaveBeenCalledTimes(1);
    });

    it('does not fire onParentEnter when ancestor enter is none with handler only', async () => {
      const onParentEnter = jest.fn();

      function App({show}) {
        if (!show) {
          return null;
        }
        return (
          <ViewTransition enter="none">
            <ViewTransition onParentEnter={onParentEnter}>
              <div>Item</div>
            </ViewTransition>
          </ViewTransition>
        );
      }

      const root = ReactDOMClient.createRoot(container);

      await act(() => {
        startTransition(() => {
          root.render(<App show={false} />);
        });
      });

      onParentEnter.mockClear();

      await act(() => {
        startTransition(() => {
          root.render(<App show={true} />);
        });
      });

      expect(onParentEnter).not.toHaveBeenCalled();
    });

    // @gate enableViewTransitionParentEnterExit
    it('relays parentEnter chain to handler-only child through intermediate divs', async () => {
      const onParentEnter = jest.fn();
      const onParentEnterNested = jest.fn();

      function App({show}) {
        if (!show) {
          return null;
        }
        return (
          <ViewTransition onEnter={onParentEnter}>
            <div>
              <div>
                <ViewTransition onParentEnter={onParentEnterNested}>
                  <div>Item</div>
                </ViewTransition>
              </div>
            </div>
          </ViewTransition>
        );
      }

      const root = ReactDOMClient.createRoot(container);

      await act(() => {
        startTransition(() => {
          root.render(<App show={false} />);
        });
      });

      onParentEnter.mockClear();
      onParentEnterNested.mockClear();

      await act(() => {
        startTransition(() => {
          root.render(<App show={true} />);
        });
      });

      expect(onParentEnter).toHaveBeenCalledTimes(1);
      expect(onParentEnterNested).toHaveBeenCalledTimes(1);
    });

    it('enters without props and does not fire handlers', async () => {
      const startViewTransitionSpy = jest.fn(document.startViewTransition);
      document.startViewTransition = startViewTransitionSpy;

      function App({show}) {
        if (!show) {
          return null;
        }
        return (
          <ViewTransition>
            <div>Hello</div>
          </ViewTransition>
        );
      }

      const root = ReactDOMClient.createRoot(container);

      await act(() => {
        root.render(<App show={false} />);
      });
      expect(startViewTransitionSpy).not.toHaveBeenCalled();

      await act(() => {
        startTransition(() => {
          root.render(<App show={true} />);
        });
      });

      expect(startViewTransitionSpy).toHaveBeenCalled();
    });

    it('exits without props and does not fire handlers', async () => {
      const startViewTransitionSpy = jest.fn(document.startViewTransition);
      document.startViewTransition = startViewTransitionSpy;

      function App({show}) {
        if (!show) {
          return null;
        }
        return (
          <ViewTransition>
            <div>Goodbye</div>
          </ViewTransition>
        );
      }

      const root = ReactDOMClient.createRoot(container);

      await act(() => {
        startTransition(() => {
          root.render(<App show={true} />);
        });
      });
      startViewTransitionSpy.mockClear();

      await act(() => {
        startTransition(() => {
          root.render(<App show={false} />);
        });
      });

      expect(startViewTransitionSpy).toHaveBeenCalled();
    });

    // @gate enableViewTransitionParentEnterExit
    it('fires onParentEnter when ancestor ViewTransition has no props', async () => {
      const onParentEnterNested = jest.fn();

      function App({show}) {
        if (!show) {
          return null;
        }
        return (
          <ViewTransition>
            <div>
              <ViewTransition onParentEnter={onParentEnterNested}>
                <div>Item</div>
              </ViewTransition>
            </div>
          </ViewTransition>
        );
      }

      const root = ReactDOMClient.createRoot(container);

      await act(() => {
        startTransition(() => {
          root.render(<App show={false} />);
        });
      });

      onParentEnterNested.mockClear();

      await act(() => {
        startTransition(() => {
          root.render(<App show={true} />);
        });
      });

      expect(onParentEnterNested).toHaveBeenCalledTimes(1);
    });

    // @gate enableViewTransitionParentEnterExit
    it('fires onParentExit when ancestor ViewTransition has no props', async () => {
      const onParentExitNested = jest.fn();

      function App({show}) {
        if (!show) {
          return null;
        }
        return (
          <ViewTransition>
            <div>
              <ViewTransition onParentExit={onParentExitNested}>
                <div>Item</div>
              </ViewTransition>
            </div>
          </ViewTransition>
        );
      }

      const root = ReactDOMClient.createRoot(container);

      await act(() => {
        startTransition(() => {
          root.render(<App show={true} />);
        });
      });

      onParentExitNested.mockClear();

      await act(() => {
        startTransition(() => {
          root.render(<App show={false} />);
        });
      });

      expect(onParentExitNested).toHaveBeenCalledTimes(1);
    });

    async function expectSiblingsToAnimate(kind) {
      const names = [];
      const startViewTransition = document.startViewTransition;
      document.startViewTransition = function (options) {
        names.push(
          Array.from(container.querySelectorAll('i'), element => [
            element.textContent,
            !!element.style.viewTransitionName,
          ]),
        );
        return startViewTransition(options);
      };
      let setText;
      function Changes() {
        const [text, _setText] = React.useState('short');
        setText = _setText;
        const deferred = React.useDeferredValue(text);
        return <p>{kind === 'a transition' ? text : deferred}</p>;
      }
      const root = ReactDOMClient.createRoot(container);
      await act(() =>
        root.render(
          <div>
            <ViewTransition>
              <Changes />
            </ViewTransition>
            <section>
              <ViewTransition>
                <i>nested</i>
              </ViewTransition>
            </section>
            <ViewTransition>
              <i>sibling</i>
            </ViewTransition>
          </div>,
        ),
      );
      await act(() => {
        if (kind === 'a transition') {
          startTransition(() => setText('much longer'));
        } else {
          setText('much longer');
        }
      });
      expect(container.querySelector('p').textContent).toBe('much longer');
      expect(names).toEqual([
        [
          ['nested', true],
          ['sibling', true],
        ],
      ]);
    }

    it('animates siblings that did not change, because they may move, in a transition', async () => {
      await expectSiblingsToAnimate('a transition');
    });

    it('animates siblings that did not change, because they may move, in a deferred value', async () => {
      await expectSiblingsToAnimate('a deferred value');
    });

    it('animates siblings that did not change, because they may move, after a pause', async () => {
      const names = [];
      const startViewTransition = document.startViewTransition;
      document.startViewTransition = function (options) {
        names.push(
          Array.from(
            container.querySelectorAll('i'),
            element => !!element.style.viewTransitionName,
          ),
        );
        return startViewTransition(options);
      };
      const setters = {};
      // It has new elements each time, but they're the same as before.
      function Child({name}) {
        const [value, setValue] = React.useState(0);
        setters[name] = setValue;
        return <u title={name === 'other' ? value : 'same'} />;
      }
      function Data() {
        const [promise, setPromise] = React.useState(null);
        setters.data = setPromise;
        return promise !== null ? React.use(promise) : null;
      }
      const Content = React.memo(() => (
        <section>
          <p>
            <Child name="same" />
          </p>
          <p>
            <Child name="other" />
          </p>
        </section>
      ));
      const root = ReactDOMClient.createRoot(container);
      await act(() =>
        root.render(
          <div>
            <ViewTransition>
              <i>sibling</i>
            </ViewTransition>
            <Content />
            <Data />
          </div>,
        ),
      );
      let resolve;
      await act(() =>
        startTransition(() => {
          setters.same(1);
          setters.data(new Promise(fn => (resolve = fn)));
        }),
      );
      await act(() => ReactDOM.flushSync(() => setters.other(1)));
      expect(names).toEqual([]);
      await act(() => resolve(null));
      expect(names).toEqual([[true]]);
    });

    // In jsdom, these are empty. Then every element looks like it clips its content, and
    // that's always animated.
    function mockStyles() {
      const spy = jest.spyOn(window, 'getComputedStyle').mockReturnValue({
        position: 'static',
        clipPath: 'none',
        overflow: 'visible',
        filter: 'none',
        mask: 'none',
        borderRadius: '0px',
      });
      return () => spy.mockRestore();
    }

    it('animates what renders the same if it moves', async () => {
      const restoreStyles = mockStyles();
      // Everything is below the text that comes before it.
      Element.prototype.getBoundingClientRect = function () {
        const range = document.createRange();
        range.setStart(container, 0);
        if (container.contains(this)) {
          range.setEndBefore(this);
        }
        return new DOMRect(0, range.toString().length * 10, 100, 20);
      };
      const onUpdate = jest.fn();
      const Content = () => (
        <section>
          <ViewTransition onUpdate={onUpdate}>
            <i>
              <u />
            </i>
          </ViewTransition>
        </section>
      );
      let setText;
      function App() {
        const [text, _setText] = React.useState('short');
        setText = _setText;
        return (
          <div>
            <p>{text}</p>
            <Content />
          </div>
        );
      }
      const root = ReactDOMClient.createRoot(container);
      await act(() => root.render(<App />));
      await act(() => startTransition(() => setText('much longer')));
      expect(container.textContent).toBe('much longer');
      expect(onUpdate).toHaveBeenCalledTimes(1);
      restoreStyles();
    });

    it('does not animate an element that already rendered in an urgent update', async () => {
      const elements = [<i key="i">{null}</i>, <i key="i">{null}</i>];
      let setCount;
      function Empty() {
        const [count, _setCount] = React.useState(0);
        setCount = _setCount;
        return elements[Math.min(count, 1)];
      }
      const root = ReactDOMClient.createRoot(container);
      await act(() =>
        root.render(
          <ViewTransition>
            <Empty />
          </ViewTransition>,
        ),
      );
      await act(() => setCount(1));
      const start = jest.fn(document.startViewTransition);
      document.startViewTransition = start;
      await act(() => startTransition(() => setCount(2)));
      expect(start).not.toHaveBeenCalled();
    });

    it('does not animate what a paused transition changed and then changed back', async () => {
      const {waitFor} = require('internal-test-utils');
      const startViewTransition = jest.fn(document.startViewTransition);
      document.startViewTransition = startViewTransition;
      const elements = [<b title="0">text</b>, <b title="1">text</b>];
      let setCount;
      const setSlow = [];
      let setInput;
      function Counter() {
        const [count, _setCount] = React.useState(0);
        setCount = _setCount;
        Scheduler.log('Counter ' + count);
        return elements[count % 2];
      }
      function Slow({index}) {
        const [slow, _setSlow] = React.useState(0);
        setSlow[index] = _setSlow;
        Scheduler.log('Slow ' + slow);
        return null;
      }
      function Input() {
        const [input, _setInput] = React.useState('');
        setInput = _setInput;
        return input;
      }
      const root = ReactDOMClient.createRoot(container);
      await act(() =>
        root.render(
          <>
            <Input />
            <ViewTransition>
              <div>
                <p>
                  <Counter />
                </p>
              </div>
            </ViewTransition>
            <Slow index={0} />
            <Slow index={1} />
          </>,
        ),
      );
      Scheduler.unstable_clearLog();
      await act(async () => {
        React.startTransition(() => {
          setCount(1);
          setSlow.forEach(setState => setState(1));
        });
        await waitFor(['Counter 1', 'Slow 1']);
        ReactDOM.flushSync(() => setInput('typed'));
        React.startTransition(() => setCount(2));
      });
      Scheduler.unstable_clearLog();
      expect(container.innerHTML).toBe(
        'typed<div><p><b title="0">text</b></p></div>',
      );
      expect(startViewTransition).not.toHaveBeenCalled();
    });

    // The root knows whether it has a ViewTransition, but this one mounts after the
    // transition has started to render.
    it('animates a ViewTransition that mounts while a transition is paused', async () => {
      const {waitFor} = require('internal-test-utils');
      const startViewTransition = jest.fn(document.startViewTransition);
      document.startViewTransition = startViewTransition;
      const onUpdate = jest.fn();
      const Value = React.createContext(0);
      let setValue;
      let setIsShown;
      function App({children}) {
        const [value, _setValue] = React.useState(0);
        setValue = _setValue;
        return <Value value={value}>{children}</Value>;
      }
      function Slow() {
        Scheduler.log('Slow ' + React.useContext(Value));
        return null;
      }
      function ValueText() {
        return <p>{React.useContext(Value)}</p>;
      }
      function Content() {
        const [isShown, _setIsShown] = React.useState(false);
        setIsShown = _setIsShown;
        return isShown ? (
          <ViewTransition onUpdate={onUpdate}>
            <ValueText />
          </ViewTransition>
        ) : null;
      }
      const root = ReactDOMClient.createRoot(container);
      await act(() =>
        root.render(
          <App>
            <Slow />
            <Slow />
            <Content />
          </App>,
        ),
      );
      Scheduler.unstable_clearLog();
      await act(async () => {
        React.startTransition(() => setValue(1));
        await waitFor(['Slow 1']);
        ReactDOM.flushSync(() => setIsShown(true));
        expect(container.innerHTML).toBe('<p>0</p>');
      });
      Scheduler.unstable_clearLog();
      expect(container.textContent).toBe('1');
      expect(startViewTransition).toHaveBeenCalledTimes(1);
      expect(onUpdate).toHaveBeenCalledTimes(1);
    });

    it('does not start a view transition if only the state of a component changed', async () => {
      const start = jest.fn(document.startViewTransition);
      document.startViewTransition = start;
      const Context = React.createContext(0);
      const same = <i key="same">same</i>;
      let setState;
      function Outer() {
        const [state, _setState] = React.useState(0);
        setState = _setState;
        Scheduler.log(state);
        return [<Context key="context" value={state} />, same];
      }
      const root = ReactDOMClient.createRoot(container);
      await act(() =>
        root.render(
          <ViewTransition>
            <p>
              <Outer />
            </p>
          </ViewTransition>,
        ),
      );
      assertLog([0]);
      start.mockClear();
      await act(() => startTransition(() => setState(1)));
      assertLog([1]);
      expect(start).toHaveBeenCalledTimes(0);
    });

    it('does not animate a boundary if only a ref in it changed', async () => {
      const restoreStyles = mockStyles();
      const onUpdate = jest.fn();
      let setState;
      function App() {
        const [state, _setState] = React.useState(0);
        setState = _setState;
        return (
          <ViewTransition onUpdate={onUpdate}>
            <i ref={() => Scheduler.log('ref ' + state)}>same</i>
          </ViewTransition>
        );
      }
      const root = ReactDOMClient.createRoot(container);
      await act(() => root.render(<App />));
      assertLog(['ref 0']);
      await act(() => startTransition(() => setState(1)));
      assertLog(['ref 0', 'ref 1']);
      expect(onUpdate).toHaveBeenCalledTimes(0);
      restoreStyles();
    });

    // The view transitions that start after something was updated twice.
    async function countStarts(render, update) {
      const start = jest.fn(document.startViewTransition);
      document.startViewTransition = start;
      const root = ReactDOMClient.createRoot(container);
      await act(() => root.render(render()));
      start.mockClear();
      Scheduler.unstable_clearLog();
      await update();
      return start.mock.calls.length;
    }

    it('does not start a view transition if a boundary retries and is the same', async () => {
      let setState;
      let resolve;
      const promise = new Promise(r => (resolve = r));
      const Data = () => {
        React.use(promise);
        return null;
      };
      const Content = React.memo(({isWaiting}) => (
        <ViewTransition>
          <p>
            <Suspense fallback="loading">
              <i>
                <u />
              </i>
              {isWaiting ? <Data /> : null}
            </Suspense>
          </p>
        </ViewTransition>
      ));
      function App() {
        const [state, _setState] = React.useState(0);
        setState = _setState;
        return <Content isWaiting={state === 1} version={state} />;
      }
      const count = await countStarts(
        () => <App />,
        async () => {
          await act(() => setState(1));
          expect(container.textContent).toBe('loading');
          await act(() => setState(2));
          // This one goes through the list.
          await act(() => setState(3));
          expect(container.textContent).toBe('');
          document.startViewTransition.mockClear();
          await act(() => resolve());
        },
      );
      expect(count).toBe(0);
    });

    it('does not start a view transition if a retry suspends again', async () => {
      const startViewTransitionSpy = jest.fn(document.startViewTransition);
      document.startViewTransition = startViewTransitionSpy;
      const root = ReactDOMClient.createRoot(container);
      await act(() =>
        root.render(
          <ViewTransition>
            <main>
              <p>Next to it</p>
              <Suspense fallback={<p>Loading</p>}>
                <AsyncText text="A" />
                <AsyncText text="B" />
              </Suspense>
            </main>
          </ViewTransition>,
        ),
      );
      Scheduler.unstable_clearLog();
      expect(container.textContent).toBe('Next to itLoading');
      // The retry only rendered to request B.
      expect(textCache.has('B')).toBe(true);
      expect(startViewTransitionSpy).not.toHaveBeenCalled();

      // This one doesn't get any further either.
      await act(() => resolveText('A'));
      Scheduler.unstable_clearLog();
      expect(container.textContent).toBe('Next to itLoading');
      expect(startViewTransitionSpy).not.toHaveBeenCalled();

      await act(() => resolveText('B'));
      Scheduler.unstable_clearLog();
      expect(container.textContent).toBe('Next to itAB');
      expect(startViewTransitionSpy).toHaveBeenCalledTimes(1);
    });

    it('does not start a view transition for an update to what was removed', async () => {
      let setShown;
      let setRemoved;
      const Removed = () => {
        const [state, setState] = React.useState(0);
        setRemoved = setState;
        return <u title={state} />;
      };
      const Shown = () => {
        const [shown, setState] = React.useState(true);
        setShown = setState;
        return <p>{shown ? <Removed /> : null}</p>;
      };
      const Later = () => {
        Scheduler.log('Later');
        return null;
      };
      let setLater;
      const Laters = () => {
        const [state, setState] = React.useState(0);
        setLater = setState;
        return [
          <Later key="1" state={state} />,
          <Later key="2" state={state} />,
        ];
      };
      const count = await countStarts(
        () => (
          <>
            <section>
              <Shown />
              <div>
                <ViewTransition>
                  <i>same</i>
                </ViewTransition>
              </div>
            </section>
            <Laters />
          </>
        ),
        async () => {
          const {waitFor} = require('internal-test-utils');
          startTransition(() => {
            setRemoved(1);
            setLater(1);
          });
          await waitFor(['Later']);
          ReactDOM.flushSync(() => setShown(false));
          Scheduler.unstable_flushAllWithoutAsserting();
          Scheduler.unstable_clearLog();
        },
      );
      expect(count).toBe(0);
    });

    async function expectNameForEachElement(where) {
      const names = [];
      const collect = () =>
        names.push(
          Array.from(
            document.querySelectorAll('h1, p'),
            element => element.style.viewTransitionName,
          ).filter(name => name !== '' && name !== 'none'),
        );
      const startViewTransition = document.startViewTransition;
      document.startViewTransition = function (options) {
        collect();
        const transition = startViewTransition(options);
        collect();
        return transition;
      };
      let setText;
      function Header() {
        return <h1>Title</h1>;
      }
      function Body() {
        const [text, _setText] = React.useState('short');
        setText = _setText;
        return <p>{text}</p>;
      }
      function Card() {
        return (
          <>
            <Header />
            <Body />
          </>
        );
      }
      const root = ReactDOMClient.createRoot(
        where === 'document' ? document : container,
      );
      const portal = document.createElement('div');
      document.body.appendChild(portal);
      await act(() =>
        root.render(
          where === 'document' ? (
            <html>
              <head />
              <ViewTransition name="card">
                <body>
                  <Card />
                </body>
              </ViewTransition>
            </html>
          ) : where === 'nested' ? (
            <ViewTransition name="outer">
              <section>
                <ViewTransition name="card">
                  <Card />
                </ViewTransition>
              </section>
            </ViewTransition>
          ) : (
            <ViewTransition name="card">
              {where === 'portal' ? (
                ReactDOM.createPortal(<Card />, portal)
              ) : (
                <Card />
              )}
            </ViewTransition>
          ),
        ),
      );
      await act(() => startTransition(() => setText('much longer')));
      expect(names.length).toBe(2);
      expect(names[0]).toEqual(['card', 'card_1']);
      // The same one can't be there twice.
      expect(new Set(names[1]).size).toBe(names[1].length);
      expect(names[1]).toEqual(names[0]);

      await act(() => root.unmount());
      portal.remove();
      document.body.appendChild(container);
    }

    it('gives each element of a component its own name', async () => {
      await expectNameForEachElement('root');
    });

    it('gives each element of a component in a portal its own name', async () => {
      await expectNameForEachElement('portal');
    });

    it('gives each element in a nested ViewTransition its own name', async () => {
      await expectNameForEachElement('nested');
    });

    it('gives each element of a component in the body its own name', async () => {
      await expectNameForEachElement('document');
    });

    it('does not warn about a name that is only used once', async () => {
      function Child() {
        React.useLayoutEffect(() => {});
        return <p />;
      }
      function App({mode, name}) {
        return (
          <React.Activity mode={mode}>
            <ViewTransition name={name}>
              <Child />
            </ViewTransition>
          </React.Activity>
        );
      }
      const root = ReactDOMClient.createRoot(container);
      await act(() => root.render(<App mode="visible" name="hero" />));
      await act(() => root.render(<App mode="hidden" name="hero" />));
      await act(() => root.render(<App mode="visible" name="hero" />));
      await act(() => root.render(<App mode="visible" name="hero" />));
      await act(() => root.render(<App mode="visible" name="other" />));
      await act(() => root.render(<App mode="visible" name="other" />));
      // act fails if something was logged.
      expect(container.querySelectorAll('p').length).toBe(1);
    });

    // @gate enableGestureTransition
    it('clones siblings that did not change for a gesture', async () => {
      Element.prototype.animate = () => ({
        pause() {},
        cancel() {},
        finished: Promise.resolve(),
      });
      const clones = [];
      document.startViewTransition = function ({update}) {
        // The clone is on the screen for the snapshot.
        clones.push(
          Array.from(
            document.querySelectorAll('main'),
            element => element.textContent,
          ),
        );
        update();
        return {
          ready: Promise.resolve(),
          finished: Promise.resolve(),
          skipTransition() {},
        };
      };
      let setPage;
      function Page() {
        const [page, _setPage] = React.useOptimistic('A');
        setPage = _setPage;
        return <b>{page}</b>;
      }
      const root = ReactDOMClient.createRoot(container);
      await act(() =>
        root.render(
          <main>
            <h1>Title</h1>
            <ViewTransition>
              <div>
                <i>before</i>
                <Page />
                <i>after</i>
              </div>
            </ViewTransition>
          </main>,
        ),
      );
      expect(container.textContent).toBe('TitlebeforeAafter');
      let cancel;
      await act(() => {
        cancel = React.unstable_startGestureTransition(
          {currentTime: 0, animate: () => () => {}},
          () => setPage('B'),
        );
      });
      expect(clones[0]).toContain('TitlebeforeBafter');
      await act(() => cancel());
      expect(container.textContent).toBe('TitlebeforeAafter');
    });

    [false, true].forEach(didStart => {
      const when = didStart
        ? 'after its animation started'
        : 'before its animation starts';
      // @gate enableGestureTransition
      it(`shows a transition that waited for a gesture that ends ${when}`, async () => {
        Element.prototype.animate = () => ({
          pause() {},
          cancel() {},
          finished: Promise.resolve(),
        });
        let start;
        document.startViewTransition = function ({update}) {
          update();
          return {
            ready: new Promise(resolve => {
              start = resolve;
            }),
            finished: new Promise(() => {}),
            skipTransition() {},
          };
        };
        let setPage;
        let setNumber;
        function Page() {
          const [page, _setPage] = React.useOptimistic('A');
          setPage = _setPage;
          return <b>{page}</b>;
        }
        function Other() {
          const [number, _setNumber] = React.useState(0);
          setNumber = _setNumber;
          return <i>{number}</i>;
        }
        const root = ReactDOMClient.createRoot(container);
        await act(() =>
          root.render(
            <main>
              <ViewTransition>
                <div>
                  <Page />
                </div>
              </ViewTransition>
              <Other />
            </main>,
          ),
        );
        let cancel;
        await act(() => {
          startTransition(() => setNumber(1));
          cancel = React.unstable_startGestureTransition(
            {currentTime: 0, animate: () => () => {}},
            () => setPage('B'),
          );
        });
        if (didStart) {
          await act(() => start());
        }
        await act(() => cancel());
        // Until then, everything waits for the browser.
        await act(() => start());
        expect(container.textContent).toBe('A1');
      });
    });

    describe('skipped transitions', () => {
      async function renderWithSkippedTransition(message) {
        const startViewTransitionSpy = jest.fn(({update}) => {
          update();
          return {
            ready: Promise.reject(
              new DOMException(message, 'InvalidStateError'),
            ),
            finished: Promise.resolve(),
            skipTransition() {},
          };
        });
        document.startViewTransition = startViewTransitionSpy;

        function App({show}) {
          if (!show) {
            return null;
          }
          return (
            <ViewTransition>
              <div>Hello</div>
            </ViewTransition>
          );
        }

        const onRecoverableError = jest.fn();
        const root = ReactDOMClient.createRoot(container, {
          onRecoverableError,
        });
        await act(() => {
          root.render(<App show={false} />);
        });
        await act(() => {
          startTransition(() => {
            root.render(<App show={true} />);
          });
        });
        expect(startViewTransitionSpy).toHaveBeenCalled();
        expect(container.textContent).toBe('Hello');
        return onRecoverableError.mock.calls.map(args => args[0]);
      }

      it('ignores transitions skipped because the document is hidden', async () => {
        const errors = await renderWithSkippedTransition(
          'Transition was aborted because of invalid state. Document hidden',
        );
        expect(errors).toEqual([]);
      });

      it('reports transitions skipped for other reasons', async () => {
        const message =
          'Transition was aborted because of invalid state. Unsupported layout or style';
        const errors = await renderWithSkippedTransition(message);
        expect(errors.length).toBe(1);
        expect(errors[0].message).toBe(message);
      });

      it('adds a hint in DEV when capturing a snapshot fails', async () => {
        const message =
          'Transition was aborted because of invalid state. Snapshot capture failed';
        const errors = await renderWithSkippedTransition(message);
        expect(errors.length).toBe(1);
        if (__DEV__) {
          expect(errors[0].message).toContain(
            'This usually means that two elements have the same ' +
              'view-transition-name at the same time.',
          );
          expect(errors[0].cause.message).toBe(message);
        } else {
          expect(errors[0].message).toBe(message);
        }
      });
    });

    it('does not drop input events while a View Transition is starting', async () => {
      let pendingUpdate = null;
      document.startViewTransition = function ({update}) {
        // Hold the mutation phase like a browser does until the old state
        // has been captured.
        pendingUpdate = update;
        return {
          ready: Promise.resolve(),
          finished: Promise.resolve(),
          skipTransition() {},
        };
      };

      const onChange = jest.fn();
      let setItems;
      function App() {
        const [items, _setItems] = React.useState(['a']);
        setItems = _setItems;
        return (
          <>
            <input type="text" value="" onChange={onChange} />
            {items.map(item => (
              <ViewTransition key={item}>
                <div>{item}</div>
              </ViewTransition>
            ))}
          </>
        );
      }

      const root = ReactDOMClient.createRoot(container);
      await act(() => {
        root.render(<App />);
      });

      await act(() => {
        startTransition(() => {
          setItems(['a', 'b']);
        });
      });
      // The commit is now waiting for the browser to start the transition.
      expect(pendingUpdate).not.toBe(null);

      const input = container.querySelector('input');
      input.focus();
      const setter = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'value',
      ).set;
      setter.call(input, 'x');
      input.dispatchEvent(new Event('input', {bubbles: true}));

      // The keystroke must not be swallowed by the event system being
      // disabled while we wait for the View Transition.
      expect(onChange).toHaveBeenCalledTimes(1);

      await act(() => {
        pendingUpdate();
      });
    });

    it('does not drop input events after the update that follows a View Transition', async () => {
      let startUpdate = null;
      document.startViewTransition = function ({update}) {
        const updated = new Promise(resolve => {
          startUpdate = () => {
            update();
            resolve();
          };
        });
        return {ready: updated, finished: updated, skipTransition() {}};
      };
      const onClick = jest.fn();
      const root = ReactDOMClient.createRoot(container);
      const show = text =>
        root.render(
          <ViewTransition>
            <button onClick={onClick}>{text}</button>
          </ViewTransition>,
        );
      await act(() => show('first'));
      await act(() => startTransition(() => show('second')));
      expect(container.textContent).toBe('first');
      await act(() => startUpdate());
      expect(container.textContent).toBe('second');
      await act(() => show('third'));
      expect(container.textContent).toBe('third');

      container.querySelector('button').click();
      expect(onClick).toHaveBeenCalledTimes(1);
    });

    // Regression test for https://github.com/react/react/issues/38452
    it('restores the styles of an inline element that it showed as a block', async () => {
      // JSDOM has no layout. A block inside of an inline element splits it into
      // three rects, and the ones around the block are empty.
      const line = new DOMRect(0, 0, 50, 20);
      const empty = new DOMRect(0, 0, 0, 0);
      Element.prototype.getClientRects = function () {
        return this.querySelector('p') === null ? [line] : [empty, line, empty];
      };
      const stylesheet = document.createElement('style');
      stylesheet.textContent = 'span { display: inline; }';
      document.head.appendChild(stylesheet);
      const during = [];
      document.startViewTransition = function ({update}) {
        update();
        container.querySelectorAll('span').forEach(({style}) => {
          during.push([style.display, style.marginTop, style.marginBottom]);
        });
        return {
          ready: Promise.resolve(),
          finished: Promise.resolve(),
          skipTransition() {},
        };
      };

      const paddings = {paddingTop: 10, paddingBottom: 12};
      function App() {
        return (
          <>
            <ViewTransition>
              <span style={paddings}>
                <p>Block</p>
              </span>
            </ViewTransition>
            <ViewTransition>
              <span style={paddings}>Inline</span>
            </ViewTransition>
            <ViewTransition>
              <span style={{...paddings, margin: 5, marginTop: 7}}>
                <p>Block</p>
              </span>
            </ViewTransition>
            <ViewTransition>
              <span style={{...paddings, marginBottom: 7}}>Inline</span>
            </ViewTransition>
            <ViewTransition>
              <span ref={element => void (element.style.display = 'block')}>
                <p>Styled by the app</p>
              </span>
            </ViewTransition>
          </>
        );
      }

      const root = ReactDOMClient.createRoot(container);
      try {
        await act(() => {
          startTransition(() => root.render(<App />));
        });
      } finally {
        delete Element.prototype.getClientRects;
        stylesheet.remove();
      }

      expect(during.slice(0, 2)).toEqual([
        ['block', '-10px', '-12px'],
        ['inline-block', '-10px', '-12px'],
      ]);
      expect(
        Array.from(container.querySelectorAll('span')).map(({style}) => [
          style.display,
          style.marginTop,
          style.marginBottom,
        ]),
      ).toEqual([
        ['', '', ''],
        ['', '', ''],
        ['', '7px', '5px'],
        ['', '', '7px'],
        ['block', '', ''],
      ]);
    });

    // Regression test for https://github.com/react/react/issues/38444
    describe('if there are many boundaries', () => {
      let log;
      let animations;

      beforeEach(() => {
        log = [];
        animations = [];
        const measure = Element.prototype.getBoundingClientRect;
        Element.prototype.getBoundingClientRect = function () {
          log.push('read');
          return measure.call(this);
        };
        Object.defineProperty(
          CSSStyleDeclaration.prototype,
          'viewTransitionName',
          {
            configurable: true,
            get() {
              return this._viewTransitionName || '';
            },
            set(name) {
              if (this.viewTransitionName !== name) {
                this._viewTransitionName = name;
                log.push('write');
              }
            },
          },
        );
        Element.prototype.getAnimations = function () {
          log.push('getAnimations');
          return [];
        };
        Element.prototype.animate = function () {
          const animation = {
            isCanceled: false,
            cancel() {
              animation.isCanceled = true;
            },
          };
          animations.push(animation);
          return animation;
        };
        document.startViewTransition = function ({update}) {
          log.push('old state');
          update();
          log.push('new state');
          return {
            ready: Promise.resolve(),
            finished: Promise.resolve(),
            skipTransition() {},
          };
        };
        jest
          .spyOn(navigator, 'userAgent', 'get')
          .mockReturnValue('Mozilla/5.0 Chrome/158.0.0.0 Safari/537.36');
      });

      afterEach(() => {
        delete CSSStyleDeclaration.prototype.viewTransitionName;
        jest.restoreAllMocks();
      });

      async function moveOneItem(count) {
        const items = Array.from({length: count}, (_, i) => i);
        function List({order}) {
          return order.map(id => (
            <ViewTransition key={id}>
              <p>{'item' + id}</p>
            </ViewTransition>
          ));
        }
        const root = ReactDOMClient.createRoot(container);
        await act(() => root.render(<List order={items} />));
        const moved = items.slice(1).concat(items[0]);
        log = [];
        await act(() => {
          startTransition(() => root.render(<List order={moved} />));
        });
        expect(container.lastChild.textContent).toBe('item0');
        // Nothing keeps its name.
        container.querySelectorAll('p').forEach(({style}) => {
          expect(style.viewTransitionName).toBe('');
        });
      }

      it('measures all of them before it writes to them', async () => {
        await moveOneItem(10);
        // Only the start of each group of the same entries.
        const phases = log.filter((entry, i) => entry !== log[i - 1]);
        expect(phases.slice(0, 4)).toEqual([
          'read',
          'write',
          'old state',
          'read',
        ]);
        expect(phases.filter(entry => entry === 'read').length).toBe(2);
        expect(phases).toContain('getAnimations');
      });

      it('does not read all of the animations in Chrome', async () => {
        await moveOneItem(100);
        expect(log).not.toContain('getAnimations');
        expect(animations.length).toBeGreaterThan(0);
        expect(animations.every(({isCanceled}) => isCanceled)).toBe(true);
      });
    });

    describe('if a commit waits for images', () => {
      let images;

      beforeEach(() => {
        images = [];
        HTMLImageElement.prototype.decode = function () {
          return new Promise(resolve => {
            images.push({element: this, load: resolve});
          });
        };
        Object.defineProperty(HTMLImageElement.prototype, 'complete', {
          configurable: true,
          get: () => false,
        });
      });

      afterEach(() => {
        delete HTMLImageElement.prototype.decode;
        delete HTMLImageElement.prototype.complete;
        delete navigator.connection;
      });

      // Unlike `act`, this doesn't run the timers.
      async function flush() {
        for (let i = 0; i < 5; i++) {
          await null;
        }
        Scheduler.unstable_flushAllWithoutAsserting();
        for (let i = 0; i < 5; i++) {
          await null;
        }
      }

      async function renderImage(root) {
        startTransition(() => {
          root.render(
            <ViewTransition>
              <img src="/slow" />
            </ViewTransition>,
          );
        });
        await flush();
      }

      // Regression test for https://github.com/react/react/issues/38476
      it('stops its timers once the images are there', async () => {
        const timers = jest.getTimerCount();
        const root = ReactDOMClient.createRoot(container);
        await renderImage(root);
        expect(container.innerHTML).toBe('');
        expect(images.length).toBe(1);
        expect(jest.getTimerCount()).toBeGreaterThan(timers);

        Object.defineProperty(HTMLImageElement.prototype, 'complete', {
          configurable: true,
          get: () => true,
        });
        images[0].load();
        await flush();
        expect(container.querySelector('img')).toBe(images[0].element);
        expect(jest.getTimerCount()).toBe(timers);
      });

      // Regression test for https://github.com/react/react/issues/38522
      it('does not throw if the connection goes away', async () => {
        let reads = 0;
        Object.defineProperty(navigator, 'connection', {
          configurable: true,
          get: () => (reads++ === 0 ? {downlink: 3.2} : null),
        });
        const root = ReactDOMClient.createRoot(container);
        await renderImage(root);
        expect(reads).toBe(1);
        images[0].load();
        await flush();
        expect(container.querySelector('img')).toBe(images[0].element);
      });

      describe('that need longer than it would wait', () => {
        const createResource = (initiatorType, startTime, transferSize) => ({
          initiatorType,
          startTime,
          duration: 100,
          responseEnd: startTime + 100,
          transferSize,
        });

        afterEach(() => {
          delete performance.getEntriesByType;
        });

        // This image has about 250 KB, so 4 Mbit/s are needed to get it in half a second.
        async function isShownAfter(time, resources) {
          performance.getEntriesByType = type =>
            type === 'resource' ? resources : [];
          const root = ReactDOMClient.createRoot(container);
          startTransition(() => {
            root.render(
              <ViewTransition>
                <img src="/large" width="1000" height="1000" />
              </ViewTransition>,
            );
          });
          await flush();
          expect(container.innerHTML).toBe('');
          jest.advanceTimersByTime(time);
          await flush();
          return container.querySelector('img') !== null;
        }

        it('waits only shortly if other files were slow', async () => {
          expect(
            await isShownAfter(100, [
              createResource('script', 0, 30000),
              // These say nothing about it: one comes from the cache, one from an API.
              createResource('script', 200, 0),
              createResource('fetch', 400, 1000000),
            ]),
          ).toBe(true);
        });

        it('waits longer if other files were fast, also at the same time', async () => {
          const resources = [
            createResource('script', 0, 30000),
            createResource('css', 0, 30000),
          ];
          expect(await isShownAfter(100, resources)).toBe(false);
          jest.advanceTimersByTime(800);
          await flush();
          expect(container.querySelector('img')).not.toBe(null);
        });
      });
    });

    describe('if several roots have view transitions', () => {
      let transitions;

      beforeEach(() => {
        transitions = [];
        document.startViewTransition = function ({update}) {
          const transition = {
            skipped: false,
            skipTransition() {
              transition.skipped = true;
            },
          };
          transition.ready = new Promise(resolve => {
            // Like a browser, this calls it later.
            transition.start = async () => {
              await update();
              transition.isAnimating = true;
              resolve();
            };
          });
          transition.finished = new Promise(resolve => {
            transition.finish = resolve;
          });
          // An error in the clean-up is one that nobody handles.
          transition.finished.finally = callback =>
            transition.finished.then(callback).catch(() => {});
          transitions.push(transition);
          return transition;
        };
      });

      afterEach(() => {
        delete HTMLImageElement.prototype.decode;
        delete HTMLImageElement.prototype.complete;
        delete window.navigation;
        delete document.__reactViewTransition;
      });

      function createRoots(count) {
        const roots = [];
        for (let i = 0; i < count; i++) {
          roots.push(
            ReactDOMClient.createRoot(
              container.appendChild(document.createElement('div')),
            ),
          );
        }
        return roots;
      }

      // Unlike `act`, this doesn't run the timers. They end the wait.
      async function flush() {
        for (let i = 0; i < 10; i++) {
          await null;
        }
        Scheduler.unstable_flushAllWithoutAsserting();
        for (let i = 0; i < 10; i++) {
          await null;
        }
      }

      function render(root, children) {
        startTransition(() => {
          root.render(<ViewTransition>{children}</ViewTransition>);
        });
        return flush();
      }

      async function play(transition) {
        transition.start();
        await flush();
        transition.finish();
        await flush();
      }

      it('runs them one after the other', async () => {
        const [a, b, c] = createRoots(3);
        await render(a, <p>A</p>);
        await render(b, <p>B</p>);
        await render(c, <p>C</p>);
        expect(transitions.length).toBe(1);

        // Both of the others waited for this one.
        await play(transitions[0]);
        expect(transitions.length).toBe(2);
        await play(transitions[1]);
        expect(transitions.length).toBe(3);
        await play(transitions[2]);

        expect(transitions.map(t => t.skipped)).toEqual([false, false, false]);
        expect(container.textContent).toBe('ABC');
      });

      it('goes on if a view transition could not be cleaned up', async () => {
        const [a, b] = createRoots(2);
        await render(a, <p>A</p>);
        const [first] = transitions;
        let didThrow = false;
        Element.prototype.getAnimations = () => [
          {
            effect: {
              pseudoElement: '::view-transition-group(a)',
              getKeyframes: () => [],
            },
            cancel() {
              didThrow = true;
              throw new Error('Could not cancel');
            },
          },
        ];
        first.start();
        await flush();
        Element.prototype.getAnimations = () => [];

        await render(b, <p>B</p>);
        let checks = 0;
        const then = first.finished.then;
        first.finished.then = function (...args) {
          if (++checks > 10) {
            throw new Error('It never stops waiting');
          }
          return then.apply(this, args);
        };
        first.finish();
        await flush();
        expect(didThrow).toBe(true);
        expect(transitions.length).toBe(2);
        await play(transitions[1]);
        expect(container.textContent).toBe('AB');
      });

      it('waits for one if its own transition began more than a minute ago', async () => {
        const [a, b] = createRoots(2);
        const resolves = {};
        const data = {
          A: new Promise(resolve => (resolves.A = resolve)),
          B: new Promise(resolve => (resolves.B = resolve)),
        };
        function Data({name}) {
          React.use(data[name]);
          return name;
        }
        await render(a, <Data name="A" />);
        await render(b, <Data name="B" />);
        Scheduler.unstable_advanceTime(61000);

        resolves.A();
        await flush();
        transitions[0].start();
        await flush();
        resolves.B();
        await flush();
        jest.advanceTimersByTime(1000);
        await flush();
        expect(transitions.length).toBe(1);

        transitions[0].finish();
        await flush();
        expect(transitions.length).toBe(2);
        await play(transitions[1]);
        expect(container.textContent).toBe('AB');
      });

      // @gate enableDefaultTransitionIndicator
      it('does not wait for the loading indicator of another root', async () => {
        const navigation = new EventTarget();
        navigation.transition = null;
        navigation.currentEntry = {url: '/', getState: () => null};
        navigation.navigate = (url, {info}) => {
          let handler;
          const event = new Event('navigate');
          event.canIntercept = true;
          event.info = info;
          event.intercept = options => (handler = options.handler);
          navigation.dispatchEvent(event);
          navigation.transition = {};
          navigation.transition.finished = handler();
        };
        window.navigation = navigation;

        const [a, b] = createRoots(2);
        const data = new Promise(() => {});
        function Data() {
          return React.use(data);
        }
        await render(a, <Data />);
        jest.advanceTimersByTime(100);
        expect(navigation.transition).not.toBe(null);

        // This one's data only arrives later, so its indicator stays.
        await render(b, <p>B</p>);
        transitions[0].start();
        await flush();
        expect(container.textContent).toBe('B');
        expect(transitions[0].isAnimating).toBe(true);
      });

      it('waits until a navigation of the app has finished', async () => {
        let finishNavigation;
        window.navigation = {
          transition: {
            finished: new Promise(resolve => (finishNavigation = resolve)),
          },
          addEventListener() {},
          removeEventListener() {},
        };
        const [a, b] = createRoots(2);
        await render(a, <p>A</p>);
        await render(b, <p>B</p>);
        transitions[0].start();
        await flush();
        jest.advanceTimersByTime(3000);
        await flush();
        expect(container.textContent).toBe('A');
        expect(transitions[0].isAnimating).toBe(undefined);

        finishNavigation();
        await flush();
        expect(transitions[0].isAnimating).toBe(true);
        transitions[0].finish();
        await flush();
        expect(transitions.length).toBe(2);
      });

      it('waits for one that started while a commit waited for an image', async () => {
        let loadImage;
        HTMLImageElement.prototype.decode = function () {
          return new Promise(resolve => {
            loadImage = resolve;
          });
        };
        Object.defineProperty(HTMLImageElement.prototype, 'complete', {
          configurable: true,
          get: () => loadImage === null,
        });

        const [a, b] = createRoots(2);
        await render(a, <img src="/slow" />);
        await render(b, <p>B</p>);
        expect(transitions.length).toBe(1);

        const load = loadImage;
        loadImage = null;
        load();
        await flush();
        expect(transitions.length).toBe(1);

        await play(transitions[0]);
        expect(transitions.length).toBe(2);
        await play(transitions[1]);
        expect(transitions.map(t => t.skipped)).toEqual([false, false]);
        expect(container.querySelector('img')).not.toBe(null);
        expect(container.textContent).toBe('B');
      });
    });

    // The boundary has no effects, so the transition is the first commit in which
    // anything visits it after the mutation phase.
    it('removes the names it added inside of a boundary that had no effects', async () => {
      function App({step}) {
        const boundaries = [
          <ViewTransition key="update">
            <p>{'updated ' + step}</p>
          </ViewTransition>,
          step > 0 ? (
            <ViewTransition key="enter">
              <p>entered</p>
            </ViewTransition>
          ) : null,
          <section key="nested">
            {'long'.repeat(step)}
            <div>
              <ViewTransition>
                <p>nested</p>
              </ViewTransition>
            </div>
          </section>,
        ];
        return (
          <>
            <Suspense fallback="Loading">{boundaries}</Suspense>
            <Activity>{boundaries}</Activity>
          </>
        );
      }

      const names = [];
      document.startViewTransition = function ({update}) {
        update();
        container.querySelectorAll('p').forEach(p => {
          names.push(p.style.viewTransitionName);
        });
        return {
          ready: Promise.resolve(),
          finished: Promise.resolve(),
          skipTransition() {},
        };
      };

      const root = ReactDOMClient.createRoot(container);
      await act(() => root.render(<App step={0} />));
      await act(() => {
        startTransition(() => root.render(<App step={1} />));
      });

      // They had names during the transition, and don't anymore.
      expect(names.filter(name => !!name).length).toBeGreaterThan(3);
      const elements = Array.from(container.querySelectorAll('p'));
      expect(elements.length).toBe(6);
      expect(elements.filter(p => !!p.style.viewTransitionName)).toEqual([]);
    });
  });

  // Regression test for https://github.com/react/react/issues/37866
  it('does not warn about a name that another ViewTransition had before', async () => {
    function App({first, second}) {
      return (
        <>
          <ViewTransition name={first}>
            <i />
          </ViewTransition>
          {second && (
            <ViewTransition name={second}>
              <b />
            </ViewTransition>
          )}
        </>
      );
    }
    const root = ReactDOMClient.createRoot(container);
    await act(() => root.render(<App first="cover" />));
    await act(() => root.render(<App />));
    await act(() => root.render(<App second="cover" />));
    // They can also swap their names.
    await act(() => root.render(<App first="other" second="cover" />));
    await act(() => root.render(<App first="cover" second="other" />));

    // It still warns if both are there at the same time.
    await act(() => root.render(<App first="other" second="other" />));
    assertConsoleErrorDev([
      'There are two <ViewTransition name="other"> components with the same name mounted ' +
        'at the same time. This is not supported and will cause View Transitions ' +
        'to error. Try to use a more unique name e.g. by using a namespace prefix ' +
        'and adding the id of an item to the name.\n' +
        '    in ViewTransition (at **)\n' +
        '    in App (at **)',
      'The existing <ViewTransition name="other"> duplicate has this stack trace.\n' +
        '    in ViewTransition (at **)\n' +
        '    in App (at **)',
    ]);
  });

  it('shows a transition in a page without a window', async () => {
    // That's what's left of an iframe that was removed.
    const page = document.implementation.createHTMLDocument('');
    page.startViewTransition = jest.fn(() => {
      throw new Error('There is nothing to animate.');
    });
    const pageContainer = page.body.appendChild(page.createElement('div'));
    function App({value}) {
      return (
        <ViewTransition>
          <p>{value}</p>
        </ViewTransition>
      );
    }
    const root = ReactDOMClient.createRoot(pageContainer);
    await act(() => root.render(<App value="a" />));
    await act(() => startTransition(() => root.render(<App value="b" />)));
    expect(pageContainer.textContent).toBe('b');
    expect(page.startViewTransition).not.toHaveBeenCalled();
    await act(() => root.unmount());
  });
});

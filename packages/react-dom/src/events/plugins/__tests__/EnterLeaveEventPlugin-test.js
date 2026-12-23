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
let act;

describe('EnterLeaveEventPlugin', () => {
  let container;

  beforeEach(() => {
    jest.resetModules();

    React = require('react');
    ReactDOM = require('react-dom');
    ReactDOMClient = require('react-dom/client');
    act = require('internal-test-utils').act;

    // The container has to be attached for events to fire.
    container = document.createElement('div');
    document.body.appendChild(container);
  });

  afterEach(() => {
    document.body.removeChild(container);
    container = null;
    // A test may have replaced it.
    delete document.readyState;
  });

  it('should set onMouseLeave relatedTarget properly in iframe', async () => {
    const iframe = document.createElement('iframe');
    container.appendChild(iframe);
    const iframeDocument = iframe.contentDocument;
    iframeDocument.write(
      '<!DOCTYPE html><html><head></head><body><div></div></body></html>',
    );
    iframeDocument.close();

    const leaveEvents = [];
    const root = ReactDOMClient.createRoot(
      iframeDocument.body.getElementsByTagName('div')[0],
    );
    await act(() => {
      root.render(
        <div
          onMouseLeave={e => {
            e.persist();
            leaveEvents.push(e);
          }}
        />,
      );
    });
    const node = iframeDocument.body.getElementsByTagName('div')[0].firstChild;
    await act(() => {
      node.dispatchEvent(
        new MouseEvent('mouseout', {
          bubbles: true,
          cancelable: true,
          relatedTarget: iframe.contentWindow,
        }),
      );
    });

    expect(leaveEvents.length).toBe(1);
    expect(leaveEvents[0].target).toBe(node);
    expect(leaveEvents[0].relatedTarget).toBe(iframe.contentWindow);
  });

  it('should set onMouseEnter relatedTarget properly in iframe', async () => {
    const iframe = document.createElement('iframe');
    container.appendChild(iframe);
    const iframeDocument = iframe.contentDocument;
    iframeDocument.write(
      '<!DOCTYPE html><html><head></head><body><div></div></body></html>',
    );
    iframeDocument.close();

    const enterEvents = [];
    const root = ReactDOMClient.createRoot(
      iframeDocument.body.getElementsByTagName('div')[0],
    );
    await act(() => {
      root.render(
        <div
          onMouseEnter={e => {
            e.persist();
            enterEvents.push(e);
          }}
        />,
      );
    });
    const node = iframeDocument.body.getElementsByTagName('div')[0].firstChild;
    await act(() => {
      node.dispatchEvent(
        new MouseEvent('mouseover', {
          bubbles: true,
          cancelable: true,
          relatedTarget: null,
        }),
      );
    });

    expect(enterEvents.length).toBe(1);
    expect(enterEvents[0].target).toBe(node);
    expect(enterEvents[0].relatedTarget).toBe(iframe.contentWindow);
  });

  // Regression test for https://github.com/react/react/issues/10906.
  it('should find the common parent after updates', async () => {
    let parentEnterCalls = 0;
    let childEnterCalls = 0;
    let parent = null;

    class Parent extends React.Component {
      render() {
        return (
          <div
            onMouseEnter={() => parentEnterCalls++}
            ref={node => (parent = node)}>
            {this.props.showChild && (
              <div onMouseEnter={() => childEnterCalls++} />
            )}
          </div>
        );
      }
    }

    const root = ReactDOMClient.createRoot(container);
    await act(() => {
      root.render(<Parent />);
    });
    await act(() => {
      root.render(<Parent showChild={true} />);
    });

    // Enter from parent into the child.
    await act(() => {
      parent.dispatchEvent(
        new MouseEvent('mouseout', {
          bubbles: true,
          cancelable: true,
          relatedTarget: parent.firstChild,
        }),
      );
    });

    // Entering a child should fire on the child, not on the parent.
    expect(childEnterCalls).toBe(1);
    expect(parentEnterCalls).toBe(0);
  });

  // Test for https://github.com/react/react/issues/16763.
  it('should call mouseEnter once from sibling rendered inside a nested root', async () => {
    const mockFn = jest.fn();

    class Parent extends React.Component {
      constructor(props) {
        super(props);
        this.parentEl = React.createRef();
      }

      componentDidMount() {
        ReactDOMClient.createRoot(this.parentEl.current).render(
          <MouseEnterDetect />,
        );
      }

      render() {
        return <div ref={this.parentEl} />;
      }
    }

    class MouseEnterDetect extends React.Component {
      constructor(props) {
        super(props);
        this.firstEl = React.createRef();
        this.siblingEl = React.createRef();
      }

      componentDidMount() {
        this.siblingEl.current.dispatchEvent(
          new MouseEvent('mouseout', {
            bubbles: true,
            cancelable: true,
            relatedTarget: this.firstEl.current,
          }),
        );
      }

      render() {
        return (
          <React.Fragment>
            <div ref={this.firstEl} onMouseEnter={mockFn} />
            <div ref={this.siblingEl} />
          </React.Fragment>
        );
      }
    }

    const root = ReactDOMClient.createRoot(container);
    await act(() => {
      root.render(<Parent />);
    });
    expect(mockFn.mock.calls.length).toBe(1);
  });

  it('should call mouseEnter when pressing a non tracked React node in a nested root', async () => {
    const mockFn = jest.fn();

    class Parent extends React.Component {
      constructor(props) {
        super(props);
        this.parentEl = React.createRef();
      }

      componentDidMount() {
        ReactDOMClient.createRoot(this.parentEl.current).render(
          <MouseEnterDetect />,
        );
      }

      render() {
        return <div ref={this.parentEl} />;
      }
    }

    class MouseEnterDetect extends React.Component {
      constructor(props) {
        super(props);
        this.divRef = React.createRef();
        this.siblingEl = React.createRef();
      }

      componentDidMount() {
        const attachedNode = document.createElement('div');
        this.divRef.current.appendChild(attachedNode);
        attachedNode.dispatchEvent(
          new MouseEvent('mouseout', {
            bubbles: true,
            cancelable: true,
            relatedTarget: this.siblingEl.current,
          }),
        );
      }

      render() {
        return (
          <div ref={this.divRef}>
            <div ref={this.siblingEl} onMouseEnter={mockFn} />
          </div>
        );
      }
    }

    const root = ReactDOMClient.createRoot(container);
    await act(() => {
      root.render(<Parent />);
    });
    expect(mockFn.mock.calls.length).toBe(1);
  });

  it('should work with portals outside of the root that has onMouseLeave', async () => {
    const divRef = React.createRef();
    const onMouseLeave = jest.fn();

    function Component() {
      return (
        <div onMouseLeave={onMouseLeave}>
          {ReactDOM.createPortal(<div ref={divRef} />, document.body)}
        </div>
      );
    }

    const root = ReactDOMClient.createRoot(container);

    await act(() => {
      root.render(<Component />);
    });

    // Leave from the portal div
    await act(() => {
      divRef.current.dispatchEvent(
        new MouseEvent('mouseout', {
          bubbles: true,
          cancelable: true,
          relatedTarget: document.body,
        }),
      );
    });

    expect(onMouseLeave).toHaveBeenCalledTimes(1);
  });

  it('should work with portals that have onMouseEnter outside of the root', async () => {
    const divRef = React.createRef();
    const otherDivRef = React.createRef();
    const onMouseEnter = jest.fn();

    function Component() {
      return (
        <div ref={divRef}>
          {ReactDOM.createPortal(
            <div ref={otherDivRef} onMouseEnter={onMouseEnter} />,
            document.body,
          )}
        </div>
      );
    }

    const root = ReactDOMClient.createRoot(container);

    await act(() => {
      root.render(<Component />);
    });

    // Leave from the portal div
    divRef.current.dispatchEvent(
      new MouseEvent('mouseout', {
        bubbles: true,
        cancelable: true,
        relatedTarget: otherDivRef.current,
      }),
    );

    expect(onMouseEnter).toHaveBeenCalledTimes(1);
  });

  describe('nested roots', () => {
    let log;
    let outer;
    let host;
    let inner;

    function Box({name, ...props}) {
      return (
        <div
          {...props}
          onMouseEnter={() => log.push('enter ' + name)}
          onMouseLeave={() => log.push('leave ' + name)}
        />
      );
    }

    beforeEach(async () => {
      log = [];
      outer = React.createRef();
      host = React.createRef();
      inner = React.createRef();
      await act(() => {
        ReactDOMClient.createRoot(container).render(
          <Box name="outer">
            <div ref={outer} />
            <div ref={host} />
          </Box>,
        );
      });
      await act(() => {
        ReactDOMClient.createRoot(host.current).render(
          <Box name="inner">
            <div ref={inner} />
          </Box>,
        );
      });
    });

    function move(from, to) {
      log.length = 0;
      if (from !== null) {
        from.dispatchEvent(
          new MouseEvent('mouseout', {bubbles: true, relatedTarget: to}),
        );
      }
      if (to !== null) {
        to.dispatchEvent(
          new MouseEvent('mouseover', {bubbles: true, relatedTarget: from}),
        );
      }
      return log.slice();
    }

    // https://github.com/react/react/issues/7135
    // https://github.com/react/react/issues/17064
    it('should only enter and leave the inner root when the mouse stays inside of the outer one', () => {
      expect(move(outer.current, inner.current)).toEqual(['enter inner']);
      expect(move(inner.current, outer.current)).toEqual(['leave inner']);
      expect(move(outer.current, host.current)).toEqual([]);
      expect(move(host.current, inner.current)).toEqual(['enter inner']);
    });

    it('should enter and leave both roots when the mouse comes from outside', () => {
      expect(move(null, inner.current)).toEqual(['enter outer', 'enter inner']);
      expect(move(inner.current, null)).toEqual(['leave inner', 'leave outer']);
      expect(move(document.body, inner.current)).toEqual([
        'enter outer',
        'enter inner',
      ]);
      expect(move(inner.current, document.body)).toEqual([
        'leave inner',
        'leave outer',
      ]);
    });
  });

  // Regression test for https://github.com/react/react/issues/13956
  // and https://github.com/react/react/issues/16566
  it('enters what is below an element that was removed', async () => {
    const log = [];
    const listen = name => ({
      onMouseEnter: () => log.push('enter ' + name),
      onMouseLeave: () => log.push('leave ' + name),
    });
    function App({isCovered}) {
      return (
        <div id="parent" {...listen('parent')}>
          <div id="below" {...listen('below')} />
          {isCovered ? <div id="cover" {...listen('cover')} /> : null}
        </div>
      );
    }
    const move = (from, to, types) =>
      act(() => {
        types.forEach(type => {
          const [target, relatedTarget] =
            type === 'mouseout' ? [from, to] : [to, from];
          target.dispatchEvent(
            new MouseEvent(type, {
              bubbles: true,
              cancelable: true,
              relatedTarget,
            }),
          );
        });
      });
    const both = ['mouseout', 'mouseover'];

    const root = ReactDOMClient.createRoot(container);
    await act(() => root.render(<App isCovered={true} />));
    const parent = container.firstChild;
    const [below, cover] = parent.childNodes;
    await move(document.body, cover, both);
    expect(log).toEqual(['enter parent', 'enter cover']);

    log.length = 0;
    await act(() => root.render(<App isCovered={false} />));
    // Firefox only sends one event if the element under the mouse was removed.
    await move(parent, below, ['mouseover']);
    expect(log).toEqual(['enter below']);

    log.length = 0;
    await move(below, parent, both);
    expect(log).toEqual(['leave below']);

    // Chrome sends both, but from the parent.
    log.length = 0;
    await move(parent, below, both);
    expect(log).toEqual(['enter below']);
    log.length = 0;
    await move(below, document.body, both);
    expect(log).toEqual(['leave below', 'leave parent']);

    // Safari only sends one, and says that the mouse comes from nowhere.
    await act(() => root.render(<App isCovered={true} />));
    const newCover = parent.childNodes[1];
    await move(document.body, newCover, both);
    await act(() => root.render(<App isCovered={false} />));
    log.length = 0;
    await move(null, below, ['mouseover']);
    expect(log).toEqual(['enter below']);

    // This time, it really comes from outside.
    log.length = 0;
    await move(below, null, ['mouseout']);
    await move(null, below, ['mouseover']);
    expect(log).toEqual([
      'leave below',
      'leave parent',
      'enter parent',
      'enter below',
    ]);

    // It left to what's around the root, before the element that it was over was removed.
    await act(() => root.render(<App isCovered={true} />));
    await move(below, parent.childNodes[1], both);
    await move(parent.childNodes[1], document.body, ['mouseout']);
    await act(() => root.render(<App isCovered={false} />));
    log.length = 0;
    await move(null, below, ['mouseover']);
    expect(log).toEqual(['enter parent', 'enter below']);
  });

  it('enters an element if the mouse comes from what is not hydrated yet', async () => {
    const log = [];
    const listen = name => ({
      onMouseEnter: () => log.push('enter ' + name),
      onMouseLeave: () => log.push('leave ' + name),
      onMouseOver: () => log.push('over ' + name),
    });
    // The server still sends what's in the boundary, so it only has a fallback.
    Object.defineProperty(document, 'readyState', {
      configurable: true,
      get: () => 'loading',
    });
    container.innerHTML =
      '<div><!--$?--><template id="B:0"></template><i></i><!--/$--><b></b></div>' +
      '<section></section>';
    await act(() => {
      ReactDOMClient.hydrateRoot(
        container,
        <>
          <div {...listen('parent')}>
            <React.Suspense fallback={<i />}>text</React.Suspense>
            <b {...listen('button')} />
          </div>
          <section {...listen('section')} />
        </>,
      );
    });
    const inside = container.querySelector('i');
    const button = container.querySelector('b');
    const move = (from, to, types) =>
      act(() => {
        types.forEach(type => {
          const [target, relatedTarget] =
            type === 'mouseout' ? [from, to] : [to, from];
          target.dispatchEvent(
            new MouseEvent(type, {
              bubbles: true,
              cancelable: true,
              relatedTarget,
            }),
          );
        });
      });
    await move(inside, button, ['mouseout', 'mouseover']);
    expect(log).toEqual([
      'over button',
      'over parent',
      'enter parent',
      'enter button',
    ]);
    log.length = 0;
    await move(button, inside, ['mouseout', 'mouseover']);
    // It's still inside of the parent.
    expect(log).toEqual(['leave button']);
    // The browser removes what the mouse is over, so it only says where it is now.
    log.length = 0;
    await move(inside, button, ['mouseover']);
    expect(log).toEqual(['over button', 'over parent', 'enter button']);
  });

  describe.each(['Mouse', 'Pointer'])(
    'if the mouse gets to what is not hydrated yet (%s)',
    kind => {
      let log;
      let resolve;
      let root;
      let setIsThere;
      const get = tag => container.querySelector(tag);
      const listen = name => ({
        ['on' + kind + 'Enter']: () => log.push('enter ' + name),
        ['on' + kind + 'Leave']: () => log.push('leave ' + name),
      });
      const dispatch = (type, target, relatedTarget) =>
        act(() =>
          target.dispatchEvent(
            new MouseEvent(kind.toLowerCase() + type, {
              bubbles: true,
              cancelable: true,
              relatedTarget,
            }),
          ),
        );

      beforeEach(async () => {
        log = [];
        let isClient = false;
        const promise = new Promise(r => (resolve = r));
        const Late = () => {
          if (isClient) {
            React.use(promise);
          }
          return <i {...listen('late')}>late</i>;
        };
        const late = (
          <React.Suspense fallback={null}>
            <Late />
          </React.Suspense>
        );
        const never = new Promise(() => {});
        const Never = () => {
          if (isClient) {
            React.use(never);
          }
          return <em>never</em>;
        };
        const LateParent = () => {
          const [isThere, set] = React.useState(true);
          setIsThere = set;
          return isThere ? late : null;
        };
        const App = () => (
          <div {...listen('parent')}>
            <b {...listen('first')} />
            <s />
            <button disabled={true} {...listen('disabled')} />
            <LateParent />
            <React.Suspense fallback={null}>
              <Never />
            </React.Suspense>
            <u {...listen('last')} />
          </div>
        );
        const ReactDOMServer = require('react-dom/server');
        container.innerHTML = ReactDOMServer.renderToString(<App />);
        isClient = true;
        await act(() => {
          root = ReactDOMClient.hydrateRoot(container, <App />);
        });
      });
      afterEach(() => act(() => root.unmount()));

      // Chromium sends no out event if something appears where the mouse is.
      describe.each([true, false])('with an out event: %s', hasOutEvent => {
        const moveToLate = async () => {
          await dispatch('over', get('b'), document.body);
          expect(log).toEqual(['enter parent', 'enter first']);
          log.length = 0;
          if (hasOutEvent) {
            await dispatch('out', get('b'), get('i'));
            expect(log).toEqual(['leave first']);
          }
          await dispatch('over', get('i'), get('b'));
        };

        it('does not enter the parent again', async () => {
          await moveToLate();
          await dispatch('out', get('i'), get('u'));
          await dispatch('over', get('u'), get('i'));
          expect(log).toEqual(['leave first', 'enter last']);
          log.length = 0;
          await dispatch('out', get('u'), document.body);
          expect(log).toEqual(['leave last', 'leave parent']);
        });

        it('does not enter the parent again once it hydrates', async () => {
          await moveToLate();
          await act(() => resolve());
          expect(log).toEqual(['leave first', 'enter late']);
          log.length = 0;
          await dispatch('out', get('i'), document.body);
          expect(log).toEqual(['leave late', 'leave parent']);
        });

        it('does not enter the parent again if it goes away', async () => {
          await moveToLate();
          const late = get('i');
          await act(() => setIsThere(false));
          expect(get('i')).toBe(null);
          await dispatch('over', get('u'), late);
          expect(log).toEqual(['leave first', 'enter last']);
        });
      });

      it('leaves an element if there is no out event, also if all is hydrated', async () => {
        await act(() => resolve());
        await dispatch('over', get('b'), document.body);
        log.length = 0;
        await dispatch('over', get('i'), get('b'));
        expect(log).toEqual(['leave first', 'enter late']);
        log.length = 0;
        await dispatch('out', get('i'), get('b'));
        await dispatch('over', get('b'), get('i'));
        expect(log).toEqual(['leave late', 'enter first']);
      });

      it.each(['div', 's'])(
        'does not enter the parent again if nothing was called on the way (from <%s>)',
        async tag => {
          await dispatch('over', get(tag), document.body);
          expect(log).toEqual(['enter parent']);
          await dispatch('out', get(tag), get('i'));
          await dispatch('over', get('i'), get(tag));
          await act(() => resolve());
          expect(log).toEqual(['enter parent', 'enter late']);
        },
      );

      it('leaves the parent if the mouse leaves the window from there', async () => {
        await dispatch('over', get('b'), document.body);
        await dispatch('out', get('b'), get('i'));
        await dispatch('over', get('i'), get('b'));
        log.length = 0;
        await dispatch('out', get('i'), null);
        expect(log).toEqual(['leave parent']);
        log.length = 0;
        await act(() => resolve());
        await dispatch('over', get('u'), null);
        expect(log).toEqual(['enter parent', 'enter last']);
      });

      it('enters what has hydrated while the mouse was somewhere else', async () => {
        await dispatch('over', get('b'), document.body);
        await dispatch('out', get('b'), get('i'));
        await dispatch('over', get('i'), get('b'));
        // This doesn't hydrate either.
        await dispatch('out', get('i'), get('em'));
        await dispatch('over', get('em'), get('i'));
        await act(() => resolve());
        log.length = 0;
        await dispatch('out', get('em'), get('i'));
        await dispatch('over', get('i'), get('em'));
        expect(log).toEqual(['enter late']);
      });

      it('does not leave a disabled button that it did not enter', async () => {
        await dispatch('over', get('b'), document.body);
        await dispatch('out', get('b'), get('button'));
        await dispatch('over', get('i'), get('button'));
        await act(() => resolve());
        // Only the events of the mouse aren't called for it.
        const ofButton = kind === 'Pointer' ? ['enter', 'leave'] : [];
        expect(log).toEqual([
          'enter parent',
          'enter first',
          'leave first',
          ...ofButton.map(it => it + ' disabled'),
          'enter late',
        ]);
      });

      it('enters the parent if the mouse comes from outside', async () => {
        await dispatch('over', get('i'), document.body);
        expect(log).toEqual([]);
        await dispatch('out', get('i'), get('u'));
        await dispatch('over', get('u'), get('i'));
        expect(log).toEqual(['enter parent', 'enter last']);
      });
    },
  );

  it('enters an element if HTML from the server that is not hydrated yet was replaced', async () => {
    const log = [];
    container.innerHTML = '<div><p><i></i></p><b></b></div>';
    const outside = document.createElement('main');
    container.appendChild(outside);
    await act(() => {
      ReactDOMClient.createRoot(outside).render(
        <button
          onMouseOver={() => log.push('over')}
          onMouseEnter={() => log.push('enter')}
        />,
      );
      // It's marked as a root, but nothing in it is from React.
      ReactDOMClient.createRoot(container.firstChild);
    });
    const over = (target, relatedTarget) =>
      act(() =>
        target.dispatchEvent(
          new MouseEvent('mouseover', {bubbles: true, relatedTarget}),
        ),
      );
    const inside = container.querySelector('i');
    await over(inside, document.body);
    inside.remove();
    await over(outside.firstChild, null);
    expect(log).toEqual(['over', 'enter']);
  });

  it('enters a parent once if an element is removed that hydrated because of the mouse', async () => {
    const log = [];
    const never = new Promise(() => {});
    let isClient = false;
    const Late = () => {
      if (isClient) {
        React.use(never);
      }
      return <i>late</i>;
    };
    const late = (
      <React.Suspense>
        <Late />
      </React.Suspense>
    );
    let setRemoved;
    const Removable = () => {
      const [isRemoved, set] = React.useState(false);
      setRemoved = set;
      return isRemoved ? null : <b>content</b>;
    };
    const app = (
      <div
        onMouseEnter={() => log.push('enter')}
        onMouseLeave={() => log.push('leave')}>
        <React.Suspense>
          <Removable />
        </React.Suspense>
        {late}
        <u>other</u>
      </div>
    );
    const ReactDOMServer = require('react-dom/server');
    container.innerHTML = ReactDOMServer.renderToString(app);
    isClient = true;
    const dispatch = (type, target, relatedTarget) =>
      target.dispatchEvent(
        new MouseEvent(type, {bubbles: true, cancelable: true, relatedTarget}),
      );
    await act(async () => {
      ReactDOMClient.hydrateRoot(container, app);
      // Nothing is hydrated yet, so React replays this once it is.
      dispatch('mouseover', container.querySelector('b'), document.body);
    });
    expect(log).toEqual(['enter']);

    await act(() => setRemoved(true));
    expect(container.querySelector('b')).toBe(null);
    const waiting = container.querySelector('i');
    const other = container.querySelector('u');
    await act(() => dispatch('mouseover', waiting, null));
    await act(() => {
      dispatch('mouseout', waiting, other);
      dispatch('mouseover', other, waiting);
    });
    expect(log).toEqual(['enter']);
    await act(() => dispatch('mouseout', other, document.body));
    expect(log).toEqual(['enter', 'leave']);
  });

  it('enters a parent once if the mouse gets from a removed element to what is not hydrated yet', async () => {
    const log = [];
    let resolve;
    const promise = new Promise(r => {
      resolve = r;
    });
    let isClient = false;
    const Late = () => {
      if (isClient) {
        React.use(promise);
      }
      return <i>late</i>;
    };
    const late = (
      <React.Suspense>
        <Late />
      </React.Suspense>
    );
    let setRemoved;
    const App = () => {
      const [isRemoved, set] = React.useState(false);
      setRemoved = set;
      return (
        <div
          onMouseEnter={() => log.push('enter')}
          onMouseLeave={() => log.push('leave')}>
          {isRemoved ? null : <b>content</b>}
          {late}
          <u>other</u>
        </div>
      );
    };
    const ReactDOMServer = require('react-dom/server');
    container.innerHTML = ReactDOMServer.renderToString(<App />);
    isClient = true;
    await act(() => {
      ReactDOMClient.hydrateRoot(container, <App />);
    });
    const dispatch = (type, target, relatedTarget) =>
      target.dispatchEvent(
        new MouseEvent(type, {bubbles: true, cancelable: true, relatedTarget}),
      );
    await act(() =>
      dispatch('mouseover', container.querySelector('b'), document.body),
    );
    expect(log).toEqual(['enter']);

    await act(() => setRemoved(true));
    const waiting = container.querySelector('i');
    const other = container.querySelector('u');
    await act(() => dispatch('mouseover', waiting, null));
    // Now it hydrates, and React replays the event.
    await act(() => resolve());
    expect(container.querySelector('i')).toBe(waiting);
    expect(log).toEqual(['enter']);
    await act(() => {
      dispatch('mouseout', waiting, other);
      dispatch('mouseover', other, waiting);
    });
    await act(() => dispatch('mouseout', other, document.body));
    expect(log).toEqual(['enter', 'leave']);
  });

  it('does not leave what is around a shadow root when the mouse moves into a root inside', async () => {
    const log = [];
    const listen = name => ({
      onMouseEnter: () => log.push('enter ' + name),
      onMouseLeave: () => log.push('leave ' + name),
    });
    await act(() =>
      ReactDOMClient.createRoot(container).render(
        <div {...listen('parent')}>
          <div {...listen('sibling')} />
          <div {...listen('host')} />
        </div>,
      ),
    );
    const [sibling, host] = container.firstChild.childNodes;
    const shadowRoot = host.attachShadow({mode: 'open'});
    await act(() => ReactDOMClient.createRoot(shadowRoot).render(<button />));
    const move = (from, to) =>
      act(() => {
        const options = {bubbles: true, cancelable: true, composed: true};
        from.dispatchEvent(
          new MouseEvent('mouseout', {...options, relatedTarget: to}),
        );
        to.dispatchEvent(
          new MouseEvent('mouseover', {...options, relatedTarget: from}),
        );
      });
    await move(document.body, sibling);
    log.length = 0;
    await move(sibling, shadowRoot.firstChild);
    expect(log).toEqual(['leave sibling', 'enter host']);
  });

  // https://github.com/react/react/issues/6807
  it('leaves the parent of an element that was removed', async () => {
    const log = [];
    function App({isOpen}) {
      return (
        <div>
          <div
            onMouseEnter={() => log.push('enter')}
            onMouseLeave={() => log.push('leave')}>
            {isOpen ? <b /> : <i />}
          </div>
          <div />
        </div>
      );
    }
    const move = (from, to) =>
      act(() => {
        to.dispatchEvent(
          new MouseEvent('mouseover', {
            bubbles: true,
            cancelable: true,
            relatedTarget: from,
          }),
        );
      });
    const root = ReactDOMClient.createRoot(container);
    await act(() => root.render(<App isOpen={false} />));
    const [parent, sibling] = container.firstChild.childNodes;
    const removed = parent.firstChild;
    await move(document.body, removed);
    expect(log).toEqual(['enter']);
    await act(() => root.render(<App isOpen={true} />));
    // Safari doesn't send a mouseout event, and says that the mouse comes from the
    // element that was removed.
    await move(removed, sibling);
    expect(log).toEqual(['enter', 'leave']);

    // Or it moved to what replaced it.
    log.length = 0;
    const next = parent.firstChild;
    await move(document.body, next);
    await act(() => root.render(<App isOpen={false} />));
    log.length = 0;
    await move(next, parent.firstChild);
    expect(log).toEqual([]);

    // Or it left the root.
    const last = parent.firstChild;
    await act(() => root.render(<App isOpen={true} />));
    await move(last, document.body);
    expect(log).toEqual(['leave']);
    await move(document.body, sibling);
    expect(log).toEqual(['leave']);
  });

  it('leaves the parent if its handler replaced what the mouse entered', async () => {
    const log = [];
    function App() {
      const [isOpen, setIsOpen] = React.useState(false);
      return (
        <div>
          <div
            onMouseEnter={() => {
              log.push('enter');
              ReactDOM.flushSync(() => setIsOpen(true));
            }}
            onMouseLeave={() => log.push('leave')}>
            {isOpen ? <b /> : <i />}
          </div>
          <div />
        </div>
      );
    }
    const dispatch = (type, target, relatedTarget) =>
      act(() => {
        target.dispatchEvent(
          new MouseEvent(type, {bubbles: true, relatedTarget}),
        );
      });
    const root = ReactDOMClient.createRoot(container);
    await act(() => root.render(<App />));
    const [parent, sibling] = container.firstChild.childNodes;
    const removed = parent.firstChild;
    await dispatch('mouseover', sibling, document.body);
    // This replaces it, so the mouseover event of the removed element gets lost.
    await dispatch('mouseout', sibling, removed);
    expect(log).toEqual(['enter']);
    // Firefox notices that something else is there now.
    await dispatch('mouseover', parent.firstChild, sibling);
    expect(log).toEqual(['enter']);

    await act(() => root.render(null));
    log.length = 0;
    await act(() => root.render(<App />));
    const [nextParent, nextSibling] = container.firstChild.childNodes;
    const nextRemoved = nextParent.firstChild;
    await dispatch('mouseover', nextSibling, document.body);
    await dispatch('mouseout', nextSibling, nextRemoved);
    // Safari doesn't.
    await dispatch('mouseover', nextSibling, nextRemoved);
    expect(log).toEqual(['enter', 'leave']);
  });

  it('does not leave what is around a root in a shadow root if an element in it was removed', async () => {
    const log = [];
    const shadowRoot = container.attachShadow({mode: 'open'});
    const root = ReactDOMClient.createRoot(shadowRoot);
    const render = isOpen =>
      act(() =>
        root.render(
          <div
            onMouseEnter={() => log.push('enter')}
            onMouseLeave={() => log.push('leave')}>
            {isOpen ? <b /> : <i />}
          </div>,
        ),
      );
    const enter = target =>
      act(() => {
        target.dispatchEvent(
          new MouseEvent('mouseover', {bubbles: true, composed: true}),
        );
      });
    await render(true);
    const parent = shadowRoot.firstChild;
    await enter(parent.firstChild);
    await render(false);
    await enter(parent.firstChild);
    expect(log).toEqual(['enter']);
  });

  it('enters an element once if the document is another root', async () => {
    const log = [];
    const otherDocument = document.implementation.createHTMLDocument();
    const otherContainer = otherDocument.createElement('div');
    const otherRoot = ReactDOMClient.createRoot(otherContainer);
    // The document listens to the mouse before it's a root.
    await act(() => otherRoot.render(<p onMouseEnter={() => {}} />));
    const documentRoot = ReactDOMClient.createRoot(otherDocument);
    await act(() =>
      documentRoot.render(
        <html>
          <body>
            <p onMouseEnter={() => log.push('document')} />
          </body>
        </html>,
      ),
    );
    await act(() => {
      otherDocument
        .querySelector('p')
        .dispatchEvent(new MouseEvent('mouseover', {bubbles: true}));
    });
    expect(log).toEqual(['document']);
  });

  // Libraries that test with simulated events do this, such as Ariakit.
  it('does not leave a disabled element that the mouse never entered', async () => {
    const log = [];
    const root = ReactDOMClient.createRoot(container);
    await act(() =>
      root.render(
        <div>
          <button onMouseLeave={() => log.push('leave button')} />
          <ul
            onMouseEnter={() => log.push('enter list')}
            onMouseLeave={() => log.push('leave list')}>
            <li style={{pointerEvents: 'none'}} />
          </ul>
          <p onMouseEnter={() => log.push('enter text')} />
        </div>,
      ),
    );
    const [button, list, text] = container.firstChild.childNodes;
    const dispatch = (type, target, relatedTarget) =>
      act(() => {
        target.dispatchEvent(
          new MouseEvent(type, {bubbles: true, relatedTarget}),
        );
      });
    await dispatch('mouseover', button, document.body);
    // The mouse moves to the disabled element, which gets no event.
    await dispatch('mouseout', button, null);
    expect(log).toEqual(['leave button']);
    // From there it leaves the root.
    await dispatch('mouseover', document.body, list.firstChild);
    expect(log).toEqual(['leave button']);
    // Or it moves inside of it.
    await dispatch('mouseover', button, document.body);
    await dispatch('mouseout', button, null);
    log.length = 0;
    await dispatch('mouseover', text, list.firstChild);
    expect(log).toEqual([]);
  });

  it('does not enter an element again that moved with its container', async () => {
    const log = [];
    const kept = document.createElement('div');
    function Slot() {
      const ref = React.useRef(null);
      React.useLayoutEffect(() => {
        ref.current.appendChild(kept);
      }, []);
      return <div ref={ref} />;
    }
    function App({slot}) {
      return (
        <main>
          <Slot key={slot} />
          {ReactDOM.createPortal(
            <button
              onMouseEnter={() => log.push('enter')}
              onMouseLeave={() => log.push('leave')}
            />,
            kept,
          )}
        </main>
      );
    }
    const root = ReactDOMClient.createRoot(container);
    await act(() => root.render(<App slot="a" />));
    const button = kept.firstChild;
    const move = (target, type, relatedTarget) =>
      act(() =>
        target.dispatchEvent(
          new MouseEvent(type, {bubbles: true, relatedTarget}),
        ),
      );
    await move(button, 'mouseover', null);
    expect(log).toEqual(['enter']);
    // The first slot goes, with the button in it, and a layout effect puts it into the new one.
    await act(() => root.render(<App slot="b" />));
    expect(container.contains(button)).toBe(true);
    // Browsers look again what's under the mouse.
    await move(button, 'mouseover', container.querySelector('main'));
    expect(log).toEqual(['enter']);
    await move(button, 'mouseout', null);
    expect(log).toEqual(['enter', 'leave']);
  });
});

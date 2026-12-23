/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @emails react-core
 */

'use strict';

// React only listens to CSS transitions and animations once an element has a prop for
// them.
describe('ReactDOMLateEvents', () => {
  let React;
  let ReactDOM;
  let ReactDOMClient;
  let ReactDOMServer;
  let act;
  let elements;
  let log;

  beforeEach(() => {
    jest.resetModules();
    React = require('react');
    ReactDOM = require('react-dom');
    ReactDOMClient = require('react-dom/client');
    ReactDOMServer = require('react-dom/server');
    act = require('internal-test-utils').act;
    elements = [];
    log = [];
  });

  afterEach(() => {
    elements.forEach(element => element.remove());
  });

  function append(tag = 'div', parent = document.body) {
    const element = parent.ownerDocument.createElement(tag);
    parent.appendChild(element);
    elements.push(element);
    return element;
  }

  async function render(node, container = append()) {
    const root = ReactDOMClient.createRoot(container);
    await act(() => root.render(node));
    return root;
  }

  const listen = name => () => log.push(name);

  function endTransition(target) {
    log = [];
    target.dispatchEvent(
      new Event('transitionend', {bubbles: true, composed: true}),
    );
    return log;
  }

  // Calls the callback with each native event that something starts to listen to.
  function spyOnListeners(target) {
    const types = [];
    const addEventListener = target.addEventListener;
    target.addEventListener = function (type, listener, options) {
      const isCapture = typeof options === 'object' ? options.capture : options;
      types.push(isCapture ? type + ' capture' : type);
      addEventListener.call(this, type, listener, options);
    };
    return types;
  }

  it('only listens to these events once an element has a prop for them', async () => {
    const names = [
      'AnimationCancel',
      'AnimationEnd',
      'AnimationIteration',
      'AnimationStart',
      'TransitionCancel',
      'TransitionEnd',
      'TransitionRun',
      'TransitionStart',
    ];
    const isLate = type => /^(animation|transition)/.test(type);
    const container = append();
    const types = spyOnListeners(container);
    const root = await render(<p onClick={() => {}} />, container);
    expect(types).toContain('click');
    expect(types).toContain('mouseover capture');
    expect(types.filter(isLate)).toEqual([]);

    for (let i = 0; i < names.length; i++) {
      types.length = 0;
      const type = names[i].toLowerCase();
      const suffix = i % 2 === 0 ? '' : 'Capture';
      await act(() =>
        root.render(<p {...{['on' + names[i] + suffix]: null}} />),
      );
      expect(types).toEqual([]);
      const props = {['on' + names[i] + suffix]: listen(type)};
      await act(() => root.render(<p {...props} />));
      expect(types).toEqual([type, type + ' capture']);
      log = [];
      await act(() => {
        container.firstChild.dispatchEvent(new Event(type, {bubbles: true}));
      });
      expect(log).toEqual([type]);
    }

    // Every other root has them from the start.
    const otherContainer = append();
    const otherTypes = spyOnListeners(otherContainer);
    await render(<p />, otherContainer);
    expect(otherTypes.filter(isLate).length).toBe(2 * names.length);
  });

  it('calls a handler that was added later', async () => {
    const container = append();
    const root = await render(<b />, container);
    expect(endTransition(container.firstChild)).toEqual([]);
    await act(() => root.render(<b onTransitionEnd={listen('b')} />));
    expect(endTransition(container.firstChild)).toEqual(['b']);
  });

  it('calls handlers around a portal', async () => {
    const portal = append();
    await render(
      <div
        onTransitionEnd={listen('parent')}
        onTransitionEndCapture={listen('parent capture')}>
        {ReactDOM.createPortal(<i />, portal)}
      </div>,
    );
    expect(endTransition(portal.firstChild)).toEqual([
      'parent capture',
      'parent',
    ]);
  });

  it('calls handlers inside of a portal', async () => {
    const portal = append();
    await render(
      ReactDOM.createPortal(<i onTransitionEnd={listen('inside')} />, portal),
    );
    expect(endTransition(portal.firstChild)).toEqual(['inside']);
  });

  it('calls a handler around a portal that was there first', async () => {
    const portal = append();
    const App = ({handler}) => (
      <div onTransitionEnd={handler}>
        {ReactDOM.createPortal(<i />, portal)}
      </div>
    );
    const root = await render(<App />);
    await act(() => root.render(<App handler={listen('parent')} />));
    expect(endTransition(portal.firstChild)).toEqual(['parent']);
  });

  it('calls a handler around a portal into an iframe', async () => {
    const portal = append('div', append('iframe').contentDocument.body);
    await render(
      <div onTransitionEnd={listen('parent')}>
        {ReactDOM.createPortal(<i />, portal)}
      </div>,
    );
    expect(endTransition(portal.firstChild)).toEqual(['parent']);
  });

  it('calls a handler of a root in an iframe', async () => {
    const container = append('div', append('iframe').contentDocument.body);
    await render(<i onTransitionEnd={listen('root')} />, container);
    expect(endTransition(container.firstChild)).toEqual(['root']);
  });

  it('calls handlers of roots that were added before and after the first one', async () => {
    const containers = [append(), append(), append()];
    const roots = [await render(<i />, containers[0])];
    roots.push(await render(<i onTransitionEnd={listen(1)} />, containers[1]));
    roots.push(await render(<i onTransitionEnd={listen(2)} />, containers[2]));
    await act(() => roots[0].render(<i onTransitionEnd={listen(0)} />));
    containers.forEach((container, i) => {
      expect(endTransition(container.firstChild)).toEqual([i]);
    });
  });

  it('calls handlers of a root inside of a root', async () => {
    const container = append();
    await render(
      <div onTransitionEnd={listen('outer')}>
        <p />
      </div>,
      container,
    );
    const inner = container.querySelector('p');
    await render(<i onTransitionEnd={listen('inner')} />, inner);
    expect(endTransition(inner.firstChild)).toEqual(['inner', 'outer']);
  });

  it('calls a handler in a shadow root', async () => {
    const shadowRoot = append().attachShadow({mode: 'open'});
    await render(<i onTransitionEnd={listen('in shadow')} />, shadowRoot);
    expect(endTransition(shadowRoot.firstChild)).toEqual(['in shadow']);
  });

  it('calls the handlers of a custom element', async () => {
    const container = append();
    await render(
      <x-y
        onTransitionEnd={listen('React')}
        ontransitionend={listen('its own')}
      />,
      container,
    );
    expect(endTransition(container.firstChild)).toEqual(['its own', 'React']);
  });

  it.each(['i', 'x-y'])('calls a handler of a hydrated <%s>', async Type => {
    const container = append();
    const element = <Type onTransitionEnd={listen('hydrated')} />;
    container.innerHTML = ReactDOMServer.renderToString(element);
    expect(endTransition(container.firstChild)).toEqual([]);
    await act(() => ReactDOMClient.hydrateRoot(container, element));
    expect(endTransition(container.firstChild)).toEqual(['hydrated']);
  });

  it('calls a listener of a Fragment ref', async () => {
    const container = append();
    const ref = React.createRef();
    await render(
      <React.Fragment ref={ref}>
        <i />
      </React.Fragment>,
      container,
    );
    ref.current.addEventListener('transitionend', listen('fragment'));
    expect(endTransition(container.firstChild)).toEqual(['fragment']);
  });

  it('is called after a listener that the app has added to the container before', async () => {
    const container = append();
    const root = await render(<i />, container);
    container.addEventListener('transitionend', listen('own'));
    container.addEventListener('transitionend', listen('own capture'), true);
    await act(() =>
      root.render(
        <i
          onTransitionEnd={listen('React')}
          onTransitionEndCapture={listen('React capture')}
        />,
      ),
    );
    // Listeners on the same element are called in the order in which they were added. React
    // was first if it listened from the start.
    expect(endTransition(container.firstChild)).toEqual([
      'own capture',
      'React capture',
      'own',
      'React',
    ]);
  });

  it("isn't called if an earlier listener on the container stops the event", async () => {
    const container = append();
    const root = await render(<i />, container);
    container.addEventListener('transitionend', event =>
      event.stopImmediatePropagation(),
    );
    await act(() => root.render(<i onTransitionEnd={listen('React')} />));
    expect(endTransition(container.firstChild)).toEqual([]);
  });

  it('is called after a listener on the body for a portal into it', async () => {
    const own = listen('own');
    document.body.addEventListener('transitionend', own);
    try {
      const root = await render(
        ReactDOM.createPortal(
          <i id="in-body" onTransitionEnd={listen('React')} />,
          document.body,
        ),
      );
      const target = document.getElementById('in-body');
      expect(endTransition(target)).toEqual(['own', 'React']);
      await act(() => root.unmount());
    } finally {
      document.body.removeEventListener('transitionend', own);
    }
  });

  it('leaves an element in a portal that moved to a popup', async () => {
    // Like a popup, it has a document of its own.
    const popup = append('iframe').contentDocument;
    const portal = append();
    const App = ({children}) => ReactDOM.createPortal(children, portal);
    const root = await render(
      <App>
        <i onMouseLeave={listen('leave')} />
      </App>,
    );
    popup.body.appendChild(portal);
    await act(() =>
      root.render(
        <App>
          <b onMouseLeave={listen('leave b')}>
            <i />
          </b>
        </App>,
      ),
    );
    const over = (target, relatedTarget) =>
      act(() => {
        target.dispatchEvent(
          new popup.defaultView.MouseEvent('mouseover', {
            bubbles: true,
            relatedTarget,
          }),
        );
      });
    await over(portal.querySelector('i'), null);
    await act(() =>
      root.render(
        <App>
          <b onMouseLeave={listen('leave b')} />
        </App>,
      ),
    );
    log = [];
    // The browser doesn't say that the mouse left what was removed.
    await over(popup.body, null);
    expect(log).toEqual(['leave b']);
  });

  it('calls onSelect for a field in a portal that moved to a popup', async () => {
    const popup = append('iframe').contentDocument;
    const portal = append();
    const App = ({children}) => ReactDOM.createPortal(children, portal);
    const root = await render(<App />);
    popup.body.appendChild(portal);
    await act(() =>
      root.render(
        <App>
          <input
            defaultValue="text"
            onMouseEnter={() => {}}
            onSelect={listen('select')}
          />
        </App>,
      ),
    );
    const field = portal.firstChild;
    field.focus();
    field.setSelectionRange(1, 3);
    log = [];
    // Nothing else happens if someone selects with the menu of a phone.
    popup.dispatchEvent(new popup.defaultView.Event('selectionchange'));
    expect(log).toEqual(['select']);
  });
});

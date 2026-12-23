/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @emails react-core
 */

'use strict';

describe('ReactDOMIframe', () => {
  let React;
  let ReactDOMClient;
  let act;

  beforeEach(() => {
    React = require('react');
    ReactDOMClient = require('react-dom/client');
    act = require('internal-test-utils').act;
  });

  it('should trigger load events', async () => {
    const onLoadSpy = jest.fn();
    const container = document.createElement('div');
    const root = ReactDOMClient.createRoot(container);
    await act(() => {
      root.render(React.createElement('iframe', {onLoad: onLoadSpy}));
    });
    const iframe = container.firstChild;

    const loadEvent = document.createEvent('Event');
    loadEvent.initEvent('load', false, false);

    await act(() => {
      iframe.dispatchEvent(loadEvent);
    });

    expect(onLoadSpy).toHaveBeenCalled();
  });

  // https://github.com/react/react/issues/6541
  it('should trigger load events that browsers dispatch while the iframe is inserted', async () => {
    const log = [];
    const container = document.createElement('div');
    const root = ReactDOMClient.createRoot(container);
    const appendChild = container.appendChild;
    container.appendChild = function (node) {
      appendChild.call(this, node);
      const event = new Event('load');
      node.dispatchEvent(event);
      // Chromium does this.
      Object.defineProperty(event, 'target', {configurable: true, value: null});
      return node;
    };
    function App() {
      const [loaded, setLoaded] = React.useState(false);
      React.useLayoutEffect(() => {
        log.push('layout effect');
      }, []);
      return (
        <iframe
          title={loaded ? 'loaded' : 'loading'}
          onLoad={event => {
            log.push('load');
            expect(event.target).toBe(container.firstChild);
            expect(event.currentTarget).toBe(container.firstChild);
            setLoaded(true);
          }}
          onLoadCapture={() => log.push('capture')}
        />
      );
    }
    await act(() => {
      root.render(<App />);
    });
    expect(log).toEqual(['layout effect', 'capture', 'load']);
    expect(container.firstChild.title).toBe('loaded');
  });

  it('updates and unmounts a root in an iframe that was removed', async () => {
    const iframe = document.createElement('iframe');
    document.body.appendChild(iframe);
    const page = iframe.contentDocument;
    const container = page.body.appendChild(page.createElement('div'));
    const log = [];
    function App({value}) {
      React.useEffect(() => {
        log.push('update ' + value);
      }, [value]);
      React.useEffect(() => () => log.push('cleanup'), []);
      return (
        <p>
          <input defaultValue="text" />
          {value}
          <select value={value} onChange={() => {}}>
            <option>{value}</option>
          </select>
        </p>
      );
    }
    const root = ReactDOMClient.createRoot(container);
    await act(() => root.render(<App value="a" />));
    container.querySelector('input').focus();
    iframe.remove();
    await act(() => root.render(<App value="b" />));
    expect(log).toEqual(['update a', 'update b']);
    await act(() => root.unmount());
    expect(log).toEqual(['update a', 'update b', 'cleanup']);
  });
});

/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @emails react-core
 */

'use strict';

describe('ReactStrictMode', () => {
  let React;
  let ReactDOMClient;
  let act;

  beforeEach(() => {
    jest.resetModules();
    React = require('react');
    ReactDOMClient = require('react-dom/client');

    act = require('internal-test-utils').act;
  });

  describe('levels', () => {
    let log;

    beforeEach(() => {
      log = [];
    });

    function Component({label}) {
      React.useEffect(() => {
        log.push(`${label}: useEffect mount`);
        return () => log.push(`${label}: useEffect unmount`);
      });

      React.useLayoutEffect(() => {
        log.push(`${label}: useLayoutEffect mount`);
        return () => log.push(`${label}: useLayoutEffect unmount`);
      });

      log.push(`${label}: render`);

      return null;
    }

    it('should default to not strict', async () => {
      await act(() => {
        const container = document.createElement('div');
        const root = ReactDOMClient.createRoot(container);
        root.render(<Component label="A" />);
      });

      expect(log).toEqual([
        'A: render',
        'A: useLayoutEffect mount',
        'A: useEffect mount',
      ]);
    });

    if (__DEV__) {
      it('should support enabling strict mode via createRoot option', async () => {
        await act(() => {
          const container = document.createElement('div');
          const root = ReactDOMClient.createRoot(container, {
            unstable_strictMode: true,
          });
          root.render(<Component label="A" />);
        });

        expect(log).toEqual([
          'A: render',
          'A: render',
          'A: useLayoutEffect mount',
          'A: useEffect mount',
          'A: useLayoutEffect unmount',
          'A: useEffect unmount',
          'A: useLayoutEffect mount',
          'A: useEffect mount',
        ]);
      });

      it('should include legacy + strict effects mode', async () => {
        await act(() => {
          const container = document.createElement('div');
          const root = ReactDOMClient.createRoot(container);
          root.render(
            <React.StrictMode>
              <Component label="A" />
            </React.StrictMode>,
          );
        });

        expect(log).toEqual([
          'A: render',
          'A: render',
          'A: useLayoutEffect mount',
          'A: useEffect mount',
          'A: useLayoutEffect unmount',
          'A: useEffect unmount',
          'A: useLayoutEffect mount',
          'A: useEffect mount',
        ]);
      });

      it('should allow level to be increased with nesting', async () => {
        await act(() => {
          const container = document.createElement('div');
          const root = ReactDOMClient.createRoot(container);
          root.render(
            <>
              <Component label="A" />
              <React.StrictMode>
                <Component label="B" />,
              </React.StrictMode>
              ,
            </>,
          );
        });

        expect(log).toEqual([
          'A: render',
          'B: render',
          'B: render',
          'A: useLayoutEffect mount',
          'B: useLayoutEffect mount',
          'A: useEffect mount',
          'B: useEffect mount',
          'B: useLayoutEffect unmount',
          'B: useEffect unmount',
          'B: useLayoutEffect mount',
          'B: useEffect mount',
        ]);
      });

      it('should support nested strict mode on initial mount', async () => {
        function Wrapper({children}) {
          return children;
        }
        await act(() => {
          const container = document.createElement('div');
          const root = ReactDOMClient.createRoot(container);
          root.render(
            <Wrapper>
              <Component label="A" />
              <React.StrictMode>
                <Component label="B" />,
              </React.StrictMode>
              ,
            </Wrapper>,
          );
        });

        expect(log).toEqual([
          'A: render',
          'B: render',
          'B: render',
          'A: useLayoutEffect mount',
          'B: useLayoutEffect mount',
          'A: useEffect mount',
          'B: useEffect mount',
          // TODO: this is currently broken
          // 'B: useLayoutEffect unmount',
          // 'B: useEffect unmount',
          // 'B: useLayoutEffect mount',
          // 'B: useEffect mount',
        ]);
      });

      it('should support nested strict mode in an update', async () => {
        function Wrapper({children}) {
          return children;
        }
        const strict = (
          <React.StrictMode key="strict">
            <Component label="B" />
          </React.StrictMode>
        );
        const layouts = [
          // It doesn't matter if something else mounts around it.
          strict,
          <Wrapper key="wrapper">{strict}</Wrapper>,
          <div key="div">{strict}</div>,
          <React.Fragment key="fragment">{strict}</React.Fragment>,
          <React.Suspense key="suspense">{strict}</React.Suspense>,
          <Wrapper key="nested">
            <React.StrictMode>{strict}</React.StrictMode>
          </Wrapper>,
        ];
        for (let i = 0; i < layouts.length; i++) {
          const layout = layouts[i];
          const root = ReactDOMClient.createRoot(document.createElement('div'));
          await act(() => root.render(<div />));
          log = [];
          await act(() =>
            root.render(
              <div>
                <Wrapper>
                  <Component label="A" />
                  {layout}
                </Wrapper>
              </div>,
            ),
          );
          expect(log.filter(entry => !entry.endsWith('render'))).toEqual([
            'A: useLayoutEffect mount',
            'B: useLayoutEffect mount',
            'A: useEffect mount',
            'B: useEffect mount',
            'B: useLayoutEffect unmount',
            'B: useEffect unmount',
            'B: useLayoutEffect mount',
            'B: useEffect mount',
          ]);
        }
      });

      it('should run effects of nested strict mode twice when an Activity appears', async () => {
        function App({mode}) {
          return (
            <React.Activity mode={mode}>
              <Component label="A" />
              <React.StrictMode>
                <Component label="B" />
              </React.StrictMode>
              <React.Activity mode="hidden">
                <React.StrictMode>
                  <Component label="C" />
                </React.StrictMode>
              </React.Activity>
            </React.Activity>
          );
        }
        const root = ReactDOMClient.createRoot(document.createElement('div'));
        await act(() => root.render(<App mode="hidden" />));
        log = [];
        await act(() => root.render(<App mode="visible" />));
        expect(log.filter(entry => !entry.endsWith('render'))).toEqual([
          'A: useLayoutEffect mount',
          'B: useLayoutEffect mount',
          'A: useEffect mount',
          'B: useEffect mount',
          'B: useLayoutEffect unmount',
          'B: useEffect unmount',
          'B: useLayoutEffect mount',
          'B: useEffect mount',
        ]);
      });
    }
  });
});

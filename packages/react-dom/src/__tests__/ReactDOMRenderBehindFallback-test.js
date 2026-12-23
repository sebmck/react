/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @emails react-core
 */

'use strict';

// If something suspends, React shows the fallback and renders the content once more behind it.
// That looks like a waste if nothing comes after what suspended. But the second render has the
// new deferred values, and the first one had the old or initial ones. So it can need other data,
// or none. We tried to leave it out, see Lessons in BRANCH.md.
describe('ReactDOMRenderBehindFallback', () => {
  let React;
  let ReactDOM;
  let act;
  let container;
  let root;

  beforeEach(() => {
    jest.resetModules();
    React = require('react');
    ReactDOM = require('react-dom');
    act = require('internal-test-utils').act;
    container = document.createElement('div');
    root = require('react-dom/client').createRoot(container);
  });

  const never = new Promise(() => {});

  // The preview needs data, and what comes after it doesn't.
  function Preview() {
    const value = React.useDeferredValue('content', 'preview');
    return value === 'preview' ? React.use(never) : value;
  }

  // The same with the tab that was open before.
  function OldTab({tab}) {
    const deferredTab = React.useDeferredValue(tab);
    return deferredTab !== tab ? React.use(never) : 'content';
  }

  const priorities = {
    'an urgent update': update => ReactDOM.flushSync(update),
    'an update': update => update(),
  };
  Object.keys(priorities).forEach(priority => {
    [false, true].forEach(hasSibling => {
      const where = hasSibling ? 'after something else' : 'alone';

      it(`shows the content if only its preview waits: ${priority}, ${where}`, async () => {
        let setIsOpen;
        function App() {
          const [isOpen, _setIsOpen] = React.useState(false);
          setIsOpen = _setIsOpen;
          return (
            <React.Suspense fallback="Loading">
              {hasSibling && 'Title: '}
              {isOpen ? <Preview /> : 'closed'}
            </React.Suspense>
          );
        }
        await act(() => root.render(<App />));
        await act(() => priorities[priority](() => setIsOpen(true)));
        expect(container.textContent).toBe(
          (hasSibling ? 'Title: ' : '') + 'content',
        );
      });

      it(`shows the new tab if only the old one waits: ${priority}, ${where}`, async () => {
        const App = ({tab}) => (
          <React.Suspense fallback="Loading">
            {hasSibling && 'Title: '}
            <OldTab tab={tab} />
          </React.Suspense>
        );
        await act(() => root.render(<App tab="a" />));
        await act(() =>
          priorities[priority](() => root.render(<App tab="b" />)),
        );
        expect(container.textContent).toBe(
          (hasSibling ? 'Title: ' : '') + 'content',
        );
      });
    });
  });
});

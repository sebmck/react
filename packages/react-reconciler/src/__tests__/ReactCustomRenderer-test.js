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
let ReactReconciler;
let act;

// What other renderers can do that our own never do.
describe('ReactCustomRenderer', () => {
  beforeEach(() => {
    jest.resetModules();
    React = require('react');
    ReactReconciler = require('react-reconciler');
    act = require('internal-test-utils').act;
  });

  // Its host context is where something is, and it doesn't check what it gets.
  function createRenderer(maySuspendCommit) {
    let priority = 0;
    const noop = () => {};
    const add = (parent, child) => {
      parent.children.push(child);
    };
    const remove = (parent, child) => {
      parent.children.splice(parent.children.indexOf(child), 1);
    };
    const insert = (parent, child, before) => {
      parent.children.splice(parent.children.indexOf(before), 0, child);
    };
    return ReactReconciler({
      getPublicInstance: instance => instance,
      getRootHostContext: () => ({path: ''}),
      getChildHostContext: ({path}, type) => ({path: path + '/' + type}),
      prepareForCommit: () => null,
      resetAfterCommit: noop,
      preparePortalMount: noop,
      createInstance: (type, props, container, {path}) => ({
        name: path + '/' + type,
        children: [],
      }),
      createTextInstance: (text, container, {path}) => ({
        name: path + '/' + text,
        children: [],
      }),
      appendInitialChild: add,
      finalizeInitialChildren: () => false,
      shouldSetTextContent: () => false,
      appendChild: add,
      appendChildToContainer: add,
      insertBefore: insert,
      insertInContainerBefore: insert,
      removeChild: remove,
      removeChildFromContainer: remove,
      commitUpdate: noop,
      commitTextUpdate: noop,
      clearContainer: noop,
      detachDeletedInstance: noop,
      beforeActiveInstanceBlur: noop,
      afterActiveInstanceBlur: noop,
      maySuspendCommit,
      maySuspendCommitOnUpdate: () => false,
      maySuspendCommitInSyncRender: () => false,
      preloadInstance: () => true,
      startSuspendingCommit: () => null,
      suspendInstance: noop,
      suspendOnActiveViewTransition: noop,
      waitForCommitToBeReady: () => null,
      getSuspendedCommitReason: () => null,
      canSkipUpdate: () => false,
      canMoveInitialChildren: () => false,
      isUnhydratedContainer: () => false,
      prepareForCallback: noop,
      setCurrentUpdatePriority: next => {
        priority = next;
      },
      getCurrentUpdatePriority: () => priority,
      resolveUpdatePriority: () => priority || 32,
      trackSchedulerEvent: noop,
      resolveEventType: () => null,
      resolveEventTimeStamp: () => -1.1,
      shouldAttemptEagerTransition: () => false,
      scheduleTimeout: setTimeout,
      cancelTimeout: clearTimeout,
      noTimeout: -1,
      supportsMicrotasks: true,
      scheduleMicrotask: queueMicrotask,
      isPrimaryRenderer: true,
      supportsMutation: true,
      supportsPersistence: false,
      supportsHydration: false,
      supportsResources: false,
      supportsSingletons: false,
      supportsTestSelectors: false,
      warnsIfNotActing: true,
      requestPostPaintCallback: noop,
      bindToConsole: (method, args) =>
        Function.prototype.bind.apply(console[method], [console, ...args]),
      HostTransitionContext: React.createContext(null),
      NotPendingTransition: null,
      resetFormInstance: noop,
      rendererPackageName: 'custom-renderer',
      rendererVersion: '1.0.0',
    });
  }

  ['an update', 'a transition'].forEach(kind => {
    [
      ['none', () => false],
      ['some', type => type === 'b'],
      ['all', () => true],
    ].forEach(([which, maySuspendCommit]) => {
      it(`creates everything that ${kind} adds if ${which} of the elements can hold up a commit`, async () => {
        const Renderer = createRenderer(maySuspendCommit);
        const container = {name: 'root', children: []};
        const root = Renderer.createContainer(
          container,
          1,
          null,
          false,
          null,
          '',
          error => {
            throw error;
          },
          () => {},
          () => {},
          () => {},
          null,
        );
        let setIsOpen;
        function App() {
          const [isOpen, _setIsOpen] = React.useState(false);
          setIsOpen = _setIsOpen;
          return (
            <main>
              {isOpen ? (
                <a>
                  <b>
                    x<c>y</c>
                  </b>
                  <d />
                </a>
              ) : null}
            </main>
          );
        }
        await act(() => Renderer.updateContainer(<App />, root, null, null));
        await act(() => {
          if (kind === 'an update') {
            setIsOpen(true);
          } else {
            React.startTransition(() => setIsOpen(true));
          }
        });
        const show = ({name, children}) =>
          name + (children.length > 0 ? `[${children.map(show).join()}]` : '');
        expect(container.children.map(show).join()).toBe(
          '/main[/main/a[/main/a/b[/main/a/b/x,/main/a/b/c[/main/a/b/c/y]],/main/a/d]]',
        );
      });
    });
  });
});

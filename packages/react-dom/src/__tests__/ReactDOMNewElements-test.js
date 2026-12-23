/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @emails react-core
 */

'use strict';

describe('ReactDOMNewElements', () => {
  let React;
  let ReactDOM;
  let ReactDOMClient;

  function loadReact() {
    jest.resetModules();
    React = require('react');
    ReactDOM = require('react-dom');
    ReactDOMClient = require('react-dom/client');
  }

  function render(tag, props) {
    const calls = [];
    const addEventListener = Element.prototype.addEventListener;
    Element.prototype.addEventListener = function (name, ...rest) {
      calls.push(name);
      return addEventListener.call(this, name, ...rest);
    };
    const container = document.createElement('div');
    let error = null;
    const root = ReactDOMClient.createRoot(container, {
      onUncaughtError(thrown) {
        error = thrown.message;
      },
    });
    // The root listens to all events.
    calls.length = 0;
    ReactDOM.flushSync(() => root.render(React.createElement(tag, props)));
    Element.prototype.addEventListener = addEventListener;
    const element = container.firstChild;
    const result = {
      html: container.innerHTML,
      value: element && element.value,
      checked: element && element.checked,
      isClickTrapped: element && element.onclick !== null,
      calls,
      error,
    };
    ReactDOM.flushSync(() => root.unmount());
    return result;
  }

  // React remembers which props have no rule of their own, and handles those in a shorter
  // way from the second element on. So the order in which an app uses them must not matter.
  it('sets each prop of the first element and of later ones in the same way', () => {
    const {
      default: possibleStandardNames,
    } = require('react-dom-bindings/src/shared/possibleStandardNames');
    const names = new Set([
      ...Object.values(possibleStandardNames),
      ...['data-id', 'aria-label', 'unknown', 'popover', 'onUnknown', 'on'],
      ...['constructor', 'a b', 'xlinkUnknown'],
    ]);
    // These only take an object.
    names.delete('dangerouslySetInnerHTML');
    names.delete('style');
    // Most of these combinations warn. What they do is the same without that.
    jest.spyOn(console, 'error').mockImplementation(() => {});
    const tags = (
      'a audio button custom-element div form img input link object option ' +
      'path select textarea'
    ).split(' ');
    for (const tag of tags) {
      for (const value of tag === 'input' ? ['', 'text', '3'] : ['text']) {
        // It hasn't seen any prop yet.
        loadReact();
        for (const name of names) {
          const first = render(tag, {[name]: value});
          const later = render(tag, {[name]: value});
          expect([tag, name, value, later]).toEqual([tag, name, value, first]);
        }
      }
    }
  });

  it('sets each handler of the first element and of later ones in the same way', () => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    for (const tag of ['a', 'button', 'custom-element', 'div', 'dialog']) {
      loadReact();
      const {
        registrationNames,
      } = require('react-dom-bindings/src/events/EventRegistry');
      expect(Object.keys(registrationNames).length).toBeGreaterThan(100);
      for (const name of [...Object.keys(registrationNames), 'onUnknown']) {
        // The first one can also add a listener to all roots.
        render(tag, {[name]: () => {}});
        for (const value of [() => {}, 'text', {}, null]) {
          const first = render(tag, {[name]: value});
          const later = render(tag, {[name]: value});
          expect([tag, name, later]).toEqual([tag, name, first]);
        }
      }
      expect(render(tag, {onClick: () => {}}).isClickTrapped).toBe(true);
      for (const name of ['onScroll', 'onScrollEnd']) {
        expect(render(tag, {[name]: () => {}}).calls).toContain(
          name.toLowerCase().slice(2),
        );
      }
    }
  });
});

'use strict';

/**
 * Components for random apps with features that few apps use, and that no other random
 * component has. `compare-apps` and `compare-hydration` use these with `rare`, and
 * coverage of the features said which ones were missing.
 *
 * `tools` is the same as in random-components.js.
 */
function createRareComponents(React, ReactDOM, tools) {
  const {createElement} = React;
  const {log, trackRender, useCounter, renderChildren, getPathProps} = tools;

  // Gives its ref to an element or a component, or makes one of its own. It changes between
  // them, and between a function, an object and none.
  const Forwarding = React.forwardRef(function Forwarding(
    {id, kind, children},
    ref
  ) {
    trackRender(id);
    const state = useCounter(id);
    React.useImperativeHandle(
      kind === 2 ? ref : null,
      () => ({nodeName: `handle ${state}`}),
      [state]
    );
    return createElement(
      state % 3 === 2 ? 'i' : 'b',
      {ref: kind === 2 ? null : ref, title: state},
      children
    );
  });
  const MemoForwarding = React.memo(Forwarding);

  function ForwardsRef({node, id, value}) {
    trackRender(id);
    const state = useCounter(id);
    const object = React.useRef(null);
    const callback = React.useCallback(
      target => log(`forwarded ${id} ${target && target.nodeName}`),
      [id]
    );
    React.useLayoutEffect(() => {
      log(`ref object ${id} ${object.current && object.current.nodeName}`);
    });
    return createElement(
      'div',
      getPathProps(id),
      createElement(
        node.passesValue ? Forwarding : MemoForwarding,
        {
          id: id + '/forwards',
          kind: node.variant,
          ref: [callback, object, null][state % 3],
        },
        node.passesValue ? renderChildren(node, id, value) : 'text'
      )
    );
  }

  // What it measures depends on the build, so this only checks that it changes nothing.
  function HasProfiler({node, id, value}) {
    trackRender(id);
    const state = useCounter(id);
    return createElement(
      React.Profiler,
      {id: 'p' + (state % 2), onRender() {}, key: state % 5 === 4 ? 'b' : 'a'},
      createElement('u', getPathProps(id), state),
      state % 3 === 2 ? null : renderChildren(node, id, value)
    );
  }

  // Without an element of its own, so what's in it changes while others are next to it.
  function FragmentWithRef({node, id, value}) {
    trackRender(id);
    const state = useCounter(id);
    const fragment = React.useRef(null);
    const callback = React.useCallback(
      instance => {
        log(`fragment ${id} ${instance === null ? 'null' : 'attached'}`);
        fragment.current = instance;
        // React today forgets elements that hydrate later (#38253).
        if (instance !== null && !tools.isHydrated) {
          instance.addEventListener('click', () => log(`in fragment ${id}`));
        }
      },
      [id]
    );
    React.useLayoutEffect(() => {
      const instance = fragment.current;
      if (instance !== null) {
        const {body} = globalThis.document;
        const position = instance.compareDocumentPosition(body);
        log(`fragment ${id} ${instance.getRootNode().nodeName} ${position}`);
      }
    });
    return createElement(
      React.Fragment,
      {ref: state % 4 === 3 ? null : callback, key: state % 6 === 5 ? 1 : 0},
      state % 3 === 1 ? createElement('q', {key: 'first'}, state) : null,
      createElement('q', {key: 'own', ...getPathProps(id)}, state),
      renderChildren(node, id, value)
    );
  }

  function defineCustomElement() {
    const {customElements, HTMLElement} = globalThis.window;
    if (customElements && !customElements.get('x-item')) {
      customElements.define(
        'x-item',
        class extends HTMLElement {
          set items(items) {
            // Before that, React is still rendering, and could start over.
            if (this.isConnected) {
              log(`items ${items === null ? null : items.length}`);
            }
            this.currentItems = items;
          }
          get items() {
            return this.currentItems ?? null;
          }
        }
      );
    }
  }

  // React sets a property if the element has one with this name, and an attribute otherwise.
  function CustomElements({node, id, value}) {
    trackRender(id);
    const state = useCounter(id);
    const ref = React.useRef(null);
    React.useLayoutEffect(() => {
      const {CustomEvent} = globalThis.window;
      // React today only listens after an update, if the element is from a server.
      if (state > 1 || !tools.isHydrated) {
        ref.current.dispatchEvent(new CustomEvent('thing', {bubbles: true}));
      }
    }, [state]);
    if (tools.isServer !== true) {
      defineCustomElement();
    }
    return createElement(
      // Nobody defines the other one.
      node.variant === 2 ? 'x-unknown' : 'x-item',
      {
        ...getPathProps(id),
        ref,
        className: 'c' + (state % 2),
        name: state % 4 === 3 ? null : 'n' + state,
        active: state % 3 === 0,
        items: tools.isHydrated
          ? undefined
          : state % 3 === 2
            ? null
            : Array(state % 3),
        onthing: state % 4 === 2 ? null : () => log(`thing ${id} ${state}`),
      },
      state,
      renderChildren(node, id, value)
    );
  }

  const styles = [
    {color: 'red', width: 10, opacity: 0.5},
    {color: 'red', width: '50%', '--size': 3},
    {margin: '1px 2px', lineHeight: 2, '--size': '4px'},
    {width: 0, color: '', opacity: null, marginLeft: true},
    null,
    {},
  ];

  function Styled({node, id, value}) {
    trackRender(id);
    const state = useCounter(id);
    return createElement(
      'div',
      {
        ...getPathProps(id),
        style: styles[(state + node.id) % styles.length],
        title: node.variant === 0 ? state : undefined,
      },
      // It also goes away.
      createElement(
        'span',
        state % 2 === 0 ? {style: styles[state % 3]} : null,
        state
      ),
      renderChildren(node, id, value)
    );
  }

  const kinds = [
    ForwardsRef,
    HasProfiler,
    FragmentWithRef,
    CustomElements,
    Styled,
  ];

  return function Rare(props) {
    return createElement(kinds[props.node.id % kinds.length], props);
  };
}

module.exports = {createRareComponents};

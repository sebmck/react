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

  const kinds = [ForwardsRef];

  return function Rare(props) {
    return createElement(kinds[props.node.id % kinds.length], props);
  };
}

module.exports = {createRareComponents};

'use strict';

/**
 * Components for random apps that use each hook with a value from each place it can come
 * from: `input` is own state, a prop, a context, and so on. What the component returns
 * also varies, because React can skip work if nothing in it changed.
 *
 * A bug can need one certain combination. For example, useDeferredValue once only worked
 * with own state and not with props. So each node gets a random one.
 */
function createInputComponents(React, tools) {
  const {createElement} = React;
  const {log, trackRender, useCounter, renderChildren, getPathProps} = tools;
  // How often something changed depends on what was shown in between.
  const {countsChanges} = tools;

  const InputContext = React.createContext(0);
  const PassedContext = React.createContext(0);
  const promises = new Map();
  const noop = () => {};

  // Promises have to stay the same between renders.
  function getPromise(value) {
    if (!promises.has(value)) {
      promises.set(value, Promise.resolve(value));
    }
    return promises.get(value);
  }

  function createStore(value) {
    const listeners = new Set();
    return {
      get: () => value,
      set(nextValue) {
        value = nextValue;
        listeners.forEach(listener => listener());
      },
      subscribe(listener) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    };
  }

  // ---------------------------------------------------------------------------
  // Where the input comes from
  // ---------------------------------------------------------------------------

  // Each has a hook that gets it in the component, and what renders the component. `state`
  // is what the input has to be, and updates change it.
  const fromProps = {
    useInput: props => props.input,
    render: (Component, props, state) =>
      createElement(Component, {...props, input: state}),
  };

  const MemoPassesProps = React.memo(function MemoPassesProps({
    Component,
    ...props
  }) {
    trackRender(props.id + '/parent');
    return createElement(Component, props);
  });

  // It doesn't render if only the context changed.
  const MemoWithoutInput = React.memo(function MemoWithoutInput({
    Component,
    node,
    id,
  }) {
    trackRender(id + '/parent');
    return createElement('span', null, createElement(Component, {node, id}));
  });

  class ClassPassesProps extends React.Component {
    render() {
      const {Component, ...props} = this.props;
      return createElement(Component, props);
    }
  }

  // Renders again on its own, but the element in it is still the same one.
  function RendersItsChildren({id, children}) {
    trackRender(id + '/around');
    const state = useCounter(id + '/around');
    return createElement('i', {title: state}, children);
  }

  function CallsItsChildren({id, children}) {
    trackRender(id + '/around');
    const state = useCounter(id + '/around');
    return createElement('i', {title: state}, children());
  }

  function SetsStore({Component, state, ...props}) {
    const [store] = React.useState(() => createStore(state));
    React.useLayoutEffect(() => {
      store.set(state);
    }, [store, state]);
    return createElement(Component, {...props, store});
  }

  const sources = {
    'own state': {
      useInput: props => useCounter(props.id + '/input'),
      render: (Component, props) => createElement(Component, props),
    },
    'own reducer': {
      useInput(props) {
        const update = useCounter(props.id + '/input');
        const [state, dispatch] = React.useReducer((_, next) => next, 0);
        React.useLayoutEffect(() => dispatch(update), [update]);
        return state;
      },
      render: (Component, props) => createElement(Component, props),
    },
    props: fromProps,
    'props in elements': {
      useInput: fromProps.useInput,
      render: (Component, props, state) =>
        createElement(
          'div',
          null,
          createElement('p', null, fromProps.render(Component, props, state)),
          createElement('b', null, 'text')
        ),
    },
    'props of a memoized parent': {
      useInput: fromProps.useInput,
      render: (Component, props, state) =>
        createElement(MemoPassesProps, {...props, Component, input: state}),
    },
    'props of a class': {
      useInput: fromProps.useInput,
      render: (Component, props, state) =>
        createElement(ClassPassesProps, {...props, Component, input: state}),
    },
    // What's in it is the same as before if the state is.
    'an object in props': {
      useInput: props => props.box.input,
      render: (Component, props, state) =>
        createElement(Component, {...props, box: {input: state}}),
    },
    context: {
      useInput: () => React.useContext(InputContext),
      render: (Component, {node, id}, state) =>
        createElement(
          InputContext,
          {value: state},
          createElement(MemoWithoutInput, {Component, node, id})
        ),
    },
    'a store': {
      useInput: ({store}) =>
        React.useSyncExternalStore(store.subscribe, store.get, store.get),
      render: (Component, props, state) =>
        createElement(SetsStore, {...props, Component, state}),
    },
    'a promise in props': {
      useInput: props => React.use(props.promise),
      render: (Component, props, state) =>
        createElement(
          React.Suspense,
          {fallback: 'loading'},
          createElement(Component, {...props, promise: getPromise(state)})
        ),
    },
    'an element passed through': {
      useInput: fromProps.useInput,
      render: (Component, props, state) =>
        createElement(
          RendersItsChildren,
          {id: props.id},
          fromProps.render(Component, props, state)
        ),
    },
    'a function as a child': {
      useInput: fromProps.useInput,
      render: (Component, props, state) =>
        createElement(CallsItsChildren, {id: props.id}, () =>
          fromProps.render(Component, props, state)
        ),
    },
  };

  // ---------------------------------------------------------------------------
  // What's done with it
  // ---------------------------------------------------------------------------

  function PassesHandle({ref, input}) {
    React.useImperativeHandle(ref, () => ({input}), [input]);
    return null;
  }

  const ReadsPassedContext = React.memo(function ReadsPassedContext({id}) {
    trackRender(id + '/reader');
    return createElement('small', null, React.useContext(PassedContext));
  });

  class DerivesState extends React.Component {
    state = {input: null, changes: 0};
    static getDerivedStateFromProps({input}, state) {
      return input === state.input ? null : {input, changes: state.changes + 1};
    }
    render() {
      const {input, changes} = this.state;
      return createElement('u', null, input, '/', countsChanges && changes);
    }
  }

  // Copies the props with an update after each commit.
  class CopiesProps extends React.Component {
    state = {copy: this.props.input};
    getSnapshotBeforeUpdate(prevProps) {
      return `${prevProps.input}>${this.props.input}`;
    }
    componentDidUpdate(prevProps, prevState, snapshot) {
      const {id, input} = this.props;
      log(`didUpdate ${id} ${snapshot} ${prevState.copy}>${this.state.copy}`);
      if (prevProps.input !== input) {
        this.setState((state, props) => ({copy: props.input}));
      }
    }
    render() {
      return createElement('u', null, this.props.input, '/', this.state.copy);
    }
  }

  class OnlyIfChanged extends React.PureComponent {
    componentDidUpdate(prevProps) {
      log(`didUpdate ${this.props.id} ${prevProps.input}>${this.props.input}`);
    }
    render() {
      trackRender(this.props.id + '/pure');
      return createElement('u', null, this.props.input);
    }
  }

  const showsInClass = Component => (input, id) => ({
    shown: input,
    extra: createElement(Component, {id, input}),
  });

  // Each returns what to show, and maybe another element and what a click does.
  const uses = {
    nothing: input => ({shown: input}),
    useDeferredValue: input => ({shown: React.useDeferredValue(input)}),
    'useDeferredValue with an initial value': input => ({
      shown: React.useDeferredValue(input, 'initial'),
    }),
    'useDeferredValue of an object': input => {
      const box = React.useMemo(() => ({input}), [input]);
      return {shown: React.useDeferredValue(box).input};
    },
    useMemo: input => ({shown: React.useMemo(() => 'memo ' + input, [input])}),
    useCallback: input => ({shown: React.useCallback(() => input, [input])()}),
    useEffect(input, id) {
      React.useEffect(() => {
        log(`input effect ${id} ${input}`);
        return () => log(`input cleanup ${id} ${input}`);
      }, [id, input]);
      return {shown: input};
    },
    'useLayoutEffect and useInsertionEffect'(input, id) {
      React.useInsertionEffect(() => {
        log(`input insertion ${id} ${input}`);
        return () => log(`input insertion cleanup ${id} ${input}`);
      }, [id, input]);
      React.useLayoutEffect(() => {
        log(`input layout ${id} ${input}`);
        return () => log(`input layout cleanup ${id} ${input}`);
      }, [id, input]);
      return {shown: input};
    },
    'an effect that updates'(input) {
      const [copy, setCopy] = React.useState(input);
      React.useEffect(() => setCopy(input), [input]);
      return {shown: copy};
    },
    useEffectEvent(input, id) {
      const own = useCounter(id + '/own');
      const onOwnChange = React.useEffectEvent(() =>
        log(`effect event ${id} ${own} with ${input}`)
      );
      React.useEffect(() => onOwnChange(), [own]);
      return {shown: own};
    },
    'a ref'(input, id) {
      const previous = React.useRef(null);
      React.useLayoutEffect(() => {
        if (previous.current !== input) {
          log(`previous ${id} ${previous.current} now ${input}`);
          previous.current = input;
        }
      });
      return {shown: input};
    },
    'setState while rendering'(input) {
      const [previous, setPrevious] = React.useState(input);
      const [changes, setChanges] = React.useState(0);
      if (previous !== input) {
        setPrevious(input);
        setChanges(changes + 1);
      }
      return {shown: countsChanges ? changes : previous};
    },
    'the initial state'(input) {
      const [initial] = React.useState(() => input);
      return {shown: initial};
    },
    useReducer(input) {
      const [sum, dispatch] = React.useReducer(
        (state, action) => state + action + input,
        input
      );
      return {shown: sum, onClick: () => dispatch(1)};
    },
    useOptimistic(input) {
      const [optimistic, add] = React.useOptimistic(
        input,
        (current, action) => current + action
      );
      return {
        shown: optimistic,
        onClick: () => React.startTransition(() => add(100)),
      };
    },
    useActionState(input) {
      const [result, run, isPending] = React.useActionState(
        previous => previous + input,
        input
      );
      return {
        shown: `${result} ${isPending ? 'pending' : 'done'}`,
        onClick: () => React.startTransition(() => run()),
      };
    },
    useTransition(input) {
      const [copy, setCopy] = React.useState(input);
      const [isPending, start] = React.useTransition();
      return {
        shown: `${copy} ${isPending ? 'pending' : 'done'}`,
        onClick: () => start(() => setCopy(input)),
      };
    },
    useSyncExternalStore(input) {
      const [store] = React.useState(() => createStore(0));
      const getSnapshot = () => store.get() + input;
      return {
        shown: React.useSyncExternalStore(
          store.subscribe,
          getSnapshot,
          getSnapshot
        ),
        onClick: () => store.set(store.get() + 10),
      };
    },
    // Another store when the input changes.
    'subscribing again'(input, id) {
      const subscribe = React.useCallback(() => {
        log(`subscribe ${id} ${input}`);
        return () => log(`unsubscribe ${id} ${input}`);
      }, [id, input]);
      const getSnapshot = () => input;
      return {
        shown: React.useSyncExternalStore(subscribe, getSnapshot, getSnapshot),
      };
    },
    useImperativeHandle(input, id) {
      const ref = React.useRef(null);
      React.useLayoutEffect(() => {
        log(`handle ${id} ${ref.current === null ? null : ref.current.input}`);
      }, [id, input]);
      return {shown: '', extra: createElement(PassesHandle, {ref, input})};
    },
    useId: input => ({shown: input + (React.useId().length > 0 ? ' id' : '')}),
    'a context'(input, id) {
      return {
        shown: '',
        extra: createElement(
          PassedContext,
          {value: input},
          createElement(ReadsPassedContext, {id})
        ),
      };
    },
    'a promise'(input) {
      return {shown: React.use(getPromise(input)), suspends: true};
    },
    'a key'(input, id) {
      return {
        shown: '',
        extra: createElement(OnlyIfChanged, {key: 'k' + input, id, input}),
      };
    },
    getDerivedStateFromProps: showsInClass(DerivesState),
    'setState in componentDidUpdate': showsInClass(CopiesProps),
    PureComponent: showsInClass(OnlyIfChanged),
  };

  // ---------------------------------------------------------------------------
  // What the component returns
  // ---------------------------------------------------------------------------

  const Show = ({shown}) => createElement('small', null, shown);
  const MemoShow = React.memo(function MemoShow({id, shown}) {
    trackRender(id + '/show');
    return createElement('small', null, shown);
  });
  const sameElement = createElement('b', null, 'same');
  const callsChild = ({children}) => children();

  const outputs = {
    'only text': ({shown}) => String(shown),
    nothing: () => null,
    'an element': ({shown, onClick}) =>
      createElement('span', {onClick}, String(shown)),
    'the input as well': ({shown, input, onClick}) =>
      createElement('span', {onClick, title: input}, input, '/', shown),
    'a component': ({shown}) => createElement(Show, {shown}),
    'a memoized component': ({shown, id}) =>
      createElement(MemoShow, {shown, id}),
    'only in an attribute': ({shown, onClick}) =>
      createElement('span', {onClick, title: shown}, sameElement),
    'the same element': () => sameElement,
    'an array': ({shown}) => [
      createElement('b', {key: 'b'}, shown),
      createElement(Show, {key: 's' + shown, shown}),
    ],
    'a function': ({shown}) => createElement(callsChild, null, () => shown),
    'in more elements': ({shown, onClick}) =>
      createElement(
        'div',
        {onClick},
        createElement('p', null, createElement('b', null, shown), 'text'),
        createElement(Show, {shown})
      ),
    'memoized elements': ({shown, useMemo}) =>
      createElement(
        'em',
        null,
        useMemo(() => sameElement, [shown]),
        shown
      ),
  };

  // ---------------------------------------------------------------------------

  const allSources = Object.keys(sources);
  const allUses = Object.keys(uses);
  const allOutputs = Object.keys(outputs);
  const components = new Map();

  // A component has to be the same one in each render.
  function getComponent(source, use, output, logsShown) {
    const name = `${source}, ${use}, ${output}, ${logsShown}`;
    if (!components.has(name)) {
      const {useInput} = sources[source];
      const useIt = uses[use];
      const renderOutput = outputs[output];
      components.set(name, function UsesInput(props) {
        const {id} = props;
        trackRender(id + '/uses');
        const input = useInput(props);
        const {shown, extra, onClick = noop} = useIt(input, id);
        if (logsShown) {
          // This also keeps React from skipping the component.
          React.useLayoutEffect(() => {
            log(`shown ${id} ${input} ${shown}`);
          }, [id, input, shown]);
        }
        const {useMemo} = React;
        const content = renderOutput({id, input, shown, onClick, useMemo});
        return extra === undefined
          ? content
          : createElement(React.Fragment, null, content, extra);
      });
    }
    return components.get(name);
  }

  function Input({node, id, value}) {
    trackRender(id);
    const state = useCounter(id);
    // With this one, everything renders again with the same input.
    const other = useCounter(id + '/other');
    let pick = node.pick;
    const next = list => {
      const item = list[pick % list.length];
      pick = Math.floor(pick / list.length);
      return item;
    };
    const source = next(allSources);
    const use = next(allUses);
    const output = next(allOutputs);
    const Component = getComponent(source, use, output, next([true, false]));
    // Not every parent passes a value, and some updates never end with NaN.
    const input = next([true, false]) ? state : (value || 0) + state;
    const element = sources[source].render(Component, {node, id}, input);
    return createElement(
      'section',
      {...getPathProps(id), title: other},
      use === 'a promise'
        ? createElement(React.Suspense, {fallback: 'loading'}, element)
        : element,
      renderChildren(node, id, value)
    );
  }

  // For a failure that has to be made smaller by hand.
  function describe(pick) {
    const parts = [allSources, allUses, allOutputs].map(list => {
      const item = list[pick % list.length];
      pick = Math.floor(pick / list.length);
      return item;
    });
    return parts.join(' | ');
  }

  return {Input, describe, combinations: 4 * 12 * allUses.length * 12};
}

module.exports = {createInputComponents};

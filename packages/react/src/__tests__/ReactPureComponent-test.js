/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @emails react-core
 */

'use strict';

let act;
let assertConsoleErrorDev;
let React;
let ReactDOMClient;

describe('ReactPureComponent', () => {
  beforeEach(() => {
    ({act, assertConsoleErrorDev} = require('internal-test-utils'));

    React = require('react');
    ReactDOMClient = require('react-dom/client');
  });

  it('should render', async () => {
    let renders = 0;
    class Component extends React.PureComponent {
      constructor() {
        super();
        this.state = {type: 'mushrooms'};
      }
      render() {
        renders++;
        return <div>{this.props.text[0]}</div>;
      }
    }

    const container = document.createElement('div');
    const root = ReactDOMClient.createRoot(container);
    let text;
    const componentRef = React.createRef();

    text = ['porcini'];
    await act(() => {
      root.render(<Component ref={componentRef} text={text} />);
    });
    expect(container.textContent).toBe('porcini');
    expect(renders).toBe(1);

    text = ['morel'];
    await act(() => {
      root.render(<Component ref={componentRef} text={text} />);
    });
    expect(container.textContent).toBe('morel');
    expect(renders).toBe(2);

    text[0] = 'portobello';
    await act(() => {
      root.render(<Component ref={componentRef} text={text} />);
    });
    expect(container.textContent).toBe('morel');
    expect(renders).toBe(2);

    // Setting state without changing it doesn't cause a rerender.
    await act(() => {
      componentRef.current.setState({type: 'mushrooms'});
    });
    expect(container.textContent).toBe('morel');
    expect(renders).toBe(2);

    // But changing state does.
    await act(() => {
      componentRef.current.setState({type: 'portobello mushrooms'});
    });
    expect(container.textContent).toBe('portobello');
    expect(renders).toBe(3);
  });

  it('can override shouldComponentUpdate', async () => {
    let renders = 0;
    class Component extends React.PureComponent {
      render() {
        renders++;
        return <div />;
      }
      shouldComponentUpdate() {
        return true;
      }
    }

    const container = document.createElement('div');
    const root = ReactDOMClient.createRoot(container);
    await act(() => {
      root.render(<Component />);
    });
    assertConsoleErrorDev([
      'Component has a method called shouldComponentUpdate(). ' +
        'shouldComponentUpdate should not be used when extending React.PureComponent. ' +
        'Please extend React.Component if shouldComponentUpdate is used.\n' +
        '    in Component (at **)',
    ]);
    await act(() => {
      root.render(<Component />);
    });
    expect(renders).toBe(2);
  });

  it('extends React.Component', async () => {
    let renders = 0;
    class Component extends React.PureComponent {
      render() {
        expect(this instanceof React.Component).toBe(true);
        expect(this instanceof React.PureComponent).toBe(true);
        renders++;
        return <div />;
      }
    }
    const root = ReactDOMClient.createRoot(document.createElement('div'));
    await act(() => {
      root.render(<Component />);
    });
    expect(renders).toBe(1);
  });

  it('should warn when shouldComponentUpdate is defined on React.PureComponent', async () => {
    class PureComponent extends React.PureComponent {
      shouldComponentUpdate() {
        return true;
      }
      render() {
        return <div />;
      }
    }
    const root = ReactDOMClient.createRoot(document.createElement('div'));
    await act(() => {
      root.render(<PureComponent />);
    });
    assertConsoleErrorDev([
      'PureComponent has a method called shouldComponentUpdate(). ' +
        'shouldComponentUpdate should not be used when extending React.PureComponent. ' +
        'Please extend React.Component if shouldComponentUpdate is used.\n' +
        '    in PureComponent (at **)',
    ]);
  });

  it('has its new props after a render that skipped it', async () => {
    const log = [];
    const items = [];
    let setItem;
    class Item extends React.PureComponent {
      state = {count: 0};
      componentDidUpdate(prevProps) {
        log.push(['did update', prevProps]);
      }
      render() {
        items[this.props.id] = this;
        setItem = this;
        log.push('render ' + this.props.id);
        return <span>{this.props.id + ':' + this.state.count}</span>;
      }
    }
    let elements;
    let update;
    function List() {
      update = React.useState(0)[1];
      elements = [0, 1].map(id => <Item key={id} id={id} />);
      return <div>{elements}</div>;
    }
    const container = document.createElement('div');
    const root = ReactDOMClient.createRoot(container);
    await act(() => root.render(<List />));
    log.length = 0;

    await act(() => update(1));
    expect(log).toEqual([]);
    expect(items[0].props).toBe(elements[0].props);
    expect(items[1].props).toBe(elements[1].props);

    await act(() => setItem.setState({count: 1}));
    expect(container.textContent).toBe('0:01:1');
    expect(log.length).toBe(2);
    expect(log[0]).toBe('render 1');
    expect(log[1][1]).toBe(elements[1].props);
  });

  it('updates what is inside of it, and its ref, if its props are equal', async () => {
    let updateChild;
    function Child() {
      const [count, setCount] = React.useState(0);
      updateChild = setCount;
      return count;
    }
    let renders = 0;
    class Item extends React.PureComponent {
      render() {
        renders++;
        return <Child />;
      }
    }
    let update;
    function List({refs}) {
      const [index, setIndex] = React.useState(0);
      update = setIndex;
      return (
        <div>
          <Item ref={refs[index]} />
        </div>
      );
    }
    const refs = [React.createRef(), React.createRef()];
    const container = document.createElement('div');
    const root = ReactDOMClient.createRoot(container);
    await act(() => root.render(<List refs={refs} />));
    expect(refs[0].current).not.toBe(null);

    await act(() => {
      update(1);
      updateChild(5);
    });
    expect(renders).toBe(1);
    expect(container.textContent).toBe('5');
    expect(refs[0].current).toBe(null);
    expect(refs[1].current).not.toBe(null);
  });

  it('still calls what a subclass adds if its props are equal', async () => {
    const log = [];
    class WithDerivedState extends React.PureComponent {
      state = {count: 0};
      static getDerivedStateFromProps(props, state) {
        log.push('derive');
        return {count: state.count + 1};
      }
      render() {
        return this.state.count;
      }
    }
    class WithShouldUpdate extends React.PureComponent {
      shouldComponentUpdate() {
        log.push('should update');
        return false;
      }
      render() {
        return null;
      }
    }
    let update;
    function App() {
      update = React.useState(0)[1];
      return (
        <div>
          <WithDerivedState />
          <WithShouldUpdate />
        </div>
      );
    }
    const container = document.createElement('div');
    const root = ReactDOMClient.createRoot(container);
    spyOnDev(console, 'error').mockImplementation(() => {});
    await act(() => root.render(<App />));
    log.length = 0;
    await act(() => update(1));
    expect(log).toEqual(['derive', 'should update']);
    expect(container.textContent).toBe('2');
  });

  it('only calls its lifecycles if its props or its state changed', async () => {
    const log = [];
    let instance;
    class Item extends React.PureComponent {
      state = {error: null};
      static getDerivedStateFromError(error) {
        return {error};
      }
      getSnapshotBeforeUpdate(prevProps) {
        log.push('snapshot ' + prevProps.text);
        return null;
      }
      componentDidUpdate(prevProps) {
        log.push('did update ' + prevProps.text);
      }
      render() {
        instance = this;
        log.push('render ' + this.props.text);
        if (this.state.error !== null) {
          return this.state.error.message;
        }
        return this.props.children;
      }
    }
    Item.defaultProps = {text: 'default'};
    class WithOwnMethod extends React.PureComponent {
      // It isn't on the prototype.
      shouldComponentUpdate = () => {
        log.push('should update');
        return false;
      };
      render() {
        return null;
      }
    }
    function Throws() {
      throw new Error('failed');
    }
    const throws = <Throws />;
    let update;
    function App() {
      const [state, setState] = React.useState({children: 'a'});
      update = setState;
      return (
        <div>
          <Item {...state} />
          <WithOwnMethod />
        </div>
      );
    }
    const container = document.createElement('div');
    const root = ReactDOMClient.createRoot(container);
    spyOnDev(console, 'error').mockImplementation(() => {});
    await act(() =>
      root.render(
        <React.StrictMode>
          <App />
        </React.StrictMode>,
      ),
    );
    const takeLog = () => {
      // Strict Mode calls some of them twice.
      const calls = log.filter((entry, i) => entry !== log[i - 1]);
      log.length = 0;
      return calls;
    };
    takeLog();

    await act(() => update({children: 'a'}));
    expect(takeLog()).toEqual(['should update']);
    expect(instance.props).toEqual({text: 'default', children: 'a'});

    // These aren't equal, but they are with the default props.
    await act(() => update({children: 'a', text: undefined}));
    expect(takeLog()).toEqual(['should update']);

    await act(() => {
      update({children: 'a'});
      instance.forceUpdate();
    });
    expect(takeLog()).toEqual([
      'render default',
      'should update',
      'snapshot default',
      'did update default',
    ]);

    await act(() => update({children: 'b', text: 'other'}));
    expect(takeLog()).toEqual([
      'render other',
      'should update',
      'snapshot default',
      'did update default',
    ]);
    expect(container.textContent).toBe('b');

    await act(() => update({children: throws, text: 'other'}));
    expect(container.textContent).toBe('failed');
    takeLog();
    await act(() => update({children: throws, text: 'other'}));
    expect(takeLog()).toEqual(['should update']);
    expect(container.textContent).toBe('failed');
  });
});

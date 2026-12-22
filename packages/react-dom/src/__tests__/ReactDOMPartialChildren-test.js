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
let ReactDOM;
let ReactDOMClient;
let act;

// While a commit runs its layout effects, only the children that changed are in
// the tree it committed. What looks at the children has to find the others too.
describe('ReactDOMPartialChildren', () => {
  let container;
  let setText;
  let setShown;

  beforeEach(() => {
    jest.resetModules();
    React = require('react');
    ReactDOM = require('react-dom');
    ReactDOMClient = require('react-dom/client');
    ({act} = require('internal-test-utils'));
    container = document.createElement('div');
    document.body.appendChild(container);
  });

  afterEach(() => {
    document.body.removeChild(container);
  });

  function Changes({name}) {
    const [text, _setText] = React.useState(name);
    const [shown, _setShown] = React.useState(false);
    setText = _setText;
    setShown = _setShown;
    return (
      <>
        <b>{text}</b>
        {shown ? <u>new</u> : null}
      </>
    );
  }

  it('visits a few updated rows in tree order without scanning the list', async () => {
    const root = ReactDOMClient.createRoot(container);
    const setters = [];
    const effects = [];
    function Row({index}) {
      const [value, setValue] = React.useState(0);
      setters[index] = setValue;
      React.useLayoutEffect(() => {
        effects.push(index);
      });
      return <li>{value}</li>;
    }
    const rows = Array.from({length: 500}, (_, i) => <Row key={i} index={i} />);
    await act(() => root.render(<ul>{rows}</ul>));
    const list = container.firstChild;
    const key = Object.keys(list).find(name => name.startsWith('__reactFiber'));
    let reads = 0;
    let row = list[key].child;
    while (row !== null) {
      let lanes = row.lanes;
      Object.defineProperty(row, 'lanes', {
        get() {
          reads++;
          return lanes;
        },
        set(next) {
          lanes = next;
        },
      });
      row = row.sibling;
    }
    effects.length = 0;
    await act(() => {
      setters[499](1);
      setters[0](2);
      setters[245](3);
      setters[499](4);
    });
    expect(effects).toEqual([0, 245, 499]);
    expect(list.firstChild.textContent).toBe('2');
    expect(list.children[245].textContent).toBe('3');
    expect(list.lastChild.textContent).toBe('4');
    expect(reads).toBeGreaterThan(0);
    expect(reads).toBeLessThan(100);

    // An update near the start shouldn't have to scan the list either.
    reads = 0;
    await act(() => setters[0](5));
    expect(list.firstChild.textContent).toBe('5');
    expect(reads).toBeLessThan(100);
    await act(() => root.unmount());
  });

  describe('when many components update at once', () => {
    let setters;
    beforeEach(() => {
      setters = [];
    });

    function Counter({index}) {
      const [value, setValue] = React.useState(0);
      setters[index] = setValue;
      return <b>{value}</b>;
    }

    function Levels({depth, children}) {
      return depth === 0 ? (
        children
      ) : (
        <Levels depth={depth - 1}>{children}</Levels>
      );
    }

    function createCounters(from, to) {
      return Array.from({length: to - from}, (_, i) => (
        <Counter key={i} index={from + i} />
      ));
    }

    function getTexts(node) {
      return Array.from(node.querySelectorAll('b'), b => +b.textContent);
    }

    function countMarks(node) {
      const key = Object.keys(node).find(name =>
        name.startsWith('__reactFiber'),
      );
      const marks = {count: 0};
      let parent = node[key].return;
      while (parent !== null) {
        let childLanes = parent.childLanes;
        Object.defineProperty(parent, 'childLanes', {
          get() {
            return childLanes;
          },
          set(next) {
            marks.count++;
            childLanes = next;
          },
        });
        parent = parent.return;
      }
      return marks;
    }

    it('marks each parent once', async () => {
      const root = ReactDOMClient.createRoot(container);
      await act(() =>
        root.render(
          <Levels depth={50}>
            <p>{createCounters(0, 100)}</p>
          </Levels>,
        ),
      );
      const marks = countMarks(container.firstChild);
      await act(() => setters.forEach(setValue => setValue(1)));
      expect(getTexts(container)).toEqual(Array(100).fill(1));
      expect(marks.count).toBeGreaterThan(0);
      // Rendering and committing them also sets it a few times.
      expect(marks.count).toBeLessThan(500);
      await act(() => root.unmount());
    });

    it('keeps updates with different priorities apart', async () => {
      const root = ReactDOMClient.createRoot(container);
      await act(() =>
        root.render(
          <Levels depth={5}>
            <Levels depth={5}>{createCounters(0, 10)}</Levels>
            {createCounters(10, 20)}
          </Levels>,
        ),
      );
      await act(() => {
        setters.forEach((setValue, i) => {
          if (i % 2 === 0) {
            React.startTransition(() => setValue(1));
          } else {
            setValue(2);
          }
        });
        ReactDOM.flushSync(() => setters[19](3));
        expect(getTexts(container)[19]).toBe(3);
      });
      expect(getTexts(container)).toEqual(
        Array.from({length: 20}, (_, i) =>
          i === 19 ? 3 : i % 2 === 0 ? 1 : 2,
        ),
      );
      await act(() => root.unmount());
    });

    it('finds out for each of them whether it is hidden', async () => {
      const root = ReactDOMClient.createRoot(container);
      const show = mode =>
        root.render(
          <Levels depth={5}>
            {createCounters(0, 10)}
            <React.Activity mode={mode}>
              <Levels depth={5}>{createCounters(10, 20)}</Levels>
              <React.Activity mode="hidden">
                {createCounters(20, 30)}
              </React.Activity>
            </React.Activity>
            {createCounters(30, 40)}
          </Levels>,
        );
      await act(() => show('hidden'));
      for (let value = 1; value <= 3; value++) {
        await act(() => {
          // The hidden ones come first, last, and in between.
          for (let i = 0; i < 40; i++) {
            setters[(i * 17 + value * 10) % 40](value);
          }
        });
        expect(getTexts(container)).toEqual(Array(40).fill(value));
        await act(() => show(value % 2 === 1 ? 'visible' : 'hidden'));
        expect(getTexts(container)).toEqual(Array(40).fill(value));
      }
      await act(() => root.unmount());
    });

    it('updates portals, other roots, and what was not removed', async () => {
      const other = document.createElement('div');
      const target = document.createElement('div');
      const root = ReactDOMClient.createRoot(container);
      const otherRoot = ReactDOMClient.createRoot(other);
      const show = isShown =>
        root.render(
          <Levels depth={5}>
            {createCounters(0, 10)}
            {ReactDOM.createPortal(createCounters(10, 20), target)}
            {isShown ? (
              <Levels depth={5}>{createCounters(20, 30)}</Levels>
            ) : null}
          </Levels>,
        );
      await act(() => {
        show(true);
        otherRoot.render(<Levels depth={5}>{createCounters(30, 40)}</Levels>);
      });
      const update = value => {
        // One of each after the other.
        for (let i = 0; i < 40; i++) {
          setters[(i * 11) % 40](value);
        }
      };
      await act(() => update(1));
      expect(getTexts(container)).toEqual(Array(20).fill(1));
      expect(getTexts(target)).toEqual(Array(10).fill(1));
      expect(getTexts(other)).toEqual(Array(10).fill(1));

      await act(() => {
        update(2);
        show(false);
      });
      await act(() => update(3));
      expect(getTexts(container)).toEqual(Array(10).fill(3));
      expect(getTexts(target)).toEqual(Array(10).fill(3));
      expect(getTexts(other)).toEqual(Array(10).fill(3));
      await act(() => {
        root.unmount();
        otherRoot.unmount();
      });
    });
  });

  it('keeps pending rows across an urgent update and a reorder', async () => {
    const root = ReactDOMClient.createRoot(container);
    const setters = [];
    function Row({index}) {
      const [value, setValue] = React.useState(0);
      setters[index] = setValue;
      return <li>{value}</li>;
    }
    const rows = Array.from({length: 100}, (_, i) => <Row key={i} index={i} />);
    await act(() => root.render(<ul>{rows}</ul>));
    const list = container.firstChild;
    const first = list.firstChild;
    const last = list.lastChild;
    await act(() => {
      React.startTransition(() => {
        setters[99](1);
        setters[0](2);
      });
      ReactDOM.flushSync(() => setters[50](3));
      expect(list.children[50].textContent).toBe('3');
      expect(first.textContent).toBe('0');
      expect(last.textContent).toBe('0');
      ReactDOM.flushSync(() => root.render(<ul>{rows.slice().reverse()}</ul>));
    });
    expect(list.firstChild).toBe(last);
    expect(list.lastChild).toBe(first);
    expect(last.textContent).toBe('1');
    expect(first.textContent).toBe('2');
    expect(list.children[49].textContent).toBe('3');

    // A dense update falls back to the regular walk in the new order.
    await act(() => setters.forEach((set, i) => set(i)));
    const values = Array.from(list.children, child => +child.textContent);
    expect(values).toEqual(rows.map((_, i) => 99 - i));
    await act(() => root.unmount());
  });

  it('finds the first DOM node in a layout effect if that did not change', async () => {
    const {findDOMNode} =
      ReactDOM.__DOM_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
    const found = [];
    class Parent extends React.Component {
      componentDidMount() {
        this.componentDidUpdate();
      }
      componentDidUpdate() {
        found.push(findDOMNode(this).outerHTML);
      }
      render() {
        return (
          <>
            <i>first</i>
            <Changes name="second" key="changes" />
          </>
        );
      }
    }
    function EffectOfChild() {
      const [count, setCount] = React.useState(0);
      setText = setCount;
      React.useLayoutEffect(() => {
        if (count > 0) {
          found.push(findDOMNode(parentRef.current).outerHTML);
        }
      });
      return <b>{count}</b>;
    }
    const parentRef = React.createRef();
    class ParentOfEffect extends React.Component {
      render() {
        return (
          <>
            <i>first</i>
            <EffectOfChild />
          </>
        );
      }
    }
    const root = ReactDOMClient.createRoot(container);
    await act(() => root.render(<Parent />));
    await act(() => root.render(<Parent again={true} />));
    await act(() => root.render(<ParentOfEffect ref={parentRef} />));
    await act(() => setText(1));
    expect(found).toEqual(['<i>first</i>', '<i>first</i>', '<i>first</i>']);
  });

  it('includes everything in a fragment ref that a layout effect uses', async () => {
    const seen = [];
    const fragmentRef = React.createRef();
    Element.prototype.getClientRects = function () {
      return [this.textContent];
    };
    function Observer() {
      React.useLayoutEffect(() => {
        seen.push(fragmentRef.current.getClientRects().join());
      });
      return null;
    }
    let setCount;
    function Count() {
      const [count, _setCount] = React.useState(0);
      setCount = _setCount;
      return (
        <>
          <b>{count}</b>
          <Observer />
        </>
      );
    }
    const root = ReactDOMClient.createRoot(container);
    await act(() =>
      root.render(
        <div>
          <React.Fragment ref={fragmentRef}>
            <i>before</i>
            <Count />
            <Changes name="text" />
            <i>after</i>
          </React.Fragment>
        </div>,
      ),
    );
    await act(() => setCount(1));
    await act(() => {
      setCount(2);
      setText('changed');
      setShown(true);
    });
    expect(seen).toEqual([
      'before,0,text,after',
      'before,1,text,after',
      'before,2,changed,new,after',
    ]);
  });

  it('shows a suspended tree again that is in a portal', async () => {
    const pending = new Map();
    const resolved = new Set();
    const steps = [];
    function AsyncStep({text}) {
      if (!resolved.has(text)) {
        if (!pending.has(text)) {
          let resolve;
          const promise = new Promise(r => (resolve = r));
          promise.resolve = () => {
            resolved.add(text);
            resolve();
          };
          pending.set(text, promise);
        }
        throw pending.get(text);
      }
      return null;
    }
    class Child extends React.Component {
      state = {step: 1};
      componentDidMount() {
        steps[this.props.id] = () => this.setState(s => ({step: s.step + 1}));
      }
      render() {
        return (
          <>
            <React.Suspense fallback={<div>fallback</div>}>
              <div>
                <AsyncStep text={this.state.step + '+' + this.props.id} />
                {this.props.children}
              </div>
            </React.Suspense>
            <button>Hide</button>
          </>
        );
      }
    }
    class Tree extends React.Component {
      container = React.createRef(null);
      componentDidMount() {
        this.setState({});
      }
      render() {
        return (
          <>
            <div ref={this.container} />
            <div>
              {this.container.current !== null
                ? ReactDOM.createPortal(
                    <>
                      <Child id={this.props.id}>{this.props.children}</Child>
                      <button>Remove</button>
                    </>,
                    this.container.current,
                  )
                : null}
            </div>
          </>
        );
      }
    }
    async function resolveAll() {
      await act(async () => {
        pending.forEach(promise => promise.resolve());
        await null;
      });
    }
    const root = ReactDOMClient.createRoot(container);
    await act(() =>
      root.render(
        <>
          <Tree id={0}>one</Tree>
          <Tree id={1}>two</Tree>
        </>,
      ),
    );
    await resolveAll();
    const text = 'oneHideRemovetwoHideRemove';
    expect(container.textContent).toBe(text);
    for (let i = 0; i < 3; i++) {
      await act(() => ReactDOM.flushSync(() => steps[0]()));
      await act(() => ReactDOM.flushSync(() => steps[1]()));
      await resolveAll();
      expect(container.textContent).toBe(text);
    }
  });

  it('does not find what was rendered before a boundary suspended', async () => {
    const {findDOMNode} =
      ReactDOM.__DOM_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
    const found = [];
    let instance;
    let setPage;
    const never = new Promise(() => {});
    class Content extends React.Component {
      render() {
        instance = this;
        return this.props.page === 0 ? <i>shown</i> : <b>abandoned</b>;
      }
    }
    function Suspends({page}) {
      if (page === 1) {
        React.use(never);
      }
      return null;
    }
    function App() {
      const [page, _setPage] = React.useState(0);
      setPage = _setPage;
      React.useLayoutEffect(() => {
        found.push(findDOMNode(instance).outerHTML);
      });
      return (
        <React.Suspense fallback="Loading">
          <Content page={page} />
          <Suspends page={page} />
        </React.Suspense>
      );
    }
    const root = ReactDOMClient.createRoot(container);
    await act(() => root.render(<App />));
    await act(() => setPage(1));
    expect(container.textContent).toBe('shownLoading');
    expect(found).toEqual([
      '<i>shown</i>',
      '<i style="display: none;">shown</i>',
    ]);
  });
});

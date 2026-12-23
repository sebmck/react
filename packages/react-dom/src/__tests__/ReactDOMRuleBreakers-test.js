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
let ReactDOMClient;
let jsx;
let act;
let MemoCounter;
let createContext;
let memo;
let useContext;
let useDeferredValue;
let useEffect;
let useLayoutEffect;
let useMemo;
let useReducer;
let useRef;
let useState;
let useSyncExternalStore;

// Apps aren't supposed to do any of this. But many do, and it works, so they count on what
// they see then. That's what each of these compares, one step after the other. If one of
// them has to change, it breaks apps.

const useForceUpdate = () => useReducer(count => count + 1, 0)[1];
// Creates something once, so that a component can change it later.
const useKept = create => useState(create)[0];
const row = name => <li key={name}>{name}</li>;

// Shows how many of these were created before it, so a new one looks different.
let createdCounters = 0;
function Counter({n}) {
  const [id] = useState(() => ++createdCounters);
  return <b>{n + '#' + id}</b>;
}

// Each one says with onStep how to go to the next step, and optionally what to look at
// instead of the page.
const cases = {
  'an array of children': {
    pushes: {
      create(onStep) {
        return function App() {
          const rows = useKept(() => [row(0)]);
          const update = useForceUpdate();
          onStep(n => {
            rows.push(row(n));
            update();
          });
          return <ul>{rows}</ul>;
        };
      },
      expected: [
        '<ul><li>0</li></ul>',
        '<ul><li>0</li><li>1</li></ul>',
        '<ul><li>0</li><li>1</li><li>2</li></ul>',
        '<ul><li>0</li><li>1</li><li>2</li><li>3</li></ul>',
      ],
    },
    'pushes and returns the array': {
      create(onStep) {
        return function App() {
          const rows = useKept(() => [row(0)]);
          const update = useForceUpdate();
          onStep(n => {
            rows.push(row(n));
            update();
          });
          return rows;
        };
      },
      expected: [
        '<li>0</li>',
        '<li>0</li><li>1</li>',
        '<li>0</li><li>1</li><li>2</li>',
        '<li>0</li><li>1</li><li>2</li><li>3</li>',
      ],
    },
    'replaces a component': {
      create(onStep) {
        return function App() {
          const rows = useKept(() => [
            <Counter key="a" n={0} />,
            <Counter key="b" n={0} />,
          ]);
          const update = useForceUpdate();
          onStep(n => {
            rows[1] = <Counter key="b" n={n} />;
            update();
          });
          return <ul>{rows}</ul>;
        };
      },
      expected: [
        '<ul><b>0#1</b><b>0#2</b></ul>',
        '<ul><b>0#1</b><b>1#2</b></ul>',
        '<ul><b>0#1</b><b>2#2</b></ul>',
        '<ul><b>0#1</b><b>3#2</b></ul>',
      ],
    },
    'adds a component in front': {
      create(onStep) {
        return function App() {
          const rows = useKept(() => [<Counter key={0} n={0} />]);
          const update = useForceUpdate();
          onStep(n => {
            rows.unshift(<Counter key={n} n={n} />);
            update();
          });
          return <ul>{rows}</ul>;
        };
      },
      expected: [
        '<ul><b>0#1</b></ul>',
        '<ul><b>1#2</b><b>0#1</b></ul>',
        '<ul><b>2#3</b><b>1#2</b><b>0#1</b></ul>',
        '<ul><b>3#4</b><b>2#3</b><b>1#2</b><b>0#1</b></ul>',
      ],
    },
    'replaces a text': {
      create(onStep) {
        return function App() {
          const rows = useKept(() => ['a', 'b']);
          const update = useForceUpdate();
          onStep(n => {
            rows[0] = 't' + n;
            update();
          });
          return <p>{rows}</p>;
        };
      },
      expected: ['<p>ab</p>', '<p>t1b</p>', '<p>t2b</p>', '<p>t3b</p>'],
    },
    'replaces the only text': {
      create(onStep) {
        return function App() {
          const rows = useKept(() => ['a']);
          const update = useForceUpdate();
          onStep(n => {
            rows[0] = 't' + n;
            update();
          });
          return <p>{rows}</p>;
        };
      },
      expected: ['<p>a</p>', '<p>t1</p>', '<p>t2</p>', '<p>t3</p>'],
    },
    'replaces a number': {
      create(onStep) {
        return function App() {
          const rows = useKept(() => [1, 2]);
          const update = useForceUpdate();
          onStep(n => {
            rows[0] = n * 10;
            update();
          });
          return <p>{rows}</p>;
        };
      },
      expected: ['<p>12</p>', '<p>102</p>', '<p>202</p>', '<p>302</p>'],
    },
    'fills what was null': {
      create(onStep) {
        return function App() {
          const rows = useKept(() => [null, null, null]);
          const update = useForceUpdate();
          onStep(n => {
            rows[n - 1] = row(n);
            update();
          });
          return <ul>{rows}</ul>;
        };
      },
      expected: [
        '<ul></ul>',
        '<ul><li>1</li></ul>',
        '<ul><li>1</li><li>2</li></ul>',
        '<ul><li>1</li><li>2</li><li>3</li></ul>',
      ],
    },
    'uses the array twice': {
      create(onStep) {
        return function App() {
          const rows = useKept(() => [row(0)]);
          const update = useForceUpdate();
          onStep(n => {
            rows.push(row(n));
            update();
          });
          return (
            <div>
              <ul>{rows}</ul>
              <ol>{rows}</ol>
            </div>
          );
        };
      },
      expected: [
        '<div><ul><li>0</li></ul><ol><li>0</li></ol></div>',
        '<div><ul><li>0</li><li>1</li></ul><ol><li>0</li><li>1</li></ol></div>',
        '<div><ul><li>0</li><li>1</li><li>2</li></ul><ol><li>0</li><li>1</li><li>2</li></ol></div>',
        '<div><ul><li>0</li><li>1</li><li>2</li><li>3</li></ul><ol><li>0</li><li>1</li><li>2</li><li>3</li></ol></div>',
      ],
    },
    'pushes twice before it renders': {
      create(onStep) {
        return function App() {
          const rows = useKept(() => [row(0)]);
          const update = useForceUpdate();
          onStep(n => {
            rows.push(row(n));
            update();
            rows.push(row(n + 'b'));
            update();
          });
          return <ul>{rows}</ul>;
        };
      },
      expected: [
        '<ul><li>0</li></ul>',
        '<ul><li>0</li><li>1</li><li>1b</li></ul>',
        '<ul><li>0</li><li>1</li><li>1b</li><li>2</li><li>2b</li></ul>',
        '<ul><li>0</li><li>1</li><li>1b</li><li>2</li><li>2b</li><li>3</li><li>3b</li></ul>',
      ],
    },
    'pushes after it asked for an update': {
      create(onStep) {
        return function App() {
          const rows = useKept(() => [row(0)]);
          const update = useForceUpdate();
          onStep(n => {
            update();
            rows.push(row(n));
          });
          return <ul>{rows}</ul>;
        };
      },
      expected: [
        '<ul><li>0</li></ul>',
        '<ul><li>0</li><li>1</li></ul>',
        '<ul><li>0</li><li>1</li><li>2</li></ul>',
        '<ul><li>0</li><li>1</li><li>2</li><li>3</li></ul>',
      ],
    },
    'changes an array inside of an array': {
      create(onStep) {
        return function App() {
          const rows = useKept(() => [[row(0)], [row(1)]]);
          const update = useForceUpdate();
          onStep(n => {
            rows[1].push(row('n' + n));
            update();
          });
          return <ul>{rows}</ul>;
        };
      },
      expected: [
        '<ul><li>0</li><li>1</li></ul>',
        '<ul><li>0</li><li>1</li></ul>',
        '<ul><li>0</li><li>1</li></ul>',
        '<ul><li>0</li><li>1</li></ul>',
      ],
    },
    'changes an array next to other children': {
      create(onStep) {
        return function App() {
          const rows = useKept(() => [row(0)]);
          const update = useForceUpdate();
          onStep(n => {
            rows.push(row(n));
            update();
          });
          return (
            <ul>
              <li>first</li>
              {rows}
            </ul>
          );
        };
      },
      expected: [
        '<ul><li>first</li><li>0</li></ul>',
        '<ul><li>first</li><li>0</li></ul>',
        '<ul><li>first</li><li>0</li></ul>',
        '<ul><li>first</li><li>0</li></ul>',
      ],
    },
    'changes the text of an option': {
      create(onStep) {
        return function App() {
          const rows = useKept(() => ['a']);
          const update = useForceUpdate();
          onStep(n => {
            rows[0] = 't' + n;
            update();
          });
          return (
            <select>
              <option>{rows}</option>
            </select>
          );
        };
      },
      expected: [
        '<select><option>a</option></select>',
        '<select><option>t1</option></select>',
        '<select><option>t2</option></select>',
        '<select><option>t3</option></select>',
      ],
    },
    'changes the children of a memo component': {
      create(onStep) {
        const List = memo(({children}) => <ul>{children}</ul>);
        return function App() {
          const rows = useKept(() => [row(0)]);
          const update = useForceUpdate();
          onStep(n => {
            rows.push(row(n));
            update();
          });
          return <List>{rows}</List>;
        };
      },
      expected: [
        '<ul><li>0</li></ul>',
        '<ul><li>0</li></ul>',
        '<ul><li>0</li></ul>',
        '<ul><li>0</li></ul>',
      ],
    },
    'changes the value of a context': {
      create(onStep) {
        const Rows = createContext(null);
        const List = () => <ul>{useContext(Rows)}</ul>;
        return function App() {
          const rows = useKept(() => [row(0)]);
          const update = useForceUpdate();
          onStep(n => {
            rows.push(row(n));
            update();
          });
          return (
            <Rows.Provider value={rows}>
              <List />
            </Rows.Provider>
          );
        };
      },
      expected: [
        '<ul><li>0</li></ul>',
        '<ul><li>0</li><li>1</li></ul>',
        '<ul><li>0</li><li>1</li><li>2</li></ul>',
        '<ul><li>0</li><li>1</li><li>2</li><li>3</li></ul>',
      ],
    },
    'changes what a function returns': {
      create(onStep) {
        const List = ({children}) => <ul>{children()}</ul>;
        return function App() {
          const rows = useKept(() => [row(0)]);
          const update = useForceUpdate();
          onStep(n => {
            rows.push(row(n));
            update();
          });
          return <List>{() => rows}</List>;
        };
      },
      expected: [
        '<ul><li>0</li></ul>',
        '<ul><li>0</li><li>1</li></ul>',
        '<ul><li>0</li><li>1</li><li>2</li></ul>',
        '<ul><li>0</li><li>1</li><li>2</li><li>3</li></ul>',
      ],
    },
    'fills it again in each render': {
      create(onStep) {
        return function App() {
          const [step, setStep] = useState(0);
          onStep(setStep);
          const rows = useKept(() => []);
          rows.length = 0;
          for (let i = 0; i < 3; i++) {
            rows.push(
              <li key={i} title={step}>
                {step}
              </li>,
            );
          }
          return <ul>{rows}</ul>;
        };
      },
      expected: [
        '<ul><li title="0">0</li><li title="0">0</li><li title="0">0</li></ul>',
        '<ul><li title="1">1</li><li title="1">1</li><li title="1">1</li></ul>',
        '<ul><li title="2">2</li><li title="2">2</li><li title="2">2</li></ul>',
        '<ul><li title="3">3</li><li title="3">3</li><li title="3">3</li></ul>',
      ],
    },
    'fills it with texts again in each render': {
      create(onStep) {
        return function App() {
          const [step, setStep] = useState(0);
          onStep(setStep);
          const rows = useKept(() => []);
          rows.length = 0;
          for (let i = 0; i <= step; i++) {
            rows.push('t' + i * step);
          }
          return <p>{rows}</p>;
        };
      },
      expected: [
        '<p>t0</p>',
        '<p>t0t1</p>',
        '<p>t0t2t4</p>',
        '<p>t0t3t6t9</p>',
      ],
    },
    'changes the data that it maps': {
      create(onStep) {
        return function App() {
          const data = useKept(() => [3, 1, 2]);
          const update = useForceUpdate();
          onStep(n => {
            data.push(n + 5);
            data.sort((a, b) => (n % 2 ? b - a : a - b));
            update();
          });
          return <ul>{data.map(row)}</ul>;
        };
      },
      expected: [
        '<ul><li>3</li><li>1</li><li>2</li></ul>',
        '<ul><li>6</li><li>3</li><li>2</li><li>1</li></ul>',
        '<ul><li>1</li><li>2</li><li>3</li><li>6</li><li>7</li></ul>',
        '<ul><li>8</li><li>7</li><li>6</li><li>3</li><li>2</li><li>1</li></ul>',
      ],
    },
    'pushes and changes an attribute': {
      create(onStep) {
        return function App() {
          const [step, setStep] = useState(0);
          const rows = useKept(() => [row(0)]);
          onStep(n => {
            rows.push(row(n));
            setStep(n);
          });
          return <ul title={step}>{rows}</ul>;
        };
      },
      expected: [
        '<ul title="0"><li>0</li></ul>',
        '<ul title="1"><li>0</li><li>1</li></ul>',
        '<ul title="2"><li>0</li><li>1</li><li>2</li></ul>',
        '<ul title="3"><li>0</li><li>1</li><li>2</li><li>3</li></ul>',
      ],
    },
    'pushes while it shows no rows': {
      create(onStep) {
        return function App() {
          const [step, setStep] = useState(0);
          const rows = useKept(() => [row(1), row(2)]);
          onStep(n => {
            rows.push(row(n + 9));
            setStep(n);
          });
          return <ul>{step % 2 ? null : rows}</ul>;
        };
      },
      expected: [
        '<ul><li>1</li><li>2</li></ul>',
        '<ul></ul>',
        '<ul><li>1</li><li>2</li><li>10</li><li>11</li></ul>',
        '<ul></ul>',
      ],
    },
    'pushes while it shows other rows': {
      create(onStep) {
        return function App() {
          const [step, setStep] = useState(0);
          const a = useKept(() => [row(1), row(2)]);
          const b = useKept(() => [row(1)]);
          onStep(n => {
            (n % 2 ? a : b).push(row(n + 9));
            setStep(n);
          });
          return <ul>{step % 2 ? b : a}</ul>;
        };
      },
      expected: [
        '<ul><li>1</li><li>2</li></ul>',
        '<ul><li>1</li></ul>',
        '<ul><li>1</li><li>2</li><li>10</li></ul>',
        '<ul><li>1</li><li>11</li></ul>',
      ],
    },
    'pushes and shows a copy every other time': {
      create(onStep) {
        return function App() {
          const [step, setStep] = useState(0);
          const rows = useKept(() => [row(1), row(2)]);
          onStep(n => {
            rows.push(row(n + 9));
            setStep(n);
          });
          return <ul>{step % 2 ? rows.slice() : rows}</ul>;
        };
      },
      expected: [
        '<ul><li>1</li><li>2</li></ul>',
        '<ul><li>1</li><li>2</li><li>10</li></ul>',
        '<ul><li>1</li><li>2</li><li>10</li><li>11</li></ul>',
        '<ul><li>1</li><li>2</li><li>10</li><li>11</li><li>12</li></ul>',
      ],
    },
    'pushes and changes the key around it': {
      create(onStep) {
        return function App() {
          const [step, setStep] = useState(0);
          const rows = useKept(() => [row(1), row(2)]);
          onStep(n => {
            rows.push(row(n + 9));
            setStep(n);
          });
          return <ul key={step}>{rows}</ul>;
        };
      },
      expected: [
        '<ul><li>1</li><li>2</li></ul>',
        '<ul><li>1</li><li>2</li><li>10</li></ul>',
        '<ul><li>1</li><li>2</li><li>10</li><li>11</li></ul>',
        '<ul><li>1</li><li>2</li><li>10</li><li>11</li><li>12</li></ul>',
      ],
    },
    'pushes and changes the element around it': {
      create(onStep) {
        return function App() {
          const [step, setStep] = useState(0);
          const rows = useKept(() => [row(1), row(2)]);
          onStep(n => {
            rows.push(row(n + 9));
            setStep(n);
          });
          return step % 2 ? <ul>{rows}</ul> : <ol>{rows}</ol>;
        };
      },
      expected: [
        '<ol><li>1</li><li>2</li></ol>',
        '<ul><li>1</li><li>2</li><li>10</li></ul>',
        '<ol><li>1</li><li>2</li><li>10</li><li>11</li></ol>',
        '<ul><li>1</li><li>2</li><li>10</li><li>11</li><li>12</li></ul>',
      ],
    },
    'pushes in a layout effect': {
      create(onStep) {
        return function App() {
          const [step, setStep] = useState(0);
          const rows = useKept(() => [row(0)]);
          onStep(setStep);
          useLayoutEffect(() => {
            if (step > 0) {
              rows.push(row('e' + step));
            }
          }, [step]);
          return <ul>{rows}</ul>;
        };
      },
      expected: [
        '<ul><li>0</li></ul>',
        '<ul><li>0</li></ul>',
        '<ul><li>0</li><li>e1</li></ul>',
        '<ul><li>0</li><li>e1</li><li>e2</li></ul>',
      ],
    },
    'pushes into what useMemo returned': {
      create(onStep) {
        return function App() {
          const rows = useMemo(() => [row(0)], []);
          const update = useForceUpdate();
          onStep(n => {
            rows.push(row(n));
            update();
          });
          return <ul>{rows}</ul>;
        };
      },
      expected: [
        '<ul><li>0</li></ul>',
        '<ul><li>0</li><li>1</li></ul>',
        '<ul><li>0</li><li>1</li><li>2</li></ul>',
        '<ul><li>0</li><li>1</li><li>2</li><li>3</li></ul>',
      ],
    },
    'pushes into a deferred value': {
      create(onStep) {
        return function App() {
          const rows = useKept(() => [row(0)]);
          const deferred = useDeferredValue(rows);
          const update = useForceUpdate();
          onStep(n => {
            rows.push(row(n));
            update();
          });
          return <ul>{deferred}</ul>;
        };
      },
      expected: [
        '<ul><li>0</li></ul>',
        '<ul><li>0</li><li>1</li></ul>',
        '<ul><li>0</li><li>1</li><li>2</li></ul>',
        '<ul><li>0</li><li>1</li><li>2</li><li>3</li></ul>',
      ],
    },
    'pushes into a store': {
      create(onStep) {
        const store = [row(0)];
        return function App() {
          const rows = useSyncExternalStore(
            () => () => {},
            () => store,
          );
          const update = useForceUpdate();
          onStep(n => {
            rows.push(row(n));
            update();
          });
          return <ul>{rows}</ul>;
        };
      },
      expected: [
        '<ul><li>0</li></ul>',
        '<ul><li>0</li><li>1</li></ul>',
        '<ul><li>0</li><li>1</li><li>2</li></ul>',
        '<ul><li>0</li><li>1</li><li>2</li><li>3</li></ul>',
      ],
    },
    'pushes in a reducer': {
      create(onStep) {
        return function App() {
          const [{rows}, push] = useReducer(
            (state, n) => {
              if (!state.names.includes(n)) {
                state.names.push(n);
                state.rows.push(row(n));
              }
              return {...state};
            },
            {names: [], rows: []},
          );
          onStep(push);
          return <ul>{rows}</ul>;
        };
      },
      expected: [
        '<ul></ul>',
        '<ul><li>1</li></ul>',
        '<ul><li>1</li><li>2</li></ul>',
        '<ul><li>1</li><li>2</li><li>3</li></ul>',
      ],
    },
    'pushes into the state of a class and sets it again': {
      create(onStep) {
        return class App extends React.Component {
          state = {rows: [row(0)]};
          render() {
            onStep(n => {
              this.state.rows.push(row(n));
              this.setState({rows: this.state.rows});
            });
            return <ul>{this.state.rows}</ul>;
          }
        };
      },
      expected: [
        '<ul><li>0</li></ul>',
        '<ul><li>0</li><li>1</li></ul>',
        '<ul><li>0</li><li>1</li><li>2</li></ul>',
        '<ul><li>0</li><li>1</li><li>2</li><li>3</li></ul>',
      ],
    },
  },
  'props and elements': {
    'changes the props that it gave to jsx': {
      create(onStep) {
        return function App() {
          const props = useKept(() => ({title: 'a', children: 'x'}));
          const update = useForceUpdate();
          onStep(n => {
            Reflect.set(props, 'title', 't' + n);
            Reflect.set(props, 'children', 'c' + n);
            update();
          });
          return jsx('i', props);
        };
      },
      expected: [
        '<i title="a">x</i>',
        '<i title="a">x</i>',
        '<i title="a">x</i>',
        '<i title="a">x</i>',
      ],
    },
    'changes the props that it gave to a component': {
      create(onStep) {
        return function App() {
          const props = useKept(() => ({n: 0}));
          const update = useForceUpdate();
          onStep(n => {
            Reflect.set(props, 'n', n);
            update();
          });
          return (
            <div>
              {jsx(Counter, props)}
              {jsx(MemoCounter, props)}
            </div>
          );
        };
      },
      expected: [
        '<div><b>0#1</b><b>0#2</b></div>',
        '<div><b>0#1</b><b>0#2</b></div>',
        '<div><b>0#1</b><b>0#2</b></div>',
        '<div><b>0#1</b><b>0#2</b></div>',
      ],
    },
    'changes an object that createElement copies': {
      create(onStep) {
        return function App() {
          const props = useKept(() => ({title: 'a'}));
          const update = useForceUpdate();
          onStep(n => {
            props.title = 't' + n;
            update();
          });
          return React.createElement('i', props, 'x');
        };
      },
      expected: [
        '<i title="a">x</i>',
        '<i title="t1">x</i>',
        '<i title="t2">x</i>',
        '<i title="t3">x</i>',
      ],
    },
    'changes the children of an element that it keeps': {
      create(onStep) {
        return function App() {
          const element = useKept(() => (
            <p>
              a<i>b</i>
            </p>
          ));
          const update = useForceUpdate();
          onStep(n => {
            Reflect.set(element.props.children, 0, 'c' + n);
            update();
          });
          return <div>{element}</div>;
        };
      },
      expected: [
        '<div><p>a<i>b</i></p></div>',
        '<div><p>a<i>b</i></p></div>',
        '<div><p>a<i>b</i></p></div>',
        '<div><p>a<i>b</i></p></div>',
      ],
    },
    'uses an element twice': {
      create(onStep) {
        return function App() {
          const element = useKept(() => <Counter n={0} />);
          const update = useForceUpdate();
          onStep(update);
          return (
            <div>
              {element}
              {element}
            </div>
          );
        };
      },
      expected: [
        '<div><b>0#1</b><b>0#2</b></div>',
        '<div><b>0#1</b><b>0#2</b></div>',
        '<div><b>0#1</b><b>0#2</b></div>',
        '<div><b>0#1</b><b>0#2</b></div>',
      ],
    },
    'moves an element that it uses twice': {
      create(onStep) {
        return function App() {
          const [step, setStep] = useState(0);
          onStep(setStep);
          const element = useKept(() => <b>same</b>);
          return (
            <div>
              {step % 2 ? null : element}
              <i>{step}</i>
              {element}
            </div>
          );
        };
      },
      expected: [
        '<div><b>same</b><i>0</i><b>same</b></div>',
        '<div><i>1</i><b>same</b></div>',
        '<div><b>same</b><i>2</i><b>same</b></div>',
        '<div><i>3</i><b>same</b></div>',
      ],
    },
    'uses an element in another place each time': {
      create(onStep) {
        return function App() {
          const [step, setStep] = useState(0);
          onStep(setStep);
          const element = useKept(() => <Counter n={0} />);
          return step % 2 ? (
            <p>{element}</p>
          ) : (
            <div>
              <i />
              {element}
            </div>
          );
        };
      },
      expected: [
        '<div><i></i><b>0#1</b></div>',
        '<p><b>0#2</b></p>',
        '<div><i></i><b>0#3</b></div>',
        '<p><b>0#4</b></p>',
      ],
    },
    'takes elements from a cache': {
      create(onStep) {
        return function App() {
          const [step, setStep] = useState(0);
          onStep(setStep);
          const cache = useKept(() => new Map());
          return (
            <ul>
              {[0, 1, 2, 3].slice(step % 3).map(n => {
                if (!cache.has(n)) {
                  cache.set(n, row(n));
                }
                return cache.get(n);
              })}
            </ul>
          );
        };
      },
      expected: [
        '<ul><li>0</li><li>1</li><li>2</li><li>3</li></ul>',
        '<ul><li>1</li><li>2</li><li>3</li></ul>',
        '<ul><li>2</li><li>3</li></ul>',
        '<ul><li>0</li><li>1</li><li>2</li><li>3</li></ul>',
      ],
    },
    'changes a style': {
      create(onStep) {
        return function App() {
          const style = useKept(() => ({color: 'red'}));
          const update = useForceUpdate();
          onStep(n => {
            Reflect.set(style, 'color', ['blue', 'green', 'red'][n % 3]);
            update();
          });
          return <i style={style} />;
        };
      },
      expected: [
        '<i style="color: red;"></i>',
        '<i style="color: red;"></i>',
        '<i style="color: red;"></i>',
        '<i style="color: red;"></i>',
      ],
    },
    'changes a style and an attribute': {
      create(onStep) {
        return function App() {
          const [step, setStep] = useState(0);
          const style = useKept(() => ({color: 'red'}));
          onStep(n => {
            Reflect.set(style, 'color', ['blue', 'green', 'red'][n % 3]);
            setStep(n);
          });
          return <i style={style} title={step} />;
        };
      },
      expected: [
        '<i style="color: red;" title="0"></i>',
        '<i style="color: red;" title="1"></i>',
        '<i style="color: red;" title="2"></i>',
        '<i style="color: red;" title="3"></i>',
      ],
    },
    'changes the object with the HTML': {
      create(onStep) {
        return function App() {
          const [step, setStep] = useState(0);
          const html = useKept(() => ({__html: 'a'}));
          onStep(n => {
            html.__html = 'h' + n;
            setStep(n);
          });
          return <i title={step} dangerouslySetInnerHTML={html} />;
        };
      },
      expected: [
        '<i title="0">a</i>',
        '<i title="1">a</i>',
        '<i title="2">a</i>',
        '<i title="3">a</i>',
      ],
    },
    'changes the values of a select': {
      create(onStep) {
        return function App() {
          const values = useKept(() => ['a']);
          const select = useRef(null);
          const update = useForceUpdate();
          onStep(
            n => {
              values[0] = ['a', 'b', 'c'][n % 3];
              update();
            },
            () =>
              Array.from(
                select.current.options,
                option => option.selected,
              ).join(),
          );
          return (
            <select
              multiple={true}
              value={values}
              onChange={() => {}}
              ref={select}>
              {['a', 'b', 'c'].map(name => (
                <option key={name}>{name}</option>
              ))}
            </select>
          );
        };
      },
      expected: [
        'true,false,false',
        'false,true,false',
        'false,false,true',
        'true,false,false',
      ],
    },
    'creates a component in each render': {
      create(onStep) {
        return function App() {
          const [step, setStep] = useState(0);
          onStep(setStep);
          const Inner = () => <Counter n={0} />;
          return (
            <p>
              <Inner />
              {step}
            </p>
          );
        };
      },
      expected: [
        '<p><b>0#1</b>0</p>',
        '<p><b>0#2</b>1</p>',
        '<p><b>0#3</b>2</p>',
        '<p><b>0#4</b>3</p>',
      ],
    },
    'calls a component as a function': {
      create(onStep) {
        return function App() {
          const [step, setStep] = useState(0);
          onStep(setStep);
          return <p>{Counter({n: step})}</p>;
        };
      },
      expected: [
        '<p><b>0#1</b></p>',
        '<p><b>1#1</b></p>',
        '<p><b>2#1</b></p>',
        '<p><b>3#1</b></p>',
      ],
    },
  },
  'state, context and stores': {
    'changes its state and sets the same object': {
      create(onStep) {
        return function App() {
          const [state, setState] = useState({n: 0});
          onStep(n => {
            state.n = n;
            setState(state);
          });
          return <i>{state.n}</i>;
        };
      },
      expected: ['<i>0</i>', '<i>0</i>', '<i>0</i>', '<i>0</i>'],
      // Only its parent makes it render again.
      expectedWithParent: ['<i>0</i>', '<i>1</i>', '<i>2</i>', '<i>3</i>'],
    },
    'changes its state and forces an update': {
      create(onStep) {
        return function App() {
          const [state] = useState({n: 0});
          const update = useForceUpdate();
          onStep(n => {
            state.n = n;
            update();
          });
          return <i>{state.n}</i>;
        };
      },
      expected: ['<i>0</i>', '<i>1</i>', '<i>2</i>', '<i>3</i>'],
    },
    'changes state that it passes on': {
      create(onStep) {
        const Show = ({state}) => <i>{state.n}</i>;
        const MemoShow = memo(Show);
        return function App() {
          const [state] = useState({n: 0});
          const update = useForceUpdate();
          onStep(n => {
            state.n = n;
            update();
          });
          return (
            <p>
              <Show state={state} />
              <MemoShow state={state} />
            </p>
          );
        };
      },
      expected: [
        '<p><i>0</i><i>0</i></p>',
        '<p><i>1</i><i>0</i></p>',
        '<p><i>2</i><i>0</i></p>',
        '<p><i>3</i><i>0</i></p>',
      ],
    },
    'changes its state in an updater': {
      create(onStep) {
        return function App() {
          const [step, setStep] = useState(0);
          const [state, setState] = useState({n: 0});
          onStep(n => {
            setState(previous => {
              previous.n = n;
              return previous;
            });
            setStep(n);
          });
          return <i>{state.n + '/' + step}</i>;
        };
      },
      expected: ['<i>0/0</i>', '<i>1/1</i>', '<i>2/2</i>', '<i>3/3</i>'],
    },
    'changes the state of a class': {
      create(onStep) {
        return class App extends React.Component {
          state = {n: 0};
          render() {
            onStep(n => {
              this.state.n = n;
              this.forceUpdate();
            });
            return <i>{this.state.n}</i>;
          }
        };
      },
      expected: ['<i>0</i>', '<i>1</i>', '<i>2</i>', '<i>3</i>'],
    },
    'replaces the state of a class': {
      create(onStep) {
        return class App extends React.Component {
          state = {n: 0};
          render() {
            onStep(n => {
              this.state = {n};
              this.forceUpdate();
            });
            return <i>{this.state.n}</i>;
          }
        };
      },
      expected: ['<i>0</i>', '<i>0</i>', '<i>0</i>', '<i>0</i>'],
    },
    'changes an object that a class compares': {
      create(onStep) {
        class Pure extends React.PureComponent {
          render() {
            return <i>{this.props.data.n}</i>;
          }
        }
        class Even extends React.Component {
          shouldComponentUpdate(next) {
            return next.data.n % 2 === 0;
          }
          render() {
            return <b>{this.props.data.n}</b>;
          }
        }
        return function App() {
          const data = useKept(() => ({n: 0}));
          const update = useForceUpdate();
          onStep(n => {
            data.n = n;
            update();
          });
          return (
            <p>
              <Pure data={data} />
              <Even data={data} />
            </p>
          );
        };
      },
      expected: [
        '<p><i>0</i><b>0</b></p>',
        '<p><i>0</i><b>0</b></p>',
        '<p><i>0</i><b>2</b></p>',
        '<p><i>0</i><b>2</b></p>',
      ],
    },
    'changes the value of a context': {
      create(onStep) {
        const Context = createContext(null);
        const Show = () => <i>{useContext(Context).n}</i>;
        const kept = <Show />;
        return function App() {
          const value = useKept(() => ({n: 0}));
          const update = useForceUpdate();
          onStep(n => {
            value.n = n;
            update();
          });
          return (
            <Context.Provider value={value}>
              {kept}
              <Show />
            </Context.Provider>
          );
        };
      },
      expected: [
        '<i>0</i><i>0</i>',
        '<i>0</i><i>1</i>',
        '<i>0</i><i>2</i>',
        '<i>0</i><i>3</i>',
      ],
    },
    'changes what a store returns': {
      create(onStep) {
        const store = {n: 0};
        let notify;
        const subscribe = callback => {
          notify = callback;
          return () => {};
        };
        return function App() {
          const value = useSyncExternalStore(subscribe, () => store);
          onStep(n => {
            store.n = n;
            notify();
          });
          return <i>{value.n}</i>;
        };
      },
      expected: ['<i>0</i>', '<i>0</i>', '<i>0</i>', '<i>0</i>'],
      // Only its parent makes it render again.
      expectedWithParent: ['<i>0</i>', '<i>1</i>', '<i>2</i>', '<i>3</i>'],
    },
    'changes the dependencies of hooks': {
      create(onStep) {
        const log = [];
        return function App() {
          const deps = useKept(() => [0]);
          const update = useForceUpdate();
          useLayoutEffect(() => {
            log.push(deps[0]);
          }, deps);
          const text = useMemo(() => 'memo ' + deps[0], deps);
          onStep(
            n => {
              deps[0] = n;
              update();
            },
            () => log.join() + ' ' + text,
          );
          return <i>{text}</i>;
        };
      },
      expected: ['0 memo 0', '0 memo 0', '0 memo 0', '0 memo 0'],
    },
  },
  rendering: {
    'reads a variable': {
      create(onStep) {
        let variable = 0;
        const Read = () => <i>{variable}</i>;
        const kept = <Read />;
        return function App() {
          const update = useForceUpdate();
          onStep(n => {
            variable = n;
            update();
          });
          return (
            <div>
              {kept}
              <p>
                <Read />
              </p>
            </div>
          );
        };
      },
      expected: [
        '<div><i>0</i><p><i>0</i></p></div>',
        '<div><i>0</i><p><i>1</i></p></div>',
        '<div><i>0</i><p><i>2</i></p></div>',
        '<div><i>0</i><p><i>3</i></p></div>',
      ],
    },
    'compares with a variable in memo': {
      create(onStep) {
        let variable = 0;
        const Read = memo(
          () => <i>{variable}</i>,
          () => variable % 2 === 1,
        );
        return function App() {
          const update = useForceUpdate();
          onStep(n => {
            variable = n;
            update();
          });
          return (
            <p>
              <Read />
            </p>
          );
        };
      },
      expected: [
        '<p><i>0</i></p>',
        '<p><i>0</i></p>',
        '<p><i>2</i></p>',
        '<p><i>2</i></p>',
      ],
    },
    'writes a ref that its sibling reads': {
      create(onStep) {
        const Write = ({last, step}) => {
          last.current = step;
          return null;
        };
        const Read = ({last}) => <i>{last.current}</i>;
        return function App() {
          const last = useRef(0);
          const [step, setStep] = useState(0);
          onStep(setStep);
          return (
            <p>
              <Write last={last} step={step} />
              <Read last={last} />
            </p>
          );
        };
      },
      expected: [
        '<p><i>0</i></p>',
        '<p><i>1</i></p>',
        '<p><i>2</i></p>',
        '<p><i>3</i></p>',
      ],
    },
    'reads the page': {
      create(onStep) {
        return function App() {
          const [step, setStep] = useState(0);
          onStep(setStep);
          const list = useRef(null);
          return (
            <ul ref={list}>
              <li>{step}</li>
              <li>
                {list.current === null ? 'none' : list.current.textContent}
              </li>
            </ul>
          );
        };
      },
      expected: [
        '<ul><li>0</li><li>none</li></ul>',
        '<ul><li>1</li><li>0none</li></ul>',
        '<ul><li>2</li><li>10none</li></ul>',
        '<ul><li>3</li><li>210none</li></ul>',
      ],
    },
    'sets the state of a component before it': {
      warns: true,
      create(onStep) {
        let setOther;
        const Before = () => {
          const [other, setState] = useState(0);
          setOther = setState;
          return <i>{other}</i>;
        };
        const After = ({step}) => {
          if (step > 0) {
            setOther(step);
          }
          return <b>{step}</b>;
        };
        return function App() {
          const [step, setStep] = useState(0);
          onStep(setStep);
          return (
            <p>
              <Before />
              <After step={step} />
            </p>
          );
        };
      },
      expected: [
        '<p><i>0</i><b>0</b></p>',
        '<p><i>1</i><b>1</b></p>',
        '<p><i>2</i><b>2</b></p>',
        '<p><i>3</i><b>3</b></p>',
      ],
    },
    'sets the state of its parent': {
      warns: true,
      create(onStep) {
        const Child = ({step, copy, setCopy}) => {
          if (copy !== step) {
            setCopy(step);
          }
          return <b>{copy}</b>;
        };
        return function App() {
          const [step, setStep] = useState(0);
          onStep(setStep);
          const [copy, setCopy] = useState(0);
          return (
            <p>
              <Child step={step} copy={copy} setCopy={setCopy} />
            </p>
          );
        };
      },
      expected: [
        '<p><b>0</b></p>',
        '<p><b>1</b></p>',
        '<p><b>2</b></p>',
        '<p><b>3</b></p>',
      ],
    },
    'sets its own state': {
      create(onStep) {
        return function App() {
          const [step, setStep] = useState(0);
          onStep(setStep);
          const [copy, setCopy] = useState(0);
          if (copy !== step) {
            setCopy(step);
          }
          return <p>{step + '/' + copy}</p>;
        };
      },
      expected: ['<p>0/0</p>', '<p>1/1</p>', '<p>2/2</p>', '<p>3/3</p>'],
    },
    'repeats a key and adds': {
      warns: true,
      create(onStep) {
        return function App() {
          const [step, setStep] = useState(0);
          onStep(setStep);
          return (
            <ul>
              {Array.from({length: step + 2}, (_, i) => (
                <li key="same">{i}</li>
              ))}
            </ul>
          );
        };
      },
      expected: [
        '<ul><li>0</li><li>1</li></ul>',
        '<ul><li>0</li><li>1</li><li>2</li></ul>',
        '<ul><li>0</li><li>1</li><li>2</li><li>3</li></ul>',
        '<ul><li>0</li><li>1</li><li>2</li><li>3</li><li>4</li></ul>',
      ],
    },
    'repeats keys and removes': {
      warns: true,
      create(onStep) {
        return function App() {
          const [step, setStep] = useState(0);
          onStep(setStep);
          return (
            <ul>
              {Array.from({length: 5 - step}, (_, i) => (
                <li key={i % 2}>{i}</li>
              ))}
            </ul>
          );
        };
      },
      expected: [
        '<ul><li>0</li><li>1</li><li>2</li><li>3</li><li>4</li></ul>',
        '<ul><li>0</li><li>1</li><li>2</li><li>3</li></ul>',
        '<ul><li>0</li><li>1</li><li>2</li></ul>',
        '<ul><li>0</li><li>1</li></ul>',
      ],
    },
    'repeats keys and moves': {
      warns: true,
      create(onStep) {
        return function App() {
          const [step, setStep] = useState(0);
          onStep(setStep);
          const keys = ['a', 'b', 'a', 'c'];
          return (
            <ul>
              {keys.map((_, i) => {
                const position = (i + step) % 4;
                return <li key={keys[position]}>{position}</li>;
              })}
            </ul>
          );
        };
      },
      expected: [
        '<ul><li>0</li><li>1</li><li>2</li><li>3</li></ul>',
        '<ul><li>0</li><li>1</li><li>2</li><li>3</li><li>0</li></ul>',
        '<ul><li>0</li><li>2</li><li>2</li><li>3</li><li>0</li><li>1</li></ul>',
        '<ul><li>0</li><li>2</li><li>2</li><li>3</li><li>0</li><li>1</li><li>2</li></ul>',
      ],
    },
    'has keys every other time': {
      warns: true,
      create(onStep) {
        return function App() {
          const [step, setStep] = useState(0);
          onStep(setStep);
          return (
            <ul>
              {[1, 2, 3].map(n => (
                <Counter key={step % 2 ? n : null} n={n} />
              ))}
            </ul>
          );
        };
      },
      expected: [
        '<ul><b>1#1</b><b>2#2</b><b>3#3</b></ul>',
        '<ul><b>1#1</b><b>2#2</b><b>1#4</b><b>2#5</b><b>3#6</b></ul>',
        '<ul><b>1#1</b><b>2#2</b><b>1#7</b><b>2#8</b><b>3#9</b></ul>',
        '<ul><b>1#1</b><b>2#2</b><b>1#7</b><b>2#8</b><b>1#10</b><b>2#11</b><b>3#12</b></ul>',
      ],
    },
  },
  'components that compare their props': {
    'gives them a new number': {
      create(onStep) {
        const Show = ({value}) => <i>{String(value)}</i>;
        const MemoShow = memo(Show);
        class PureShow extends React.PureComponent {
          render() {
            return <b>{String(this.props.value)}</b>;
          }
        }
        return function App() {
          const [step, setStep] = useState(0);
          onStep(setStep);
          return (
            <p>
              <MemoShow value={step} />
              <PureShow value={step} />
            </p>
          );
        };
      },
      expected: [
        '<p><i>0</i><b>0</b></p>',
        '<p><i>1</i><b>1</b></p>',
        '<p><i>2</i><b>2</b></p>',
        '<p><i>3</i><b>3</b></p>',
      ],
    },
    'gives them zero, minus zero, NaN and NaN again': {
      create(onStep) {
        const Show = ({value}) => (
          <i>{Object.is(value, -0) ? '-0' : String(value)}</i>
        );
        const MemoShow = memo(Show);
        class PureShow extends React.PureComponent {
          render() {
            const {value} = this.props;
            return <b>{Object.is(value, -0) ? '-0' : String(value)}</b>;
          }
        }
        return function App() {
          const [step, setStep] = useState(0);
          onStep(setStep);
          const value = [0, -0, NaN, NaN][step];
          return (
            <p>
              <MemoShow value={value} />
              <PureShow value={value} />
            </p>
          );
        };
      },
      expected: [
        '<p><i>0</i><b>0</b></p>',
        '<p><i>-0</i><b>-0</b></p>',
        '<p><i>NaN</i><b>NaN</b></p>',
        '<p><i>NaN</i><b>NaN</b></p>',
      ],
    },
    'gives them another kind of nothing': {
      create(onStep) {
        const Show = ({value}) => <i>{String(value)}</i>;
        const MemoShow = memo(Show);
        class PureShow extends React.PureComponent {
          render() {
            return <b>{String(this.props.value)}</b>;
          }
        }
        return function App() {
          const [step, setStep] = useState(0);
          onStep(setStep);
          return (
            <p>
              <MemoShow value={[null, undefined, false, ''][step]} />
              <PureShow value={[null, undefined, false, ''][step]} />
            </p>
          );
        };
      },
      expected: [
        '<p><i>null</i><b>null</b></p>',
        '<p><i>undefined</i><b>undefined</b></p>',
        '<p><i>false</i><b>false</b></p>',
        '<p><i></i><b></b></p>',
      ],
    },
    'leaves a prop out every other time': {
      create(onStep) {
        const Show = ({value}) => <i>{String(value)}</i>;
        const MemoShow = memo(Show);
        class PureShow extends React.PureComponent {
          render() {
            return <b>{String(this.props.value)}</b>;
          }
        }
        return function App() {
          const [step, setStep] = useState(0);
          onStep(setStep);
          const props = step % 2 ? {} : {value: step};
          return (
            <p>
              <MemoShow {...props} />
              <PureShow {...props} />
            </p>
          );
        };
      },
      expected: [
        '<p><i>0</i><b>0</b></p>',
        '<p><i>undefined</i><b>undefined</b></p>',
        '<p><i>2</i><b>2</b></p>',
        '<p><i>undefined</i><b>undefined</b></p>',
      ],
    },
    'gives them another prop instead': {
      create(onStep) {
        const Keys = props => (
          <i>{Object.keys(props).join() + props.a + props.b}</i>
        );
        const MemoKeys = memo(Keys);
        class PureKeys extends React.PureComponent {
          render() {
            return (
              <b>
                {Object.keys(this.props).join() + this.props.a + this.props.b}
              </b>
            );
          }
        }
        return function App() {
          const [step, setStep] = useState(0);
          onStep(setStep);
          const props =
            step % 2 ? {a: undefined, b: step} : {a: step, c: undefined};
          return (
            <p>
              <MemoKeys {...props} />
              <PureKeys {...props} />
            </p>
          );
        };
      },
      expected: [
        '<p><i>a,c0undefined</i><b>a,c0undefined</b></p>',
        '<p><i>a,bundefined1</i><b>a,bundefined1</b></p>',
        '<p><i>a,c2undefined</i><b>a,c2undefined</b></p>',
        '<p><i>a,bundefined3</i><b>a,bundefined3</b></p>',
      ],
    },
    'gives them a new object each time': {
      create(onStep) {
        const MemoList = memo(({data}) => <i>{data.n}</i>);
        class PureList extends React.PureComponent {
          render() {
            return <b>{this.props.data.n}</b>;
          }
        }
        return function App() {
          const [step, setStep] = useState(0);
          onStep(setStep);
          return (
            <p>
              <MemoList data={{n: step}} />
              <PureList data={{n: step}} />
            </p>
          );
        };
      },
      expected: [
        '<p><i>0</i><b>0</b></p>',
        '<p><i>1</i><b>1</b></p>',
        '<p><i>2</i><b>2</b></p>',
        '<p><i>3</i><b>3</b></p>',
      ],
    },
    'gives them an object that changed, and then a copy': {
      create(onStep) {
        const MemoList = memo(({data}) => <i>{data.n}</i>);
        class PureList extends React.PureComponent {
          render() {
            return <b>{this.props.data.n}</b>;
          }
        }
        return function App() {
          const [step, setStep] = useState(0);
          const data = useKept(() => ({n: 0}));
          onStep(n => {
            data.n = n;
            setStep(n);
          });
          const value = step === 3 ? {...data} : data;
          return (
            <p>
              <MemoList data={value} />
              <PureList data={value} />
            </p>
          );
        };
      },
      expected: [
        '<p><i>0</i><b>0</b></p>',
        '<p><i>0</i><b>0</b></p>',
        '<p><i>0</i><b>0</b></p>',
        '<p><i>3</i><b>3</b></p>',
      ],
    },
    'gives them a function that reads new state': {
      create(onStep) {
        const MemoCall = memo(({read}) => <i>{read()}</i>);
        class PureCall extends React.PureComponent {
          render() {
            return <b>{this.props.read()}</b>;
          }
        }
        return function App() {
          const [step, setStep] = useState(0);
          onStep(setStep);
          const read = () => step;
          return (
            <p>
              <MemoCall read={read} />
              <PureCall read={read} />
            </p>
          );
        };
      },
      expected: [
        '<p><i>0</i><b>0</b></p>',
        '<p><i>1</i><b>1</b></p>',
        '<p><i>2</i><b>2</b></p>',
        '<p><i>3</i><b>3</b></p>',
      ],
    },
    'gives them other children': {
      create(onStep) {
        const MemoBox = memo(({children}) => <span>{children}</span>);
        class PureBox extends React.PureComponent {
          render() {
            return <b>{this.props.children}</b>;
          }
        }
        return function App() {
          const [step, setStep] = useState(0);
          onStep(setStep);
          return (
            <p>
              <MemoBox>
                <i>{step}</i>
              </MemoBox>
              <PureBox>{step}</PureBox>
            </p>
          );
        };
      },
      expected: [
        '<p><span><i>0</i></span><b>0</b></p>',
        '<p><span><i>1</i></span><b>1</b></p>',
        '<p><span><i>2</i></span><b>2</b></p>',
        '<p><span><i>3</i></span><b>3</b></p>',
      ],
    },
    'has a comparison that forgets a prop': {
      create(onStep) {
        const Pair = ({a, b}) => <i>{a + '/' + b}</i>;
        const Forgets = memo(Pair, (previous, next) => previous.a === next.a);
        const AlwaysNew = memo(Pair, () => false);
        return function App() {
          const [step, setStep] = useState(0);
          onStep(setStep);
          return (
            <p>
              <Forgets a={step >> 1} b={step} />
              <AlwaysNew a={0} b={step} />
            </p>
          );
        };
      },
      expected: [
        '<p><i>0/0</i><i>0/0</i></p>',
        '<p><i>0/0</i><i>0/1</i></p>',
        '<p><i>1/2</i><i>0/2</i></p>',
        '<p><i>1/2</i><i>0/3</i></p>',
      ],
    },
    'has a comparison that is the wrong way around': {
      create(onStep) {
        const Wrong = memo(
          ({value}) => <Counter n={value} />,
          (previous, next) => previous.value !== next.value,
        );
        return function App() {
          const [step, setStep] = useState(0);
          onStep(setStep);
          return (
            <p>
              <Wrong value={step >> 1} />
            </p>
          );
        };
      },
      expected: [
        '<p><b>0#1</b></p>',
        '<p><b>0#1</b></p>',
        '<p><b>0#1</b></p>',
        '<p><b>0#1</b></p>',
      ],
    },
    'has a shouldComponentUpdate that forgets a prop': {
      create(onStep) {
        class Forgets extends React.Component {
          shouldComponentUpdate(next) {
            return next.a !== this.props.a;
          }
          render() {
            return <i>{this.props.a + '/' + this.props.b}</i>;
          }
        }
        return function App() {
          const [step, setStep] = useState(0);
          onStep(setStep);
          return (
            <p>
              <Forgets a={step >> 1} b={step} />
            </p>
          );
        };
      },
      expected: [
        '<p><i>0/0</i></p>',
        '<p><i>0/0</i></p>',
        '<p><i>1/2</i></p>',
        '<p><i>1/2</i></p>',
      ],
    },
    'has a shouldComponentUpdate that skips, and reads the props later': {
      create(onStep) {
        class Skips extends React.Component {
          shouldComponentUpdate(next) {
            skipped.push(this.props.value + '>' + next.value);
            return next.value === 3;
          }
          render() {
            return <i>{skipped.join() + ' ' + this.props.value}</i>;
          }
        }
        const skipped = [];
        return function App() {
          const [step, setStep] = useState(0);
          onStep(setStep);
          return (
            <p>
              <Skips value={step} />
            </p>
          );
        };
      },
      expected: [
        '<p><i> 0</i></p>',
        '<p><i> 0</i></p>',
        '<p><i> 0</i></p>',
        '<p><i>0&gt;1,1&gt;2,2&gt;3 3</i></p>',
      ],
    },
    'sets the same and other state in a PureComponent': {
      create(onStep) {
        return class App extends React.PureComponent {
          state = {a: 0, b: 0};
          render() {
            onStep(n => this.setState(n === 2 ? {a: 1} : {a: 1, b: n}));
            return <i>{this.state.a + '/' + this.state.b}</i>;
          }
        };
      },
      expected: ['<i>0/0</i>', '<i>1/1</i>', '<i>1/1</i>', '<i>1/3</i>'],
    },
    'changes a PureComponent state in place and sets it': {
      create(onStep) {
        return class App extends React.PureComponent {
          state = {data: {n: 0}};
          render() {
            onStep(n => {
              const {data} = this.state;
              data.n = n;
              this.setState({data: n === 3 ? {...data} : data});
            });
            return <i>{this.state.data.n}</i>;
          }
        };
      },
      expected: ['<i>0</i>', '<i>0</i>', '<i>0</i>', '<i>3</i>'],
      // Only its parent makes it render again.
      expectedWithParent: ['<i>0</i>', '<i>1</i>', '<i>2</i>', '<i>3</i>'],
    },
    'puts the same key on other props': {
      create(onStep) {
        return function App() {
          const [step, setStep] = useState(0);
          onStep(setStep);
          return (
            <ul>
              {[0, 1].map(n => (
                <MemoCounter key={n} n={n === step % 2 ? 'x' : step} />
              ))}
            </ul>
          );
        };
      },
      expected: [
        '<ul><b>x#1</b><b>0#2</b></ul>',
        '<ul><b>1#1</b><b>x#2</b></ul>',
        '<ul><b>x#1</b><b>2#2</b></ul>',
        '<ul><b>3#1</b><b>x#2</b></ul>',
      ],
    },
    'moves components that get other props': {
      create(onStep) {
        return function App() {
          const [step, setStep] = useState(0);
          onStep(setStep);
          const names = ['a', 'b', 'c'];
          return (
            <ul>
              {names.map((_, i) => {
                const name = names[(i + step) % 3];
                return <MemoCounter key={name} n={name + step} />;
              })}
            </ul>
          );
        };
      },
      expected: [
        '<ul><b>a0#1</b><b>b0#2</b><b>c0#3</b></ul>',
        '<ul><b>b1#2</b><b>c1#3</b><b>a1#1</b></ul>',
        '<ul><b>c2#3</b><b>a2#1</b><b>b2#2</b></ul>',
        '<ul><b>a3#1</b><b>b3#2</b><b>c3#3</b></ul>',
      ],
    },
  },
  'the page': {
    'adds a node at the end': {
      create(onStep) {
        return function App() {
          const [step, setStep] = useState(0);
          const ref = useRef(null);
          onStep(n => {
            const node = ref.current;
            node.append(document.createElement('hr'));
            setStep(n);
          });
          return <ul ref={ref}>{[0, 1, 2, 3].slice(0, step + 1).map(row)}</ul>;
        };
      },
      expected: [
        '<ul><li>0</li></ul>',
        '<ul><li>0</li><hr><li>1</li></ul>',
        '<ul><li>0</li><hr><li>1</li><hr><li>2</li></ul>',
        '<ul><li>0</li><hr><li>1</li><hr><li>2</li><hr><li>3</li></ul>',
      ],
    },
    'adds a node in front': {
      create(onStep) {
        return function App() {
          const [step, setStep] = useState(0);
          const ref = useRef(null);
          onStep(n => {
            const node = ref.current;
            node.prepend(document.createElement('hr'));
            setStep(n);
          });
          return <ul ref={ref}>{[3, 2, 1, 0].slice(3 - step).map(row)}</ul>;
        };
      },
      expected: [
        '<ul><li>0</li></ul>',
        '<ul><hr><li>1</li><li>0</li></ul>',
        '<ul><hr><hr><li>2</li><li>1</li><li>0</li></ul>',
        '<ul><hr><hr><hr><li>3</li><li>2</li><li>1</li><li>0</li></ul>',
      ],
    },
    'moves nodes': {
      create(onStep) {
        return function App() {
          const [step, setStep] = useState(0);
          const ref = useRef(null);
          onStep(n => {
            const node = ref.current;
            node.append(node.firstChild);
            setStep(n);
          });
          return (
            <ul ref={ref}>
              {[0, 1, 2].map(n => (
                <li key={n}>{n + '.' + step}</li>
              ))}
              {step > 1 ? <li>new</li> : null}
            </ul>
          );
        };
      },
      expected: [
        '<ul><li>0.0</li><li>1.0</li><li>2.0</li></ul>',
        '<ul><li>1.1</li><li>2.1</li><li>0.1</li></ul>',
        '<ul><li>2.2</li><li>0.2</li><li>1.2</li><li>new</li></ul>',
        '<ul><li>0.3</li><li>1.3</li><li>new</li><li>2.3</li></ul>',
      ],
    },
    'changes a text': {
      create(onStep) {
        return function App() {
          const [step, setStep] = useState(0);
          const ref = useRef(null);
          onStep(n => {
            const node = ref.current;
            node.firstChild.nodeValue = 'own';
            setStep(n);
          });
          return (
            <p ref={ref}>
              {'t' + (step >> 1)}
              <i>{step}</i>
            </p>
          );
        };
      },
      expected: [
        '<p>t0<i>0</i></p>',
        '<p>own<i>1</i></p>',
        '<p>t1<i>2</i></p>',
        '<p>own<i>3</i></p>',
      ],
    },
    'changes the only text': {
      create(onStep) {
        return function App() {
          const [step, setStep] = useState(0);
          const ref = useRef(null);
          onStep(n => {
            const node = ref.current;
            node.textContent = 'own';
            setStep(n);
          });
          return <p ref={ref}>{'t' + (step >> 1)}</p>;
        };
      },
      expected: ['<p>t0</p>', '<p>own</p>', '<p>t1</p>', '<p>own</p>'],
    },
    'changes attributes': {
      create(onStep) {
        return function App() {
          const [step, setStep] = useState(0);
          const ref = useRef(null);
          onStep(n => {
            const node = ref.current;
            node.title = node.className = 'own';
            setStep(n);
          });
          return (
            <p ref={ref} title={'t' + (step >> 1)} className={'c' + step} />
          );
        };
      },
      expected: [
        '<p title="t0" class="c0"></p>',
        '<p title="own" class="c1"></p>',
        '<p title="t1" class="c2"></p>',
        '<p title="own" class="c3"></p>',
      ],
    },
    'removes everything': {
      create(onStep) {
        return function App() {
          const [step, setStep] = useState(0);
          const ref = useRef(null);
          onStep(n => {
            const node = ref.current;
            if (n === 1) {
              node.innerHTML = '';
            }
            setStep(n);
          });
          return (
            <p ref={ref}>
              <i>{step}</i>
              {step > 1 ? <b>{step}</b> : null}
            </p>
          );
        };
      },
      expected: [
        '<p><i>0</i></p>',
        '<p></p>',
        '<p><b>2</b></p>',
        '<p><b>3</b></p>',
      ],
    },
    'fills an element that has no children': {
      create(onStep) {
        return function App() {
          const [step, setStep] = useState(0);
          const ref = useRef(null);
          onStep(n => {
            const node = ref.current;
            node.innerHTML += '<b>own</b>';
            setStep(n);
          });
          return <p ref={ref} title={step} />;
        };
      },
      expected: [
        '<p title="0"></p>',
        '<p title="1"><b>own</b></p>',
        '<p title="2"><b>own</b><b>own</b></p>',
        '<p title="3"><b>own</b><b>own</b><b>own</b></p>',
      ],
    },
    'fills an element that gets children later': {
      create(onStep) {
        return function App() {
          const [step, setStep] = useState(0);
          const ref = useRef(null);
          onStep(n => {
            const node = ref.current;
            node.innerHTML = '<b>own</b>';
            setStep(n);
          });
          return <p ref={ref}>{step > 1 ? <i>{step}</i> : null}</p>;
        };
      },
      expected: [
        '<p></p>',
        '<p><b>own</b></p>',
        '<p><b>own</b><i>2</i></p>',
        '<p><b>own</b></p>',
      ],
    },
    'changes what an event does': {
      create(onStep) {
        const log = [];
        return function App() {
          const data = useKept(() => ({n: 0}));
          const button = useRef(null);
          const update = useForceUpdate();
          useEffect(() => {
            button.current.click();
          });
          onStep(
            n => {
              data.n = n;
              update();
            },
            () => log.join(),
          );
          return (
            <button
              ref={button}
              onClick={() => {
                if (!log.includes(data.n)) {
                  log.push(data.n);
                }
              }}>
              {data.n}
            </button>
          );
        };
      },
      expected: ['0', '0,1', '0,1,2', '0,1,2,3'],
    },
  },
};

const ways = {
  'an update': step => step(),
  'a transition': step => React.startTransition(step),
  'an update with its parent': (step, updateParent) => {
    step();
    updateParent();
  },
};

const places = {
  alone: app => app,
  'between others': app => (
    <main>
      text
      <hr />
      <div>{app}</div>
      {'end'}
    </main>
  ),
};

describe('apps that break the rules', () => {
  let container;

  beforeEach(() => {
    // If one of these makes React throw in a commit, the others shouldn't fail as well.
    jest.resetModules();
    React = require('react');
    ReactDOMClient = require('react-dom/client');
    jsx = require('react/jsx-runtime').jsx;
    act = require('internal-test-utils').act;
    ({
      createContext,
      memo,
      useContext,
      useDeferredValue,
      useEffect,
      useLayoutEffect,
      useMemo,
      useReducer,
      useRef,
      useState,
      useSyncExternalStore,
    } = React);
    MemoCounter = memo(Counter);
    container = document.createElement('div');
    document.body.appendChild(container);
  });

  afterEach(() => {
    document.body.removeChild(container);
  });

  async function run(create, way, place) {
    createdCounters = 0;
    let step;
    let read;
    const App = create((nextStep, nextRead) => {
      step = nextStep;
      read = nextRead;
    });
    let updateParent;
    function Parent() {
      const [count, setCount] = useState(0);
      updateParent = () => setCount(count + 1);
      return places[place](<App count={count} />);
    }
    const errors = [];
    const root = ReactDOMClient.createRoot(container, {
      onUncaughtError: error => errors.push(error.message),
      onRecoverableError: error => errors.push(error.message),
    });
    const seen = [];
    const look = () => {
      const app =
        place === 'alone' ? container : container.querySelector('div');
      seen.push(read === undefined ? app.innerHTML : read());
    };
    await act(() => root.render(<Parent />));
    look();
    for (let n = 1; n <= 3; n++) {
      await act(() => ways[way](() => step(n), updateParent));
      look();
    }
    await act(() => root.unmount());
    expect(errors).toEqual([]);
    expect(container.innerHTML).toBe('');
    return seen;
  }

  for (const group in cases) {
    describe(`${group}`, () => {
      for (const name in cases[group]) {
        const {create, expected, expectedWithParent, warns} =
          cases[group][name];
        it(`${name}`, async () => {
          if (warns) {
            // Other tests check these warnings.
            spyOnDev(console, 'error').mockImplementation(() => {});
          }
          for (const way in ways) {
            for (const place in places) {
              const seen = await run(create, way, place);
              expect({way, place, seen}).toEqual({
                way,
                place,
                seen:
                  expectedWithParent && way === 'an update with its parent'
                    ? expectedWithParent
                    : expected,
              });
            }
          }
        });
      }
    });
  }
});

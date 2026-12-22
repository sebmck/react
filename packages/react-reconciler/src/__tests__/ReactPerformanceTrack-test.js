/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @emails react-core
 * @jest-environment node
 */

let React;
let ReactNoop;
let Scheduler;
let act;
let useEffect;

describe('ReactPerformanceTracks', () => {
  const performanceMeasureCalls = [];

  beforeEach(() => {
    performanceMeasureCalls.length = 0;
    jest
      .spyOn(performance, 'measure')
      .mockImplementation((measureName, reusableOptions) => {
        performanceMeasureCalls.push([
          measureName,
          {
            // React will mutate the options it passes to performance.measure.
            ...reusableOptions,
          },
        ]);
      });
    console.timeStamp = () => {};
    jest.spyOn(console, 'timeStamp').mockImplementation(() => {});

    jest.resetModules();

    React = require('react');
    ReactNoop = require('react-noop-renderer');
    Scheduler = require('scheduler');
    act = require('internal-test-utils').act;
    useEffect = React.useEffect;
  });

  function getConsoleTimestampEntries() {
    try {
      return console.timeStamp.mock.calls.filter(call => {
        const [, startTime, endTime] = call;

        const isRegisterTrackCall = startTime !== 0.003 && endTime !== 0.003;
        return isRegisterTrackCall;
      });
    } finally {
      console.timeStamp.mockClear();
    }
  }

  // @gate enableSuspenseThrottleConfig && enableComponentPerformanceTrack && __DEV__
  it('records the mixed retry render before waiting for the first reveal', async () => {
    const {waitForAll} = require('internal-test-utils');
    let resolve;
    const data = new Promise(r => (resolve = r));
    function Content() {
      React.use(data);
      Scheduler.unstable_advanceTime(5);
      return 'Ready';
    }
    const root = ReactNoop.createRoot();
    root.render(
      <>
        <React.Suspense unstable_throttle={200} fallback="A">
          <Content />
        </React.Suspense>
        <React.Suspense unstable_throttle={500} fallback="B">
          <Content />
        </React.Suspense>
      </>,
    );
    await waitForAll([]);
    getConsoleTimestampEntries();
    Scheduler.unstable_advanceTime(50);
    resolve();
    await waitForAll([]);
    expect(root).toMatchRenderedOutput('AB');
    expect(
      getConsoleTimestampEntries().filter(([name]) => name === 'Render'),
    ).toEqual([expect.arrayContaining(['Render', 50, 60])]);
  });

  // @gate __DEV__ && enableComponentPerformanceTrack
  it('never reports a component that ends before it starts', async () => {
    let resolve;
    const data = new Promise(r => (resolve = r));
    function Waiting() {
      Scheduler.unstable_advanceTime(5);
      return React.use(data);
    }
    // This one is done before the data is there, and doesn't render again.
    function Next({name}) {
      Scheduler.unstable_advanceTime(5);
      return name;
    }
    Scheduler.unstable_advanceTime(1);
    const root = ReactNoop.createRoot();
    await act(() =>
      root.render(
        <React.Suspense fallback="loading">
          <Waiting />
          <Next name="next" />
        </React.Suspense>,
      ),
    );
    Scheduler.unstable_advanceTime(50);
    await act(() => resolve('data '));
    expect(root).toMatchRenderedOutput('data next');

    const times = [
      ...getConsoleTimestampEntries().map(call => call.slice(0, 3)),
      ...performanceMeasureCalls.map(([name, {start, end}]) => [
        name,
        start,
        end,
      ]),
    ].filter(([name]) => name.includes('Waiting') || name.includes('Next'));
    expect(times.length).toBeGreaterThan(0);
    // A browser throws if one is negative.
    expect(times.filter(([, start, end]) => start < 0 || end < start)).toEqual(
      [],
    );
  });

  // @gate __DEV__ && enableComponentPerformanceTrack
  it('shows a hint if an update is triggered by a deeply equal object', async () => {
    const App = function App({items}) {
      Scheduler.unstable_advanceTime(10);
      useEffect(() => {}, [items]);
    };

    Scheduler.unstable_advanceTime(1);
    const items = ['one', 'two'];
    await act(() => {
      ReactNoop.render(<App items={items} />);
    });

    expect(performanceMeasureCalls).toEqual([
      [
        'Mount',
        {
          detail: {
            devtools: {
              color: 'warning',
              properties: null,
              tooltipText: 'Mount',
              track: 'Components ⚛',
            },
          },
          end: 11,
          start: 1,
        },
      ],
    ]);
    performanceMeasureCalls.length = 0;

    Scheduler.unstable_advanceTime(10);
    await act(() => {
      ReactNoop.render(<App items={items.concat('4')} />);
    });

    expect(performanceMeasureCalls).toEqual([
      [
        '​App',
        {
          detail: {
            devtools: {
              color: 'primary-dark',
              properties: [
                ['Changed Props', ''],
                ['  items', 'Array'],
                ['+   2', '…'],
              ],
              tooltipText: 'App',
              track: 'Components ⚛',
            },
          },
          end: 31,
          start: 21,
        },
      ],
    ]);
  });

  // @gate __DEV__ && enableComponentPerformanceTrack
  it('shows a component whose parents have nothing to do', async () => {
    let setCount;
    function Counter() {
      const [count, _setCount] = React.useState(0);
      setCount = _setCount;
      Scheduler.unstable_advanceTime(10);
      return <b>{count}</b>;
    }
    const Page = React.memo(() => (
      <div>
        <p>
          <Counter />
        </p>
      </div>
    ));
    await act(() => ReactNoop.render(<Page />));
    getConsoleTimestampEntries();
    await act(() => setCount(1));
    expect(
      getConsoleTimestampEntries().filter(([name]) => name.includes('Counter')),
    ).toHaveLength(1);
  });

  // @gate __DEV__ && enableComponentPerformanceTrack
  it('bails out of diffing wide arrays', async () => {
    const App = function App({items}) {
      Scheduler.unstable_advanceTime(10);
      React.useEffect(() => {}, [items]);
    };

    Scheduler.unstable_advanceTime(1);
    const items = Array.from({length: 1000}, (_, i) => i);
    await act(() => {
      ReactNoop.render(<App items={items} />);
    });

    expect(performanceMeasureCalls).toEqual([
      [
        'Mount',
        {
          detail: {
            devtools: {
              color: 'warning',
              properties: null,
              tooltipText: 'Mount',
              track: 'Components ⚛',
            },
          },
          end: 11,
          start: 1,
        },
      ],
    ]);
    performanceMeasureCalls.length = 0;

    Scheduler.unstable_advanceTime(10);
    await act(() => {
      ReactNoop.render(<App items={items.concat('-1')} />);
    });

    expect(performanceMeasureCalls).toEqual([
      [
        '​App',
        {
          detail: {
            devtools: {
              color: 'primary-dark',
              properties: [
                ['Changed Props', ''],
                ['  items', 'Array'],
                [
                  'Previous object has more than 100 properties. React will not attempt to diff objects with too many properties.',
                  '',
                ],
                [
                  'Next object has more than 100 properties. React will not attempt to diff objects with too many properties.',
                  '',
                ],
              ],
              tooltipText: 'App',
              track: 'Components ⚛',
            },
          },
          end: 31,
          start: 21,
        },
      ],
    ]);
  });

  // @gate __DEV__ && enableComponentPerformanceTrack
  it('does not show all properties of wide objects', async () => {
    const App = function App({items}) {
      Scheduler.unstable_advanceTime(10);
      React.useEffect(() => {}, [items]);
    };

    Scheduler.unstable_advanceTime(1);
    await act(() => {
      ReactNoop.render(<App data={{buffer: null}} />);
    });

    expect(performanceMeasureCalls).toEqual([
      [
        'Mount',
        {
          detail: {
            devtools: {
              color: 'warning',
              properties: null,
              tooltipText: 'Mount',
              track: 'Components ⚛',
            },
          },
          end: 11,
          start: 1,
        },
      ],
    ]);
    performanceMeasureCalls.length = 0;

    Scheduler.unstable_advanceTime(10);

    const bigData = new Uint8Array(1000);
    await act(() => {
      ReactNoop.render(<App data={{buffer: bigData}} />);
    });

    expect(performanceMeasureCalls).toEqual([
      [
        '​App',
        {
          detail: {
            devtools: {
              color: 'primary-dark',
              properties: [
                ['Changed Props', ''],
                ['  data', ''],
                ['-   buffer', 'null'],
                ['+   buffer', 'Uint8Array(1000)'],
              ],
              tooltipText: 'App',
              track: 'Components ⚛',
            },
          },
          end: 31,
          start: 21,
        },
      ],
    ]);
  });

  // @gate __DEV__ && enableComponentPerformanceTrack
  it('shows the type and length of typed arrays instead of enumerating them', async () => {
    const App = function App({buffer}) {
      Scheduler.unstable_advanceTime(10);
      React.useEffect(() => {}, [buffer]);
    };

    Scheduler.unstable_advanceTime(1);
    await act(() => {
      ReactNoop.render(<App buffer={new Uint8Array(0)} />);
    });

    expect(performanceMeasureCalls).toEqual([
      [
        'Mount',
        {
          detail: {
            devtools: {
              color: 'warning',
              properties: null,
              tooltipText: 'Mount',
              track: 'Components ⚛',
            },
          },
          end: 11,
          start: 1,
        },
      ],
    ]);
    performanceMeasureCalls.length = 0;

    Scheduler.unstable_advanceTime(10);

    // A typed array can hold millions of elements. React must not enumerate
    // them element-by-element, which would freeze rendering (issue #36200).
    await act(() => {
      ReactNoop.render(<App buffer={new Float32Array(1000)} />);
    });

    expect(performanceMeasureCalls).toEqual([
      [
        '​App',
        {
          detail: {
            devtools: {
              color: 'primary-dark',
              properties: [
                ['Changed Props', ''],
                ['-\xa0buffer', 'Uint8Array(0)'],
                ['+\xa0buffer', 'Float32Array(1000)'],
              ],
              tooltipText: 'App',
              track: 'Components ⚛',
            },
          },
          end: 31,
          start: 21,
        },
      ],
    ]);
  });

  // @gate __DEV__ && enableComponentPerformanceTrack
  it('includes console.timeStamp spans for Components with no prop changes', async () => {
    function Left({value}) {
      Scheduler.unstable_advanceTime(5000);
    }
    function Right() {
      Scheduler.unstable_advanceTime(10000);
    }

    await act(() => {
      ReactNoop.render(
        <>
          <Left value={1} />
          <Right />
        </>,
      );
    });

    expect(performanceMeasureCalls).toEqual([
      [
        'Mount',
        {
          detail: {
            devtools: {
              color: 'warning',
              properties: null,
              tooltipText: 'Mount',
              track: 'Components ⚛',
            },
          },
          end: 5000,
          start: 0,
        },
      ],
      [
        'Mount',
        {
          detail: {
            devtools: {
              color: 'warning',
              properties: null,
              tooltipText: 'Mount',
              track: 'Components ⚛',
            },
          },
          end: 15000,
          start: 5000,
        },
      ],
    ]);
    performanceMeasureCalls.length = 0;
    getConsoleTimestampEntries();

    Scheduler.unstable_advanceTime(1000);

    await act(() => {
      ReactNoop.render(
        <>
          <Left value={2} />
          <Right />
        </>,
      );
    });

    expect(performanceMeasureCalls).toEqual([
      [
        '​Left',
        {
          detail: {
            devtools: {
              color: 'error',
              properties: [
                ['Changed Props', ''],
                ['- value', '1'],
                ['+ value', '2'],
              ],
              tooltipText: 'Left',
              track: 'Components ⚛',
            },
          },
          end: 21000,
          start: 16000,
        },
      ],
    ]);
    expect(getConsoleTimestampEntries()).toEqual([
      ['Render', 16000, 31000, 'Blocking', 'Scheduler ⚛', 'primary-dark'],
      ['Right', 21000, 31000, 'Components ⚛', undefined, 'error'],
    ]);
    performanceMeasureCalls.length = 0;
  });

  // @gate __DEV__ && enableComponentPerformanceTrack
  it('can handle bigint in arrays', async () => {
    const App = function App({numbers}) {
      Scheduler.unstable_advanceTime(10);
      React.useEffect(() => {}, [numbers]);
    };

    Scheduler.unstable_advanceTime(1);
    await act(() => {
      ReactNoop.render(
        <App
          data={{
            deeply: {
              nested: {
                numbers: [1n],
              },
            },
          }}
        />,
      );
    });

    expect(performanceMeasureCalls).toEqual([
      [
        'Mount',
        {
          detail: {
            devtools: {
              color: 'warning',
              properties: null,
              tooltipText: 'Mount',
              track: 'Components ⚛',
            },
          },
          end: 11,
          start: 1,
        },
      ],
    ]);
    performanceMeasureCalls.length = 0;

    Scheduler.unstable_advanceTime(10);

    await act(() => {
      ReactNoop.render(
        <App
          data={{
            deeply: {
              nested: {
                numbers: [2n],
              },
            },
          }}
        />,
      );
    });

    expect(performanceMeasureCalls).toEqual([
      [
        '​App',
        {
          detail: {
            devtools: {
              color: 'primary-dark',
              properties: [
                ['Changed Props', ''],
                ['  data', ''],
                ['    deeply', ''],
                ['      nested', ''],
                ['-       numbers', 'Array'],
                ['+       numbers', 'Array'],
              ],
              tooltipText: 'App',
              track: 'Components ⚛',
            },
          },
          end: 31,
          start: 21,
        },
      ],
    ]);
  });

  // @gate __DEV__ && enableComponentPerformanceTrack
  it('diffs HTML-like objects', async () => {
    const App = function App({container}) {
      Scheduler.unstable_advanceTime(10);
      React.useEffect(() => {}, [container]);
    };

    class Window {}
    const createOpaqueOriginWindow = () => {
      return new Proxy(new Window(), {
        get(target, prop) {
          if (prop === Symbol.toStringTag) {
            return target[Symbol.toStringTag];
          }
          // Some properties are allowed if JS itself is accessign those e.g.
          // Symbol.toStringTag.
          // Just make sure React isn't accessing arbitrary properties.
          throw new Error(
            `Failed to read named property '${String(prop)}' from Window`,
          );
        },
      });
    };

    class OpaqueOriginHTMLIFrameElement {
      constructor(textContent) {
        this.textContent = textContent;
      }
      contentWindow = createOpaqueOriginWindow();
      nodeType = 1;
      [Symbol.toStringTag] = 'HTMLIFrameElement';
    }

    Scheduler.unstable_advanceTime(1);
    await act(() => {
      ReactNoop.render(
        <App
          container={new OpaqueOriginHTMLIFrameElement('foo')}
          contentWindow={createOpaqueOriginWindow()}
        />,
      );
    });

    expect(performanceMeasureCalls).toEqual([
      [
        'Mount',
        {
          detail: {
            devtools: {
              color: 'warning',
              properties: null,
              tooltipText: 'Mount',
              track: 'Components ⚛',
            },
          },
          end: 11,
          start: 1,
        },
      ],
    ]);
    performanceMeasureCalls.length = 0;

    Scheduler.unstable_advanceTime(10);

    await act(() => {
      ReactNoop.render(
        <App
          container={new OpaqueOriginHTMLIFrameElement('bar')}
          contentWindow={createOpaqueOriginWindow()}
        />,
      );
    });

    expect(performanceMeasureCalls).toEqual([
      [
        '​App',
        {
          detail: {
            devtools: {
              color: 'primary-dark',
              properties: [
                ['Changed Props', ''],
                ['- container', 'HTMLIFrameElement'],
                ['-   contentWindow', 'Window'],
                ['-   nodeType', '1'],
                ['-   textContent', '"foo"'],
                ['+ container', 'HTMLIFrameElement'],
                ['+   contentWindow', 'Window'],
                ['+   nodeType', '1'],
                ['+   textContent', '"bar"'],
                [
                  '  contentWindow',
                  'Referentially unequal but deeply equal objects. Consider memoization.',
                ],
              ],
              tooltipText: 'App',
              track: 'Components ⚛',
            },
          },
          end: 31,
          start: 21,
        },
      ],
    ]);
  });

  // @gate __DEV__ && enableComponentPerformanceTrack
  it('measures a component that is before an unchanged one if their order changes', async () => {
    const Row = React.memo(function Row({name, value}) {
      Scheduler.unstable_advanceTime(10);
      return name + value;
    });
    function List({order, value}) {
      return order.map(name => (
        <Row key={name} name={name} value={name === 'A' ? value : 0} />
      ));
    }
    Scheduler.unstable_advanceTime(1);
    await act(() =>
      ReactNoop.render(<List order={['A', 'B', 'C']} value={1} />),
    );
    performanceMeasureCalls.length = 0;
    // Only A renders. B is after it, and doesn't have to.
    await act(() =>
      ReactNoop.render(<List order={['C', 'A', 'B']} value={2} />),
    );
    expect(ReactNoop).toMatchRenderedOutput('C0A2B0');
    const rows = performanceMeasureCalls.filter(([name]) =>
      name.endsWith('Row'),
    );
    // A browser throws if a time is negative, and React can't continue after that.
    expect(rows.map(([, {start, end}]) => [start, end])).toEqual([[31, 41]]);
  });

  // Regression test for https://github.com/react/react/issues/35126
  // @gate __DEV__ && enableComponentPerformanceTrack
  it('does not call getters in props', async () => {
    const calls = [];
    function defineGetter(object, name) {
      Object.defineProperty(object, name, {
        enumerable: true,
        get() {
          calls.push(name);
          throw new Error('Should not be called');
        },
      });
      return object;
    }
    function createData(value) {
      const prototype = defineGetter({}, 'inherited');
      const data = defineGetter(Object.create(prototype), 'own');
      data.value = value;
      data.proxy = new Proxy(
        {inProxy: value},
        {
          get(target, name) {
            if (name === Symbol.toStringTag) {
              return undefined;
            }
            calls.push(name);
            throw new Error('Should not be called');
          },
        },
      );
      return data;
    }
    const App = function App() {
      Scheduler.unstable_advanceTime(10);
    };
    async function getChangedProps(element) {
      performanceMeasureCalls.length = 0;
      Scheduler.unstable_advanceTime(10);
      await act(() => ReactNoop.render(element));
      return performanceMeasureCalls[0][1].detail.devtools.properties;
    }

    Scheduler.unstable_advanceTime(1);
    await act(() => {
      ReactNoop.render(<App data={createData(1)} other={null} />);
    });
    expect(
      await getChangedProps(<App data={createData(2)} other={null} />),
    ).toEqual([
      ['Changed Props', ''],
      ['\u2007\xa0data', ''],
      ['-\xa0\xa0\xa0value', '1'],
      ['+\xa0\xa0\xa0value', '2'],
      ['\u2007\xa0\xa0\xa0proxy', ''],
      ['-\xa0\xa0\xa0\xa0\xa0inProxy', '1'],
      ['+\xa0\xa0\xa0\xa0\xa0inProxy', '2'],
    ]);
    expect(
      await getChangedProps(<App data={null} other={createData(3)} />),
    ).toEqual([
      ['Changed Props', ''],
      ['-\xa0data', ''],
      ['-\xa0\xa0\xa0own', '\u2026'],
      ['-\xa0\xa0\xa0value', '2'],
      ['-\xa0\xa0\xa0proxy', ''],
      ['-\xa0\xa0\xa0\xa0\xa0inProxy', '2'],
      ['+\xa0data', 'null'],
      ['-\xa0other', 'null'],
      ['+\xa0other', ''],
      ['+\xa0\xa0\xa0own', '\u2026'],
      ['+\xa0\xa0\xa0value', '3'],
      ['+\xa0\xa0\xa0proxy', ''],
      ['+\xa0\xa0\xa0\xa0\xa0inProxy', '3'],
    ]);
    expect(calls).toEqual([]);
  });
});

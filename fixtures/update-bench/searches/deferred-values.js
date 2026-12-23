'use strict';

// Deferred values, with and without an initial one, in everything that can be shown, hidden,
// or wait. React shows the previous or initial value first, and renders the real one after
// that. If it forgets that second render, the page keeps the wrong value, and nothing else
// looks wrong. So this knows what has to be there once all data has arrived: only real values.
// The data of the other values may never arrive.
//
// Most components also read a context, because that leaves a lane on them too. A third of the
// apps only load, and it looks at all of them before the last update: an update brings back
// what was lost.
//
// It hardly notices if React doesn't render the real value behind a fallback that never goes
// away: only 16 of 3,000 apps do. ReactDOMRenderBehindFallback-test.js is what checks that.
//
// Two components also defer the same value, and one of them another one too. React may render
// deferred values one after the other, but these two have to change in the same commit. In about
// 1 of 3,000 apps of this search they don't, with React today too, so look there first if a new
// seed finds one. Apps that are made to provoke it do that far more often.

const ORDERS = ['forwards', 'backwards', 'together', 'independent'];
const KINDS = ['boundary', 'boundary', 'list', 'activity', 'toggle', 'element'];

module.exports = {
  description: 'deferred values that never become the real ones',
  count: 3000,
  async run(page, random) {
    const {React} = page;
    const {createElement: h, Suspense} = React;
    const SuspenseList = React.SuspenseList || React.unstable_SuspenseList;

    const SharedContext = React.createContext(0);
    const OtherContext = React.createContext(0);
    let nextId = 0;
    let hasList = false;
    let nodesLeft = 3 + random(8);
    const setters = new Map();
    // What each component has to show in the end, and what's shown or hidden.
    const values = new Map();
    const isOn = new Map();
    const withOwnState = new Set();
    // Which of them wait for the data of each value, or for other data.
    const waitingValues = [];
    const otherNames = [];

    // Every third app only loads: its data arrives in parts, and nothing else happens. An
    // update renders everything again, and that brings back what was lost.
    const onlyLoads = random(3) === 0;

    function createNode(depth) {
      nodesLeft--;
      const id = nextId++;
      if (nodesLeft < 0 || depth > 4 || random(3) === 0) {
        values.set(id, 0);
        const hasOwnState = random(2) === 0;
        if (hasOwnState) {
          withOwnState.add(id);
        }
        const hasInitial = random(onlyLoads ? 4 : 2) > 0;
        const waits = [null, 'use', 'throw'][onlyLoads ? 0 : random(3)];
        if (waits !== null) {
          waitingValues.push(id);
          if (hasInitial) {
            otherNames.push(`${id}: initial`);
          }
        }
        // How many contexts it reads. A context that changes also leaves a lane on it.
        const contexts = onlyLoads ? 1 + random(2) : random(3);
        // With a state of its own, only this component updates, without what's around it.
        return {kind: 'deferred', id, hasInitial, hasOwnState, waits, contexts};
      }
      const kind = KINDS[random(KINDS.length)];
      isOn.set(id, random(3) > 0);
      const order = ORDERS[random(ORDERS.length)];
      // Something else in it that waits.
      const waits =
        random(onlyLoads ? 2 : 3) === 0 ? ['use', 'throw'][random(2)] : null;
      const waitsFirst = random(2) === 0;
      if (waits !== null) {
        otherNames.push(`data of ${id}`);
      }
      if (kind === 'list') {
        hasList = true;
      }
      return {
        kind: kind === 'list' && !SuspenseList ? 'boundary' : kind,
        id,
        order,
        waits,
        waitsFirst,
        children: Array.from({length: 1 + random(3)}, () =>
          createNode(depth + 1)
        ),
      };
    }

    const resolved = new Set();
    function read(name, waits) {
      const promise = page.load(name);
      promise.then(() => resolved.add(name));
      if (waits === 'use') {
        React.use(promise);
      } else if (!resolved.has(name)) {
        throw promise;
      }
    }
    function Waits({id, how}) {
      read(`data of ${id}`, how);
      return null;
    }
    function Deferred({
      node: {id, hasInitial, hasOwnState, waits, contexts},
      value,
    }) {
      if (contexts > 0) {
        React.useContext(SharedContext);
      }
      if (contexts > 1) {
        React.useContext(OtherContext);
      }
      const [ownValue, setOwnValue] = React.useState(value);
      const realValue = hasOwnState ? ownValue : value;
      const shown = hasInitial
        ? React.useDeferredValue(realValue, 'initial')
        : React.useDeferredValue(realValue);
      React.useLayoutEffect(() => {
        if (hasOwnState) {
          setters.set(id, setOwnValue);
          return () => setters.delete(id);
        }
      }, [id, hasOwnState]);
      if (waits !== null) {
        read(`${id}: ${shown}`, waits);
      }
      return h('b', {'data-id': id, 'data-real': realValue}, String(shown));
    }

    function render(node) {
      const {kind, id} = node;
      if (kind === 'deferred') {
        return h(Deferred, {key: id, node, value: values.get(id)});
      }
      const children = node.children.map(render);
      if (node.waits !== null) {
        const other = h(Waits, {key: 'waits', id, how: node.waits});
        children.splice(node.waitsFirst ? 0 : children.length, 0, other);
      }
      const isShown = isOn.get(id);
      switch (kind) {
        case 'boundary':
          return h(Suspense, {key: id, fallback: 'Loading'}, children);
        case 'list':
          return h(SuspenseList, {key: id, revealOrder: node.order}, children);
        case 'activity':
          return h(
            React.Activity || 'div',
            {key: id, mode: isShown ? 'visible' : 'hidden'},
            children
          );
        case 'toggle':
          return isShown
            ? h(Suspense, {key: id, fallback: 'Loading'}, children)
            : null;
        default:
          return h('div', {key: id}, children);
      }
    }

    let shared = 0;
    let other = 0;
    const sharedWaits = [null, 'one', 'two'][random(3)];
    const readShared = (name, value) => {
      if (name === sharedWaits && value > 0) {
        read(`shared ${value}`, 'use');
      }
      return value;
    };
    const elements = new Set();
    // Called after each commit that changed one of them, also if it's replaced right away.
    const checkShared = () => {
      const [one, two] = Array.from(elements, element => element.textContent);
      if (elements.size === 2 && one !== two) {
        page.fail(`one value is shown as ${one} and as ${two}`);
      }
    };
    const addElement = element => {
      elements.add(element);
      return () => elements.delete(element);
    };
    const One = React.memo(() => {
      const value = React.useDeferredValue(React.useContext(SharedContext));
      const otherValue = React.useDeferredValue(React.useContext(OtherContext));
      React.useLayoutEffect(checkShared, [value, otherValue]);
      return h('u', {ref: addElement}, readShared('one', value));
    });
    const Two = React.memo(() => {
      const value = React.useDeferredValue(React.useContext(SharedContext));
      React.useLayoutEffect(checkShared, [value]);
      return h('u', {ref: addElement}, readShared('two', value));
    });
    const sharedContent = h(
      Suspense,
      {fallback: 'Loading'},
      h(One, null),
      h(Two, null)
    );

    if (onlyLoads) {
      otherNames.push('data of page');
    }
    const tree = [createNode(0), createNode(0)];
    const {container, render: renderRoot} = page.createRoot();
    const update = () =>
      renderRoot(
        h(
          SharedContext,
          {value: shared},
          // It would load at another time than the rest.
          onlyLoads ? null : h(OtherContext, {value: other}, sharedContent),
          h(
            Suspense,
            {fallback: 'Loading'},
            onlyLoads ? h(Waits, {id: 'page', how: 'use'}) : null,
            tree.map(render)
          )
        )
      );
    const priorities = ['urgent', 'default', 'transition'];
    page.update(priorities[random(3)], update);
    page.step('mount');
    if (onlyLoads && random(2) === 0) {
      // The page comes first, and then what's in it.
      await page.settle();
      page.resolveName('data of page');
      await page.settle();
      page.step('the page arrives');
    }

    // In every other app, only the data of real values arrives. What an old or initial value
    // needs never does, and the page has to become right without it.
    // Not in a list. Those can keep a fallback then, with React today too.
    const onlyRealData = !hasList && random(2) === 0;
    const pickName = () => {
      const kind = random(3);
      if (kind === 0 && waitingValues.length > 0) {
        const id = waitingValues[random(waitingValues.length)];
        const value = values.get(id);
        return `${id}: ${onlyRealData ? value : random(value + 1)}`;
      }
      if (kind === 1 && otherNames.length > 0) {
        const name = otherNames[random(otherNames.length)];
        if (!onlyRealData || !name.endsWith('initial')) {
          return name;
        }
      }
      return `shared ${onlyRealData ? shared : 1 + random(shared + 1)}`;
    };
    const ids = Array.from(values.keys());
    const switches = Array.from(isOn.keys());
    for (let i = 6 + random(12); i > 0; i--) {
      const kind = onlyLoads ? 5 + random(3) : random(10);
      const priority = priorities[random(3)];
      let description;
      if (kind < 3) {
        const id = ids[random(ids.length)];
        const value = values.get(id) + 1;
        values.set(id, value);
        const setOwnValue = setters.get(id);
        page.update(priority, () => {
          if (setOwnValue !== undefined) {
            setOwnValue(value);
          }
          if (setOwnValue === undefined || random(2) === 0) {
            update();
          }
        });
        description = `${priority}: ${id} gets ${value}`;
      } else if (kind < 5 && switches.length > 0) {
        const id = switches[random(switches.length)];
        isOn.set(id, !isOn.get(id));
        page.update(priority, update);
        description = `${priority}: switch ${id}`;
      } else if (kind < 7) {
        page.resolveName(
          onlyLoads && otherNames.length > 0 && random(2) === 0
            ? otherNames[random(otherNames.length)]
            : pickName()
        );
        description = 'some data arrives';
      } else if (kind === 8) {
        const urgent = priorities[random(2)];
        shared++;
        page.update(urgent, update);
        description = `${urgent}: the shared value gets ${shared}`;
      } else if (kind === 9) {
        const urgent = priorities[random(2)];
        other++;
        page.update(urgent, update);
        description = `${urgent}: the other value gets ${other}`;
      } else {
        const time = [50, 400][random(2)];
        page.letTimePass(time);
        description = `${time} ms later`;
      }
      if (onlyLoads && random(2) === 0) {
        await page.settle();
      } else if (random(3) > 0) {
        await page.tasks();
      }
      page.step(description);
    }

    const letDataArrive = async () => {
      // What's shown last can need more data.
      for (let i = 0; i < 8; i++) {
        if (onlyRealData) {
          values.forEach((value, id) => page.resolveName(`${id}: ${value}`));
          switches.forEach(id => page.resolveName(`data of ${id}`));
          page.resolveName('data of page');
          page.resolveName(`shared ${shared}`);
        } else {
          page.resolve();
        }
        await page.settle();
      }
    };
    await letDataArrive();
    page.step(
      onlyRealData ? 'the real data has arrived' : 'everything has arrived'
    );
    // The next update can bring back a value that was lost, so this looks before that.
    container.querySelectorAll('b').forEach(({dataset, textContent}) => {
      if (textContent !== dataset.real) {
        page.fail(`${dataset.id} keeps ${textContent}, not ${dataset.real}`);
      }
    });
    // Something that waited has a state from when it mounted.
    page.update('default', () => {
      setters.forEach((setOwnValue, id) => setOwnValue(values.get(id)));
      update();
    });
    await letDataArrive();
    page.step('the last update');
    container.querySelectorAll('b').forEach(element => {
      const id = Number(element.dataset.id);
      if (withOwnState.has(id) && !setters.has(id)) {
        // It's hidden, so its effects are gone, and nothing told it the last value.
        return;
      }
      if (element.textContent !== String(values.get(id))) {
        page.fail(`${id} shows ${element.textContent}, not ${values.get(id)}`);
      }
    });
    if (container.textContent.includes('Loading')) {
      page.fail('a fallback is left');
    }
  },
};

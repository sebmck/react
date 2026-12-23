// A search field whose list follows with useDeferredValue, like in React's docs. See
// search-field.js and check-shapes.js.

import {
  Activity,
  createContext,
  memo,
  useContext,
  useDeferredValue,
  useState,
} from 'react';
import {createRoot} from 'react-dom/client';

const WORDS = ['invoice', 'order', 'person', 'city', 'price', 'note', 'report'];
const LETTERS = 'aeiou';

const Row = memo(function Row({item, isMatch}) {
  return (
    <li className={isMatch ? 'match' : 'row'}>
      <b>{item.name}</b> <span title={item.id}>{item.text}</span>
    </li>
  );
});

const isMatch = (item, query) =>
  query !== '' && item.name.includes(query.at(-1));

const Results = memo(function Results({query, items, isFiltered}) {
  const shown = isFiltered ? items.filter(it => isMatch(it, query)) : items;
  return (
    <ul data-query={query}>
      {shown.map(item => (
        <Row key={item.id} item={item} isMatch={isMatch(item, query)} />
      ))}
    </ul>
  );
});

function Search({items, isFiltered}) {
  const [query, setQuery] = useState('');
  return (
    <main>
      <input value={query} onChange={event => setQuery(event.target.value)} />
      <output>{query}</output>
      <Results
        query={useDeferredValue(query)}
        items={items}
        isFiltered={isFiltered}
      />
    </main>
  );
}

const Query = createContext('');
const RowWithContext = memo(function RowWithContext({item}) {
  return <Row item={item} isMatch={isMatch(item, useContext(Query))} />;
});
const ResultsWithContext = memo(function ResultsWithContext({items}) {
  return items.map(item => <RowWithContext key={item.id} item={item} />);
});

// The same, but the rows get the value from a context. Something else appears with each other
// letter, so that not all of it can be updated directly.
function SearchWithContext({items}) {
  const [query, setQuery] = useState('');
  const shown = useDeferredValue(query);
  return (
    <main>
      <input value={query} onChange={event => setQuery(event.target.value)} />
      <output>{query}</output>
      <ul data-query={shown}>
        <Query value={shown}>
          {shown.length % 2 === 1 ? <Activity key="new">new</Activity> : null}
          <ResultsWithContext key="results" items={items} />
        </Query>
      </ul>
    </main>
  );
}

const nextTask = () =>
  new Promise(resolve => {
    const {port1, port2} = new MessageChannel();
    port1.onmessage = () => {
      port1.close();
      resolve();
    };
    port2.postMessage(null);
  });

window.openSearch = async (count, kind) => {
  const items = Array.from({length: count}, (_, id) => ({
    id,
    name: `${WORDS[id % WORDS.length]} ${id}`,
    text: `text ${id * 7}`,
  }));
  createRoot(document.body.appendChild(document.createElement('div'))).render(
    kind === 'context' ? (
      <SearchWithContext items={items} />
    ) : (
      <Search items={items} isFiltered={kind === 'filtered'} />
    )
  );
  while (document.querySelector('ul') === null) {
    await nextTask();
  }
  await new Promise(resolve => setTimeout(resolve, 100));
};

const {set: setValue} = Object.getOwnPropertyDescriptor(
  HTMLInputElement.prototype,
  'value'
);
let typed = 0;
function type() {
  const field = document.querySelector('input');
  // Sometimes it's longer, and sometimes shorter.
  const text = `${'q'.repeat(1 + (typed % 2))}${typed % 9}${LETTERS[++typed % LETTERS.length]}`;
  setValue.call(field, text);
  field.dispatchEvent(new Event('input', {bubbles: true}));
  return text;
}
const isInField = text => document.querySelector('output').textContent === text;
const isInList = text => document.querySelector('ul').dataset.query === text;

// How long each letter takes, and how long until the list has it, too.
window.typeLetters = async count => {
  const letters = [];
  const lists = [];
  for (let i = 0; i < count; i++) {
    const start = performance.now();
    const text = type();
    await null;
    while (!isInField(text)) {
      await nextTask();
    }
    letters.push(performance.now() - start);
    while (!isInList(text)) {
      await nextTask();
    }
    lists.push(performance.now() - start);
    await nextTask();
  }
  return {letters, lists};
};

// The same, but each letter comes after `gap` ms, while the list still renders.
window.interruptLetters = async (count, gap) => {
  const letters = [];
  let interrupted = 0;
  let text = null;
  const begin = performance.now();
  for (let i = 0; i < count; i++) {
    while (performance.now() < begin + i * gap) {
      await nextTask();
    }
    if (text !== null && !isInList(text)) {
      interrupted++;
    }
    const start = performance.now();
    text = type();
    await null;
    while (!isInField(text)) {
      await nextTask();
    }
    letters.push(performance.now() - start);
  }
  const start = performance.now();
  while (!isInList(text)) {
    await nextTask();
  }
  return {letters, lastList: performance.now() - start, interrupted};
};

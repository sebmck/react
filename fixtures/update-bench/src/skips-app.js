// Small apps where one update at the top renders everything below, although most of
// it stays the same. Each has a version that skips what it can by hand, with memo,
// useMemo and useCallback. The difference is the most that React could save.
import {
  createContext,
  memo,
  useCallback,
  useContext,
  useMemo,
  useState,
} from 'react';
import {flushSync} from 'react-dom';
import {createRoot} from 'react-dom/client';

let update;

function Icon({name}) {
  return (
    <svg className="icon" aria-hidden="true">
      <use href={'#' + name} />
    </svg>
  );
}

function Button({children, icon, onClick}) {
  return (
    <button className="button" type="button" onClick={onClick}>
      <Icon name={icon} />
      <span>{children}</span>
    </button>
  );
}

function Cell({children, align}) {
  return <td className={'cell ' + align}>{children}</td>;
}

const people = [];
for (let i = 0; i < 1000; i++) {
  people.push({
    id: i,
    name: 'Person ' + i,
    email: `person${i}@example.com`,
    role: i % 3 === 0 ? 'Admin' : 'Member',
    amount: i * 7,
  });
}

function PersonRow({person, isSelected, onSelect}) {
  return (
    <tr className={isSelected ? 'selected' : 'row'}>
      <Cell align="left">{person.name}</Cell>
      <Cell align="left">{person.email}</Cell>
      <Cell align="left">{person.role}</Cell>
      <Cell align="right">{person.amount}</Cell>
      <Cell align="right">
        <Button icon="open" onClick={() => onSelect(person.id)}>
          Open
        </Button>
      </Cell>
    </tr>
  );
}

const MemoPersonRow = memo(PersonRow);

// Someone types in the filter, and every row still matches.
function TableApp({isMemoized}) {
  const [filter, setFilter] = useState('');
  const [selected, setSelected] = useState(-1);
  update = i => setFilter('person'.slice(0, i % 7));
  const Row = isMemoized ? MemoPersonRow : PersonRow;
  const stableSelect = useCallback(id => setSelected(id), []);
  const visible = people.filter(person =>
    person.name.toLowerCase().includes(filter)
  );
  return (
    <main>
      <input value={filter} onChange={event => setFilter(event.target.value)} />
      <table>
        <tbody>
          {visible.map(person => (
            <Row
              key={person.id}
              person={person}
              isSelected={person.id === selected}
              onSelect={isMemoized ? stableSelect : id => setSelected(id)}
            />
          ))}
        </tbody>
      </table>
    </main>
  );
}

function Card({title, children}) {
  return (
    <section className="card">
      <h2>{title}</h2>
      <div className="body">{children}</div>
    </section>
  );
}

function Tag({children}) {
  return <span className="tag">{children}</span>;
}

function Article({person}) {
  return (
    <Card title={person.name}>
      <p>{person.email}</p>
      <Tag>{person.role}</Tag>
      <Tag>New</Tag>
      <Icon name="star" />
    </Card>
  );
}

function PageContent() {
  return (
    <div>
      {people.map(person => (
        <Article key={person.id} person={person} />
      ))}
    </div>
  );
}

const MemoPageContent = memo(PageContent);

// Someone types in a form that keeps its state at the top of the page.
function FormApp({isMemoized}) {
  const [text, setText] = useState('');
  update = i => setText('text ' + i);
  const Content = isMemoized ? MemoPageContent : PageContent;
  return (
    <main>
      <form>
        <label>
          Comment
          <input value={text} onChange={event => setText(event.target.value)} />
        </label>
        <Button icon="send" onClick={() => setText('')}>
          Send
        </Button>
      </form>
      <Content />
    </main>
  );
}

const ThemeContext = createContext(null);

function ThemedLabel({person}) {
  const {theme} = useContext(ThemeContext);
  return (
    <p className={theme}>
      <b>{person.name}</b>
      <Tag>{person.role}</Tag>
      <Icon name="user" />
    </p>
  );
}

const themedLabels = people.map(person => (
  <ThemedLabel key={person.id} person={person} />
));

// Something else in the provider changes, and its value is a new object with the same
// theme. The children are passed through, so only what reads the context renders.
function ThemeApp({isMemoized}) {
  const [count, setCount] = useState(0);
  const [theme, setTheme] = useState('light');
  update = setCount;
  const stableValue = useMemo(() => ({theme, setTheme}), [theme]);
  return (
    <ThemeContext value={isMemoized ? stableValue : {theme, setTheme}}>
      <output>{count}</output>
      <div>{themedLabels}</div>
    </ThemeContext>
  );
}

const apps = {table: TableApp, form: FormApp, theme: ThemeApp};

window.kinds = Object.keys(apps);
// To find out how much time is the app's own.
window.componentNames = [
  Icon,
  Button,
  Cell,
  PersonRow,
  TableApp,
  Card,
  Tag,
  Article,
  PageContent,
  FormApp,
  ThemedLabel,
  ThemeApp,
].map(component => component.name);

let container;
let updates = 0;

function updateOnce() {
  const next = ++updates;
  const start = performance.now();
  flushSync(() => update(next));
  return performance.now() - start;
}

window.mountApp = (kind, isMemoized) => {
  const App = apps[kind];
  container = document.createElement('div');
  // Layout and painting would be the same for each build.
  container.style.display = 'none';
  document.body.append(container);
  const root = createRoot(container);
  flushSync(() => root.render(<App isMemoized={isMemoized} />));
  for (let i = 0; i < 50; i++) {
    updateOnce();
  }
};

window.measureUpdates = async count => {
  const durations = [];
  for (let i = 0; i < count; i++) {
    durations.push(updateOnce());
    // Passive effects and the garbage collector run between updates.
    await new Promise(resolve => setTimeout(resolve));
  }
  return durations;
};

window.getOutput = () => container.innerHTML;

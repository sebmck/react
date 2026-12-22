// The pages of the realistic app, see realistic-app.js.

import {
  Activity,
  Suspense,
  memo,
  startTransition,
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from 'react';
import {
  Avatar,
  Badge,
  Button,
  Dialog,
  ErrorBoundary,
  Highlight,
  Icon,
  Link,
  Menu,
  RelativeDate,
  Section,
  SelectField,
  TextField,
  Tooltip,
  countRender,
  useData,
  useMountCount,
  useStar,
} from './realistic-components';
import {
  LABELS,
  STATUSES,
  createComment,
  createMany,
  createOrder,
  createPost,
  createTask,
  formatDate,
  formatPrice,
  getSentence,
} from './realistic-data';

export const TASK_COUNT = 36;
export const PRODUCT_COUNT = 1000;
export const ORDER_COUNT = 1000;
export const POSTS_PER_PORTION = 50;
export const WIDGET_COUNT = 100;

// The ordinary page: filters, cards and comments.

const TASK_MENU = ['Open', 'Copy link', 'Assign to me', 'Duplicate', 'Delete'];

function StarButton({id}) {
  countRender('StarButton');
  const [isStarred, toggle] = useStar(id);
  return (
    <Button
      icon="star"
      aria-label="Star"
      aria-pressed={isStarred}
      onClick={toggle}
    />
  );
}

function TaskStep({step, isDone, onToggle}) {
  countRender('TaskStep');
  return (
    <li>
      <label>
        <input
          type="checkbox"
          checked={isDone}
          onChange={() => onToggle(step.id)}
        />
        <span>{step.text}</span>
      </label>
    </li>
  );
}

function toggleInSet(set, value) {
  const result = new Set(set);
  if (!result.delete(value)) {
    result.add(value);
  }
  return result;
}

const TaskCard = memo(function TaskCard({task, query, onEdit}) {
  countRender('TaskCard');
  const [doneSteps, toggleStep] = useReducer(
    toggleInSet,
    null,
    () => new Set()
  );
  const [isExpanded, setIsExpanded] = useState(false);
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const closeMenu = useCallback(() => setIsMenuOpen(false), []);
  const progress = useMemo(
    () => `${doneSteps.size} of ${task.steps.length}`,
    [doneSteps, task]
  );
  return (
    <li className="card" data-task={task.id}>
      <article>
        <header>
          <Link to={`task-${task.number}`}>
            <Highlight text={task.title} query={query} />
          </Link>
          <div className="actions">
            <StarButton id={task.id} />
            <Button
              icon="more"
              aria-label="More"
              aria-haspopup="menu"
              onClick={() => setIsMenuOpen(true)}
            />
            {isMenuOpen && (
              <Menu
                items={TASK_MENU}
                onSelect={closeMenu}
                onClose={closeMenu}
              />
            )}
          </div>
        </header>
        <p>{task.text}</p>
        {isExpanded && <p className="details">{`Task ${task.number}`}</p>}
        <div className="meta">
          <Avatar person={task.person} />
          <Badge kind={task.status}>{task.status}</Badge>
          <Tooltip text={formatDate(task.date)}>
            <RelativeDate date={task.date} />
          </Tooltip>
          <ul className="labels">
            {task.labels.map((label, i) => (
              <li key={i}>
                <Badge kind="label">{label}</Badge>
              </li>
            ))}
          </ul>
        </div>
        <ul className="steps">
          {task.steps.map(step => (
            <TaskStep
              key={step.id}
              step={step}
              isDone={doneSteps.has(step.id)}
              onToggle={toggleStep}
            />
          ))}
        </ul>
        <footer>
          <span className="progress">{progress}</span>
          <Button
            aria-expanded={isExpanded}
            onClick={() => setIsExpanded(!isExpanded)}>
            Details
          </Button>
          <Button onClick={() => onEdit(task)}>Edit</Button>
        </footer>
      </article>
    </li>
  );
});

function EditTaskDialog({task, onClose}) {
  countRender('EditTaskDialog');
  const [values, setValues] = useState({
    title: task.title,
    text: task.text,
    person: task.person.name,
    status: task.status,
    label: task.labels[0],
  });
  const change = name => value => setValues({...values, [name]: value});
  return (
    <Dialog title="Edit task" onClose={onClose}>
      <form
        onSubmit={event => {
          event.preventDefault();
          onClose();
        }}>
        <TextField
          label="Title"
          name="title"
          value={values.title}
          onChange={change('title')}
        />
        <TextField
          label="Text"
          name="text"
          value={values.text}
          onChange={change('text')}
          hint="What has to be done, and why"
        />
        <TextField
          label="Person"
          name="person"
          value={values.person}
          onChange={change('person')}
        />
        <SelectField
          label="Status"
          name="status"
          value={values.status}
          options={STATUSES}
          onChange={change('status')}
        />
        <SelectField
          label="Label"
          name="label"
          value={values.label}
          options={LABELS}
          onChange={change('label')}
        />
        <div className="actions">
          <Button onClick={onClose}>Cancel</Button>
          <Button kind="primary" type="submit">
            Save
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

const Comment = memo(function Comment({comment}) {
  countRender('Comment');
  return (
    <li className="comment">
      <Avatar person={comment.person} />
      <p>{comment.text}</p>
      <RelativeDate date={comment.date} />
    </li>
  );
});

function Comments({id, count}) {
  countRender('Comments');
  useMountCount();
  const comments = useData(`comments-${id}`, () =>
    createMany(createComment, count)
  );
  const [draft, setDraft] = useState('');
  return (
    <>
      <ul className="comments">
        {comments.map(comment => (
          <Comment key={comment.id} comment={comment} />
        ))}
      </ul>
      <form onSubmit={event => event.preventDefault()}>
        <TextField
          label="Your comment"
          name="comment"
          value={draft}
          onChange={setDraft}
        />
        <Button type="submit" disabled={draft === ''}>
          Send
        </Button>
      </form>
    </>
  );
}

function Loading() {
  return <p className="loading">Loading</p>;
}

function TaskBoard({firstTask = 0}) {
  countRender('TaskBoard');
  const [tasks] = useState(() => createMany(createTask, TASK_COUNT, firstTask));
  // What's in the field changes at once, and the list when it's ready.
  const [text, setText] = useState('');
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('all');
  const [isOldestFirst, setIsOldestFirst] = useState(false);
  const [editedTask, setEditedTask] = useState(null);
  const closeDialog = useCallback(() => setEditedTask(null), []);

  const shownTasks = useMemo(() => {
    const lowerCaseQuery = query.toLowerCase();
    const result = tasks.filter(
      task =>
        (status === 'all' || task.status === status) &&
        `${task.title} ${task.text}`.toLowerCase().includes(lowerCaseQuery)
    );
    return isOldestFirst ? result.sort((a, b) => a.date - b.date) : result;
  }, [tasks, query, status, isOldestFirst]);

  return (
    <Section
      title="Tasks"
      actions={<span className="count">{`${shownTasks.length} tasks`}</span>}>
      <form className="filters" onSubmit={event => event.preventDefault()}>
        <TextField
          label="Search"
          name="search"
          value={text}
          onChange={value => {
            setText(value);
            startTransition(() => setQuery(value));
          }}
        />
        <SelectField
          label="Status"
          name="status-filter"
          value={status}
          options={['all', ...STATUSES]}
          onChange={setStatus}
        />
        <label>
          <input
            type="checkbox"
            name="oldest-first"
            checked={isOldestFirst}
            onChange={event => setIsOldestFirst(event.target.checked)}
          />
          <span>Oldest first</span>
        </label>
      </form>
      <ul
        className="cards"
        data-query={query}
        data-status={status}
        data-oldest-first={isOldestFirst}>
        {shownTasks.map(task => (
          <TaskCard
            key={task.id}
            task={task}
            query={query}
            onEdit={setEditedTask}
          />
        ))}
      </ul>
      {editedTask !== null && (
        <EditTaskDialog task={editedTask} onClose={closeDialog} />
      )}
    </Section>
  );
}

function CommentSection({id, count}) {
  return (
    <Section title="Comments">
      <ErrorBoundary>
        <Suspense fallback={<Loading />}>
          <Comments id={id} count={count} />
        </Suspense>
      </ErrorBoundary>
    </Section>
  );
}

function TasksPage() {
  countRender('TasksPage');
  return (
    <>
      <TaskBoard />
      <CommentSection id="tasks" count={12} />
    </>
  );
}

// A list of 1,000 products with a search field.

const Product = memo(function Product({product, query}) {
  countRender('Product');
  return (
    <li className="product" data-product={product.id}>
      <Icon name="page" />
      <Highlight text={product.title} query={query} />
      <Badge kind={product.status}>{product.status}</Badge>
      <StarButton id={product.id} />
    </li>
  );
});

function ProductsPage() {
  countRender('ProductsPage');
  const [products] = useState(() => createMany(createTask, PRODUCT_COUNT));
  const [text, setText] = useState('');
  const [query, setQuery] = useState('');
  const shownProducts = useMemo(
    () =>
      products.filter(({title}) =>
        title.toLowerCase().includes(query.toLowerCase())
      ),
    [products, query]
  );
  return (
    <Section title="Products">
      <TextField
        label="Search"
        name="search"
        value={text}
        onChange={value => {
          setText(value);
          startTransition(() => setQuery(value));
        }}
      />
      <ul className="products" data-query={query}>
        {shownProducts.map(product => (
          <Product key={product.id} product={product} query={query} />
        ))}
      </ul>
    </Section>
  );
}

// A table with 1,000 rows and 10 cells in each.

const COLUMNS = [
  ['number', 'Number'],
  ['person', 'Customer'],
  ['city', 'City'],
  ['status', 'Status'],
  ['items', 'Items'],
  ['price', 'Price'],
  ['date', 'Date'],
];

function getSortValue(order, column) {
  return column === 'person' ? order.person.name : order[column];
}

const OrderRow = memo(function OrderRow({order, isSelected, onSelect}) {
  countRender('OrderRow');
  return (
    <tr data-order={order.number} aria-selected={isSelected}>
      <td>
        <input
          type="checkbox"
          aria-label="Select"
          checked={isSelected}
          onChange={() => onSelect(order.id)}
        />
      </td>
      <td>
        <Link to={`order-${order.number}`}>{order.number}</Link>
      </td>
      <td>
        <Avatar person={order.person} />
      </td>
      <td>{order.city}</td>
      <td>
        <Badge kind={order.status}>{order.status}</Badge>
      </td>
      <td>{order.items}</td>
      <td>{formatPrice(order.price)}</td>
      <td>
        <RelativeDate date={order.date} />
      </td>
      <td>
        <StarButton id={order.id} />
      </td>
      <td>
        <Button icon="more" aria-label="More" />
      </td>
    </tr>
  );
});

function OrdersPage() {
  countRender('OrdersPage');
  const [orders] = useState(() => createMany(createOrder, ORDER_COUNT));
  const [selected, select] = useReducer(toggleInSet, null, () => new Set());
  const [{column, isDescending}, setOrder] = useState({
    column: 'number',
    isDescending: false,
  });
  const [status, setStatus] = useState('all');
  const shownOrders = useMemo(() => {
    const direction = isDescending ? -1 : 1;
    return orders
      .filter(order => status === 'all' || order.status === status)
      .sort((a, b) => {
        const [first, second] = [a, b].map(order =>
          getSortValue(order, column)
        );
        return first < second ? -direction : first > second ? direction : 0;
      });
  }, [orders, column, isDescending, status]);
  return (
    <Section
      title="Orders"
      actions={<span className="count">{`${selected.size} selected`}</span>}>
      <SelectField
        label="Status"
        name="status-filter"
        value={status}
        options={['all', ...STATUSES]}
        onChange={setStatus}
      />
      <table
        className="orders"
        data-column={column}
        data-descending={isDescending}
        data-status={status}>
        <thead>
          <tr>
            <th />
            {COLUMNS.map(([id, label]) => (
              <th key={id}>
                <Button
                  data-sort={id}
                  onClick={() =>
                    setOrder({
                      column: id,
                      isDescending: id === column && !isDescending,
                    })
                  }>
                  {label}
                </Button>
              </th>
            ))}
            <th />
            <th />
          </tr>
        </thead>
        <tbody>
          {shownOrders.map(order => (
            <OrderRow
              key={order.id}
              order={order}
              isSelected={selected.has(order.id)}
              onSelect={select}
            />
          ))}
        </tbody>
      </table>
    </Section>
  );
}

// A feed that grows in portions.

const Post = memo(function Post({post}) {
  countRender('Post');
  const [isLiked, setIsLiked] = useState(false);
  return (
    <li className="post" data-post={post.id}>
      <article>
        <header>
          <Avatar person={post.person} />
          <RelativeDate date={post.date} />
        </header>
        <p>{post.text}</p>
        <div className="picture" />
        <footer>
          <Button
            icon="star"
            aria-pressed={isLiked}
            onClick={() => setIsLiked(!isLiked)}>
            {post.likes + (isLiked ? 1 : 0)}
          </Button>
          <span className="comment-count">{`${post.comments} comments`}</span>
        </footer>
      </article>
    </li>
  );
});

function FeedPage() {
  countRender('FeedPage');
  const [posts, setPosts] = useState(() =>
    createMany(createPost, POSTS_PER_PORTION)
  );
  return (
    <Section title="News">
      <ul className="posts">
        {posts.map(post => (
          <Post key={post.id} post={post} />
        ))}
      </ul>
      <Button
        data-action="load-more"
        onClick={() =>
          setPosts([
            ...posts,
            ...createMany(createPost, POSTS_PER_PORTION, posts.length),
          ])
        }>
        More
      </Button>
    </Section>
  );
}

// Two tabs. The one that isn't shown stays in an Activity, once it was open.

const TABS = ['tasks', 'archive'];

function TabsPage() {
  countRender('TabsPage');
  const [tab, setTab] = useState(TABS[0]);
  const [visited, setVisited] = useState([TABS[0]]);
  const open = id => {
    setTab(id);
    if (!visited.includes(id)) {
      setVisited([...visited, id]);
    }
  };
  return (
    <>
      <div role="tablist">
        {TABS.map(id => (
          <Button
            key={id}
            role="tab"
            data-tab={id}
            aria-selected={id === tab}
            onClick={() => open(id)}>
            {id}
          </Button>
        ))}
      </div>
      {visited.map(id => (
        <Activity key={id} mode={id === tab ? 'visible' : 'hidden'}>
          <div role="tabpanel" data-panel={id}>
            <TaskBoard firstTask={id === 'archive' ? TASK_COUNT : 0} />
          </div>
        </Activity>
      ))}
    </>
  );
}

// Many small parts that each wait for their own data.

function Widget({id, page}) {
  countRender('Widget');
  useMountCount();
  const {comments, total} = useData(`${page}-widget-${id}`, () => ({
    comments: createMany(createComment, 3, id * 3),
    total: (id * 7919) % 1000,
  }));
  return (
    <div className="widget" data-widget={id}>
      <strong>{total}</strong>
      <ul>
        {comments.map(comment => (
          <Comment key={comment.id} comment={comment} />
        ))}
      </ul>
    </div>
  );
}

function Widgets({count, page}) {
  return (
    <div className="widgets">
      {createMany(id => id, count).map(id => (
        <section key={id}>
          <h3>{`Part ${id + 1}`}</h3>
          <Suspense fallback={<Loading />}>
            <Widget id={id} page={page} />
          </Suspense>
        </section>
      ))}
    </div>
  );
}

function DashboardPage() {
  countRender('DashboardPage');
  return (
    <Section title="Dashboard">
      <Widgets count={WIDGET_COUNT} page="dashboard" />
    </Section>
  );
}

// 20 more pages, to go from one to the next. Each has its own components, like in
// an app where every page is another file. They're of five kinds and all sizes.

function createListPage(name, size) {
  const Row = memo(function Row({task}) {
    countRender(`${name} row`);
    const [isSelected, setIsSelected] = useState(false);
    return (
      <li>
        <input
          type="checkbox"
          checked={isSelected}
          onChange={() => setIsSelected(!isSelected)}
        />
        <Link to={`task-${task.number}`}>{task.title}</Link>
        <Avatar person={task.person} />
        <Badge kind={task.status}>{task.status}</Badge>
        <RelativeDate date={task.date} />
      </li>
    );
  });
  return function ListPage() {
    const [tasks] = useState(() => createMany(createTask, size * 25));
    const [text, setText] = useState('');
    const shownTasks = useMemo(
      () => tasks.filter(task => task.title.includes(text)),
      [tasks, text]
    );
    return (
      <Section title={name}>
        <TextField
          label="Search"
          name="search"
          value={text}
          onChange={setText}
        />
        <ul>
          {shownTasks.map(task => (
            <Row key={task.id} task={task} />
          ))}
        </ul>
      </Section>
    );
  };
}

function createFormPage(name, size) {
  function FormSection({number}) {
    countRender(`${name} form`);
    const [values, setValues] = useState({name: '', city: '', status: 'open'});
    const [isSaved, setIsSaved] = useState(true);
    const change = field => value => {
      setValues({...values, [field]: value});
      setIsSaved(false);
    };
    return (
      <form onSubmit={event => event.preventDefault()}>
        <h3>{`Part ${number + 1}`}</h3>
        <TextField label="Name" value={values.name} onChange={change('name')} />
        <TextField
          label="City"
          value={values.city}
          onChange={change('city')}
          hint={getSentence(number)}
        />
        <SelectField
          label="Status"
          value={values.status}
          options={STATUSES}
          onChange={change('status')}
        />
        <Button type="submit" disabled={isSaved}>
          Save
        </Button>
      </form>
    );
  }
  return function FormPage() {
    return (
      <Section title={name}>
        {createMany(number => number, size * 6).map(number => (
          <FormSection key={number} number={number} />
        ))}
      </Section>
    );
  };
}

function createDetailPage(name, size) {
  return function DetailPage() {
    countRender(`${name} detail`);
    const [task] = useState(() => createTask(size));
    const heading = useRef(null);
    useEffect(() => heading.current.setAttribute('tabindex', '-1'), []);
    return (
      <>
        <article>
          <h2 ref={heading}>{task.title}</h2>
          <Avatar person={task.person} />
          <p>{task.text}</p>
          <StarButton id={task.id} />
        </article>
        <CommentSection id={name} count={size * 20} />
      </>
    );
  };
}

function createWidgetsPage(name, size) {
  return function WidgetsPage() {
    countRender(`${name} widgets`);
    return (
      <Section title={name}>
        <Widgets count={size * 6} page={name} />
      </Section>
    );
  };
}

// Mostly text, so nearly all of it is plain elements.
function createTextPage(name, size) {
  return function TextPage() {
    countRender(`${name} text`);
    return (
      <article>
        <h2>{name}</h2>
        {createMany(number => number, size * 10).map(number => (
          <section key={number} id={`${name}-${number}`}>
            <h3>{`Chapter ${number + 1}`}</h3>
            <p>
              {getSentence(number)}
              <em>{getSentence(number + 1)}</em>
            </p>
            <ul>
              <li>{getSentence(number + 2)}</li>
              <li>
                <code>{`example(${number})`}</code>
              </li>
            </ul>
          </section>
        ))}
      </article>
    );
  };
}

const PAGE_KINDS = [
  createListPage,
  createFormPage,
  createDetailPage,
  createWidgetsPage,
  createTextPage,
];

export const OTHER_PAGES = Array.from({length: 20}, (_, i) => `page-${i + 1}`);

export const PAGES = {
  tasks: TasksPage,
  products: ProductsPage,
  orders: OrdersPage,
  feed: FeedPage,
  tabs: TabsPage,
  dashboard: DashboardPage,
  ...Object.fromEntries(
    OTHER_PAGES.map((name, i) => [
      name,
      PAGE_KINDS[i % PAGE_KINDS.length](name, 1 + ((i * 3) % 4)),
    ])
  ),
};

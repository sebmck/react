// A page with antd: a menu, some numbers, and a table, a form or cards.
import {
  Avatar,
  Button,
  Card,
  Checkbox,
  Col,
  ConfigProvider,
  Form,
  Input,
  Layout,
  List,
  Menu,
  Row,
  Select,
  Space,
  Statistic,
  Switch,
  Table,
  Tag,
  Tooltip,
  theme,
} from 'antd';
import {useState} from 'react';
import {createRoot} from 'react-dom/client';
import {defineApp, find, type, waitFor} from './define-app';

const cities = ['Rome', 'Oslo', 'Lima'];
const people = Array.from({length: 60}, (_, i) => ({
  key: i,
  name: `Person ${i}`,
  city: cities[i % 3],
  age: 20 + i,
  tags: ['new', 'admin'].slice(i % 2),
}));

function People({query}) {
  const [selected, setSelected] = useState([]);
  const columns = [
    {
      title: 'Name',
      dataIndex: 'name',
      sorter: (a, b) => a.name.localeCompare(b.name),
      render: name => <a>{name}</a>,
    },
    {title: 'City', dataIndex: 'city'},
    {title: 'Age', dataIndex: 'age', sorter: (a, b) => a.age - b.age},
    {
      title: 'Tags',
      dataIndex: 'tags',
      render: tags =>
        tags.map(tag => (
          <Tag key={tag} color="blue">
            {tag}
          </Tag>
        )),
    },
    {
      title: '',
      render: () => (
        <Space>
          <Button size="small">Edit</Button>
          <Tooltip title="Remove">
            <Button size="small" danger>
              Remove
            </Button>
          </Tooltip>
        </Space>
      ),
    },
  ];
  return (
    <Table
      pagination={{pageSize: 30}}
      rowSelection={{selectedRowKeys: selected, onChange: setSelected}}
      columns={columns}
      dataSource={people.filter(person => person.name.includes(query))}
    />
  );
}

function PersonForm() {
  return (
    <Form layout="vertical">
      {Array.from({length: 12}, (_, i) => (
        <Form.Item
          key={i}
          name={`field-${i}`}
          label={`Field ${i}`}
          rules={[{max: 5}]}>
          {i % 3 === 0 ? (
            <Select options={[{value: 1, label: 'One'}]} />
          ) : (
            <Input />
          )}
        </Form.Item>
      ))}
      <Checkbox>Agree</Checkbox>
    </Form>
  );
}

function Cards() {
  return (
    <List
      grid={{column: 4}}
      dataSource={people}
      renderItem={person => (
        <List.Item>
          <Card title={person.name} extra={<a>More</a>}>
            <Avatar>{person.city[0]}</Avatar> {person.city}
          </Card>
        </List.Item>
      )}
    />
  );
}

const menuItems = ['people', 'form', 'cards'].map(key => ({key, label: key}));

function App() {
  const [isDark, setIsDark] = useState(false);
  const [page, setPage] = useState('people');
  const [query, setQuery] = useState('');
  return (
    <ConfigProvider
      theme={{
        algorithm: isDark ? theme.darkAlgorithm : theme.defaultAlgorithm,
      }}>
      <Layout>
        <Layout.Sider>
          <Menu
            theme="dark"
            selectedKeys={[page]}
            onClick={event => setPage(event.key)}
            items={menuItems}
          />
        </Layout.Sider>
        <Layout>
          <Layout.Header>
            <Input
              id="query"
              value={query}
              onChange={event => setQuery(event.target.value)}
            />
            <Switch id="dark" checked={isDark} onChange={setIsDark} />
          </Layout.Header>
          <Layout.Content>
            <Row gutter={16}>
              {['Users', 'Orders', 'Income'].map(title => (
                <Col span={8} key={title}>
                  <Card>
                    <Statistic title={title} value={1128} />
                  </Card>
                </Col>
              ))}
            </Row>
            {page === 'people' && <People query={query} />}
            {page === 'form' && <PersonForm />}
            {page === 'cards' && <Cards />}
          </Layout.Content>
        </Layout>
      </Layout>
    </ConfigProvider>
  );
}

defineApp({
  open(container) {
    createRoot(container).render(<App />);
    return waitFor('tbody tr');
  },
  actions: {
    // Every row still matches.
    typing: i => type('#query', i % 2 === 0 ? 'P' : ''),
    'checkbox in a row': () =>
      find('tbody tr:nth-child(5) input[type=checkbox]').click(),
    theme: () => find('#dark').click(),
    navigation: i =>
      find(`li[data-menu-id$="${i % 2 === 0 ? 'cards' : 'people'}"]`).click(),
  },
});

// An admin page with react-admin, which uses MUI.
import fakeDataProvider from 'ra-data-fakerest';
import {
  Admin,
  BooleanField,
  BooleanInput,
  Datagrid,
  Edit,
  EditButton,
  EmailField,
  List,
  NumberField,
  NumberInput,
  Resource,
  SearchInput,
  SelectInput,
  SimpleForm,
  TextField,
  TextInput,
} from 'react-admin';
import {createRoot} from 'react-dom/client';
import {defineApp, find, type, wait, waitFor} from './define-app';

const cities = ['Rome', 'Oslo', 'Lima'];
const choices = cities.map(name => ({id: name, name}));
const people = Array.from({length: 200}, (_, i) => ({
  id: i + 1,
  name: `Person ${i + 1}`,
  email: `person${i + 1}@example.com`,
  admin: i % 3 === 0,
  age: 20 + (i % 50),
  city: cities[i % 3],
}));

const filters = [
  <SearchInput key="q" source="q" alwaysOn />,
  <SelectInput key="city" source="city" choices={choices} />,
];

function PeopleList() {
  return (
    <List filters={filters} perPage={50}>
      <Datagrid>
        <TextField source="id" />
        <TextField source="name" />
        <EmailField source="email" />
        <BooleanField source="admin" />
        <NumberField source="age" />
        <TextField source="city" />
        <EditButton />
      </Datagrid>
    </List>
  );
}

function PersonEdit() {
  return (
    <Edit>
      <SimpleForm>
        <TextInput source="name" />
        <TextInput source="email" />
        <BooleanInput source="admin" />
        <NumberInput source="age" />
        <SelectInput source="city" choices={choices} />
      </SimpleForm>
    </Edit>
  );
}

defineApp({
  open(container) {
    createRoot(container).render(
      <Admin dataProvider={fakeDataProvider({people})}>
        <Resource name="people" list={PeopleList} edit={PersonEdit} />
      </Admin>
    );
    return waitFor('tbody tr');
  },
  actions: {
    async typing(i) {
      type('input[name=q]', i % 2 === 0 ? '19' : '');
      // It waits for a pause in the typing before it asks for other people.
      await waitFor(
        i % 2 === 0
          ? 'tbody tr:nth-child(12):last-child'
          : 'tbody tr:nth-child(50)'
      );
    },
    // One key, and every row still matches it. The list waits until nobody types for half
    // a second.
    async 'typing a letter'(i) {
      type('input[name=q]', i % 2 === 0 ? 'P' : '');
      await wait(700);
    },
    'checkbox in a row': () =>
      find('tbody tr:nth-child(3) input[type=checkbox]').click(),
    'checkbox for all': () => find('thead input[type=checkbox]').click(),
    theme: () => find('[aria-label="Toggle light/dark mode"]').click(),
    async navigation(i) {
      if (i % 2 === 0) {
        find('tbody tr:nth-child(2) a[aria-label="Edit"]').click();
        await waitFor('input[name=email]');
      } else {
        find('a[href="#/people"]').click();
        await waitFor('tbody tr');
      }
    },
  },
});

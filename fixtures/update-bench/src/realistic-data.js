// The data of the realistic app. It's the same every time, on the server too.

const NAMES = [
  ['Ada', 'Moreno'],
  ['Bo', 'Lindqvist'],
  ['Chidi', 'Okafor'],
  ['Dana', 'Petrov'],
  ['Emi', 'Tanaka'],
  ['Farid', 'Haddad'],
  ['Grete', 'Vogel'],
  ['Hugo', 'Silva'],
];
const VERBS = ['Fix', 'Add', 'Remove', 'Review', 'Update', 'Test', 'Plan'];
const THINGS = [
  'the checkout form',
  'an export to CSV',
  'old payment methods',
  'the search results',
  'the password reset',
  'photos in reviews',
  'the shipping prices',
  'invoices for refunds',
  'the welcome email',
];
const SENTENCES = [
  'It works on a phone, but not if the window is narrow.',
  'Three customers wrote to us about this last week.',
  'We should look at how the other pages do it first.',
  'The design is done, and the texts still need a review.',
  'This is easier once the new prices are in place.',
  'Nobody has used it for months, so it can go.',
];
export const LABELS = ['bug', 'design', 'payments', 'mobile', 'texts'];
export const STATUSES = ['open', 'in progress', 'in review', 'done'];

const DAY = 24 * 60 * 60 * 1000;
export const NOW = Date.UTC(2026, 0, 31);

function pick(list, number) {
  return list[number % list.length];
}

export function getSentence(i) {
  return pick(SENTENCES, i);
}

export function createPerson(i) {
  const [first, last] = pick(NAMES, i * 5);
  return {
    id: `person-${i}`,
    name: `${first} ${last}`,
    initials: first[0] + last[0],
  };
}

export function createTask(i) {
  return {
    id: `task-${i}`,
    number: 1000 + i,
    title: `${pick(VERBS, i * 3)} ${pick(THINGS, i * 7 + (i >> 3))}`,
    text: `${getSentence(i)} ${getSentence(i * 5 + 2)}`,
    status: pick(STATUSES, i),
    labels: [pick(LABELS, i), pick(LABELS, i * 3 + 1)],
    person: createPerson(i),
    date: NOW - ((i * 37) % 90) * DAY,
    steps: Array.from({length: 3}, (_, step) => ({
      id: `step-${i}-${step}`,
      text: `${pick(VERBS, i + step)} ${pick(THINGS, i + step * 2)}`,
    })),
  };
}

export function createOrder(i) {
  return {
    id: `order-${i}`,
    // Each number is different, because 10,007 is a prime.
    number: 50000 + ((i * 7919) % 10007),
    person: createPerson(i),
    city: pick(['Lisbon', 'Osaka', 'Lagos', 'Oslo', 'Lima'], i * 3),
    status: pick(STATUSES, i * 5 + 1),
    items: ((i * 31) % 9) + 1,
    price: ((i * 7307) % 50000) / 100 + 5,
    date: NOW - ((i * 53) % 365) * DAY,
  };
}

export function createPost(i) {
  return {
    id: `post-${i}`,
    person: createPerson(i),
    text: `${getSentence(i)} ${getSentence(i + 3)} (${i})`,
    likes: (i * 13) % 97,
    comments: (i * 7) % 23,
    date: NOW - i * (DAY / 24),
  };
}

export function createComment(i) {
  return {
    id: `comment-${i}`,
    person: createPerson(i * 3),
    text: getSentence(i * 5),
    date: NOW - i * (DAY / 8),
  };
}

export function createMany(create, count, start = 0) {
  return Array.from({length: count}, (_, i) => create(start + i));
}

export function formatDate(date) {
  return new Date(date).toISOString().slice(0, 10);
}

export function formatPrice(price) {
  return `$${price.toFixed(2)}`;
}

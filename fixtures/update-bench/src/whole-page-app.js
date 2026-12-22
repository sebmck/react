import {Suspense, lazy, createElement as h} from 'react';

const WORDS =
  'time year people way day man thing woman life child world school state family student group country problem hand part place case week company system program question work government number night point home water room mother area money story fact month lot right study book eye job word business issue side kind head house service friend father power hour game line end member law car city community name'.split(
    ' '
  );

function getText(seed, bytes) {
  let state = seed * 7919 + 1;
  let text = '';
  while (text.length < bytes) {
    state = (state * 48271) % 2147483647;
    text += WORDS[state % WORDS.length] + (state % 11 === 0 ? '. ' : ' ');
  }
  return text;
}

function Text({seed, kb}) {
  const parts = [];
  for (let i = 0; i < kb * 2; i++) {
    parts.push(<p key={i}>{getText(seed * 1000 + i, 500)}</p>);
  }
  return parts;
}

const region = (id, seed, kb) => (
  <section data-region={id}>
    <h2>{id}</h2>
    <Text seed={seed} kb={kb} />
  </section>
);

function later(id, seed, kb) {
  const Content = lazy(async () => ({default: () => region(id, seed, kb)}));
  return (
    <Suspense key={id} fallback={<div data-fallback={id}>Loading {id}</div>}>
      <Content />
    </Suspense>
  );
}

const head = <h1 data-region="header">Header</h1>;
const image = (name, i) => (
  <img
    key={i}
    src={`/images/${name}-${i}-640.jpg`}
    srcSet={[320, 640, 960, 1280]
      .map(width => `/images/${name}-${i}-${width}.jpg ${width}w`)
      .join(', ')}
    sizes="(max-width: 600px) 100vw, 320px"
    width="320"
    height="240"
    alt=""
  />
);
const gallery = (
  <section data-region="gallery">
    {Array.from({length: 24}, (_, i) => (
      <div key={i}>
        {image('product', i)}
        <p>{getText(5000 + i, 200)}</p>
      </div>
    ))}
  </section>
);
const PAGES = {
  // A large script in the head, and one small button. The page in issue 34966.
  'large head': () => ({
    head: <script>{'var data=' + JSON.stringify(getText(1, 22000))}</script>,
    body: [head, later('main', 2, 3)],
  }),
  article: () => ({
    body: [head, later('main', 3, 40), region('footer', 4, 1)],
  }),
  shop: () => ({
    body: [
      head,
      region('product', 5, 6),
      later('reviews', 6, 200),
      later('related', 7, 8),
      region('footer', 8, 1),
    ],
  }),
  // What the browser gets first is the least important.
  'large sidebar first': () => ({
    body: [head, later('sidebar', 9, 200), region('main', 10, 6)],
  }),
  images: () => ({
    body: [head, region('main', 12, 4), gallery],
  }),
  'small page': () => ({body: [head, later('main', 11, 6)]}),
  '40 boundaries': () => ({
    body: [
      head,
      ...Array.from({length: 40}, (_, i) => later('part ' + i, 20 + i, 4)),
    ],
  }),
};

export const names = Object.keys(PAGES);

export function createPage(name) {
  const page = PAGES[name]();
  return h(
    'html',
    null,
    h(
      'head',
      null,
      <title>{name}</title>,
      <style>{'body{margin:8px;font:16px sans-serif}'}</style>,
      page.head
    ),
    h('body', null, ...page.body)
  );
}

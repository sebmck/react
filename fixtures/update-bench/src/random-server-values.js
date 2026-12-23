'use strict';

/**
 * Makes up what a Server Component app sends: elements, components, data, promises,
 * streams, functions and everything else that React can send. It's made from a
 * description, so that what arrives can be compared with the description.
 */

const TEXTS = [
  ...['', 'text', '$', '$1', '$$', '@', '$undefined', '$L1', 'a\nb', '\\"'],
  ...['é ü 漢字 🙂', '\u2028\u2029', '\0', '</script>', '__proto__', '$Ka'],
];

const NUMBERS = [0, -0, 1, -1.5, 1e21, NaN, Infinity, -Infinity];
const BIG_NUMBERS = [0n, -5n, 123456789012345678901234567890n];
const KEYS = ['a', 'b', 'c', '$', '', 'constructor', 'key', 'children', '0'];

const TYPED_ARRAYS = [
  ...[Uint8Array, Int8Array, Uint8ClampedArray, Uint16Array, Int16Array],
  ...[Uint32Array, Int32Array, Float32Array, Float64Array, BigInt64Array],
  ...[BigUint64Array, DataView, ArrayBuffer],
];

const SIMPLE_KINDS = [
  ...['string', 'string', 'string', 'longString', 'number', 'bigint'],
  ...['boolean', 'null', 'undefined', 'date'],
];

const VALUE_KINDS = [
  ...SIMPLE_KINDS,
  ...['array', 'array', 'object', 'object', 'object', 'map', 'set'],
  ...['promise', 'promise', 'promise', 'rejected', 'iterator', 'iterable'],
  ...['asyncIterable', 'asyncIterator', 'textStream', 'byteStream'],
  ...['typedArray', 'typedArray', 'blob', 'formData', 'serverFunction'],
  ...['again', 'again', 'again'],
];

// These only go from the server to the client.
const SERVER_VALUE_KINDS = [
  ...['host', 'host', 'component', 'asyncComponent', 'clientComponent'],
  ...['symbol', 'error', 'clientReference', 'cached'],
];

const NODE_KINDS = [
  ...['host', 'host', 'host', 'component', 'component', 'component'],
  ...['asyncComponent', 'asyncComponent', 'asyncComponent', 'clientComponent'],
  ...['clientComponent', 'fragment', 'array', 'promise', 'lazy', 'suspense'],
  ...['string', 'number', 'null', 'throws', 'rejectsLater', 'again'],
  ...['set', 'deepNodes', 'longString', 'media'],
];

// React preloads what these need, so the client also gets a hint for them.
const MEDIA = [
  ['img', {src: 'a', alt: ''}],
  ['img', {src: 'b', srcSet: 'b 1x, c 2x', sizes: '50vw', alt: 'text'}],
  ['img', {src: 'd', crossOrigin: 'use-credentials', referrerPolicy: 'origin'}],
  ['img', {src: 'e', fetchPriority: 'high', type: 'image/png'}],
  // Nothing for these.
  ['img', {src: 'f', loading: 'lazy'}],
  ['img', {src: 'data:image/png;base64,AA'}],
  ['link', {rel: 'stylesheet', href: 'g', precedence: 'low'}],
  ['link', {rel: 'stylesheet', href: 'h', media: 'print'}],
  ['link', {rel: 'author', href: 'i'}],
];
const HINTS_OF_MEDIA = ['L a', 'L b', 'L d', 'L e', null, null, 'L g', null];

// Those can be there twice, and then have to arrive as one.
const KINDS_WITH_IDENTITY = new Set([
  ...['array', 'object', 'map', 'set', 'promise', 'formData', 'asyncIterable'],
  ...['typedArray'],
  ...['host', 'clientComponent', 'serverFunction'],
]);

function createRandomValue(random, isReply) {
  let lastId = 0;
  let left = 3 + random(random(4) === 0 ? 100 : 25);
  // What's finished, or contains what's made right now, and can be there again.
  const existing = [];
  const kinds = isReply ? VALUE_KINDS : [...VALUE_KINDS, ...SERVER_VALUE_KINDS];

  function createMany(depth, count, create = createValue) {
    return Array.from({length: count}, () => create(depth + 1));
  }

  function createEntries(depth, count) {
    const names = new Set();
    const entries = [];
    for (let i = 0; i < count; i++) {
      const name = KEYS[random(KEYS.length)];
      if (!names.has(name)) {
        names.add(name);
        entries.push([name, createValue(depth + 1)]);
      }
    }
    return entries;
  }

  function createValue(depth) {
    return create(
      depth,
      left < 0 || depth > 8
        ? SIMPLE_KINDS[random(SIMPLE_KINDS.length)]
        : kinds[random(kinds.length)],
      createValue
    );
  }

  // How many iterables contain what's made right now.
  let iterablesAround = 0;

  function createNode(depth) {
    return create(
      depth,
      left < 0 || depth > 8
        ? ['string', 'null', 'number'][random(3)]
        : NODE_KINDS[random(NODE_KINDS.length)],
      createNode
    );
  }

  function create(depth, kind, createSame) {
    left--;
    const isNode = createSame === createNode;
    const count = random(depth < 3 ? 5 : 3);
    const spec = {
      id: 'v' + ++lastId,
      kind,
      isNode,
      variant: random(12),
      children: [],
    };
    if (kind === 'again') {
      const candidates = existing.filter(other => other.isNode === isNode);
      if (candidates.length === 0) {
        spec.kind = 'null';
        return spec;
      }
      return {
        ...spec,
        kind: 'again',
        target: candidates[random(candidates.length)].id,
      };
    }
    // An element can't contain itself, but an object can.
    const canContainItself =
      ['array', 'object'].includes(kind) ||
      // Server Functions don't support it.
      (kind === 'map' && !isReply);
    // React doesn't support it in an iterable of a Server Component.
    const isSupported = isReply || iterablesAround === 0;
    if (canContainItself && isSupported && !isNode) {
      existing.push(spec);
    }
    switch (kind) {
      case 'array':
      case 'set':
      case 'iterator':
      case 'iterable':
      case 'asyncIterable':
      case 'asyncIterator':
      case 'fragment': {
        const isIterable = /iter/i.test(kind);
        iterablesAround += isIterable ? 1 : 0;
        spec.children = createMany(depth, count, createSame);
        if (kind.startsWith('async')) {
          spec.last = createSame(depth + 1);
          spec.fails = random(8) === 0;
        }
        iterablesAround -= isIterable ? 1 : 0;
        break;
      }
      case 'object':
      case 'cached':
        spec.entries = createEntries(depth, count);
        spec.children = spec.entries.map(([, child]) => child);
        break;
      case 'map':
        spec.children = createMany(depth, count * 2, createSame);
        break;
      case 'promise':
      case 'lazy':
        spec.children = [createSame(depth + 1)];
        break;
      case 'host':
      case 'clientComponent':
      case 'suspense':
        spec.entries =
          kind === 'suspense'
            ? []
            : createEntries(depth, random(3)).filter(
                ([name]) => name !== 'children' && name !== 'key'
              );
        spec.nodes = createMany(depth, count, createNode);
        spec.children = [
          ...spec.entries.map(([, child]) => child),
          ...spec.nodes,
        ];
        break;
      case 'component':
      case 'asyncComponent':
        spec.nodes = createMany(depth, 1 + random(2), createNode);
        spec.children = spec.nodes;
        break;
      case 'deepNodes':
        spec.nodes = createMany(depth + 2, 1, createNode);
        spec.children = spec.nodes;
        break;
      case 'serverFunction': {
        // React doesn't support a function that's bound to what contains it. See the
        // cases in ReactFlightFuzz.
        const around = existing.splice(0);
        spec.children = createMany(depth, random(3), createValue);
        existing.unshift(...around);
        break;
      }
      case 'formData':
        spec.children = createMany(depth, count, () =>
          create(
            depth,
            ['string', 'string', 'longString', 'blob'][random(4)],
            createValue
          )
        );
        break;
      default:
        break;
    }
    if (KINDS_WITH_IDENTITY.has(kind) && !existing.includes(spec)) {
      existing.push(spec);
    }
    return spec;
  }

  const root = isReply || random(3) === 0 ? createValue(0) : createNode(0);
  return root;
}

function forEachValue(spec, callback) {
  callback(spec);
  spec.children.forEach(child => forEachValue(child, callback));
  if (spec.last) {
    forEachValue(spec.last, callback);
  }
}

// Not those from an object for all exports. If a promise or an async generator gives one of
// them, JavaScript looks for its `then`, and React says that it can't be awaited.
const getClientReferenceIndex = ({variant}) => variant % 2;

const getMedia = ({variant}) => MEDIA[variant % MEDIA.length];

function getSimpleValue({kind, variant}) {
  switch (kind) {
    case 'string':
      return TEXTS[(variant * 5 + 1) % TEXTS.length];
    case 'longString':
      // From 1024 characters, a text is sent on its own.
      return ['long ', 'é漢🙂', 'x\n$1:'][variant % 3].repeat(
        [100, 210, 400, 3000][variant % 4]
      );
    case 'number':
      return NUMBERS[variant % NUMBERS.length];
    case 'bigint':
      return BIG_NUMBERS[variant % BIG_NUMBERS.length];
    case 'boolean':
      return variant % 2 === 0;
    case 'null':
      return null;
    case 'undefined':
      return undefined;
    case 'date':
      return new Date(1e12 + variant * 1001);
    case 'symbol':
      return Symbol.for(TEXTS[variant]);
    case 'typedArray': {
      const Type = TYPED_ARRAYS[(variant * 7) % TYPED_ARRAYS.length];
      const bytes = new Uint8Array(variant * 8 * (variant > 9 ? 100 : 1));
      bytes.forEach((_, i) => (bytes[i] = (i * 7 + variant) % 256));
      if (Type === ArrayBuffer) {
        return bytes.buffer;
      }
      // Some are only a part of their buffer.
      return variant % 2 === 0 && bytes.length > 16
        ? new Type(bytes.buffer, 8, 8 / (Type.BYTES_PER_ELEMENT || 1))
        : new Type(bytes.buffer);
    }
    case 'blob': {
      const text = 'blob é '.repeat(variant * variant);
      return variant % 2 === 0
        ? new Blob([text], {type: 'text/plain'})
        : new File([text], 'näme.txt', {type: 'image/png'});
    }
    default:
      throw new Error(kind);
  }
}

class ExpectedError extends Error {
  constructor(id) {
    super('error of ' + id);
    this.valueId = id;
  }
}

// Makes the values. `gates` has a promise for everything that comes later, by id.
function createValues(
  root,
  {React, ReactDOM, registerServerReference, client, wait, onHint}
) {
  const values = new Map();
  const specs = new Map();
  forEachValue(root, spec => specs.set(spec.id, spec));
  const {createElement, Fragment} = React;

  function getProps(spec) {
    const props = {};
    for (const [name, child] of spec.entries) {
      props[name] = getValue(child);
    }
    return props;
  }

  function getNodes(spec) {
    return spec.nodes.map(getValue);
  }

  function isLate(spec) {
    return spec.variant % 3 > 0;
  }

  const usedPromises = new Map();
  const getCached = React.cache?.(spec => getProps(spec));

  function Component({spec, passed}) {
    callHooks(spec);
    callHint(spec);
    if (spec.variant === 7) {
      // Like data that some other component has asked for already.
      let promise = usedPromises.get(spec.id);
      if (promise === undefined) {
        promise = wait(spec.id).then(() => spec.id);
        usedPromises.set(spec.id, promise);
      }
      if (React.use(promise) !== spec.id) {
        throw new Error('use returned something else');
      }
    } else if (spec.variant === 9 && React.cacheSignal !== undefined) {
      const signal = React.cacheSignal();
      if (!(signal instanceof AbortSignal) || signal.aborted) {
        throw new Error('The signal of the cache is wrong');
      }
    }
    const nodes = copyNodes(spec, passed ?? getNodes(spec));
    return nodes.length === 1 ? nodes[0] : nodes;
  }

  // They only run once on the server, but components that also run on the client have them.
  function callHooks({id, variant}) {
    if (variant === 0) {
      React.useId();
    } else if (variant === 4) {
      const memoized = React.useMemo(() => id, [id]);
      const callback = React.useCallback(() => memoized, [memoized]);
      React.useDebugValue(memoized);
      if (callback() !== id || React.createRef().current !== null) {
        throw new Error('A hook returned something else');
      }
    }
  }

  // Tells the browser what the page needs before it's there. The client has to get each.
  function callHint({id, variant}) {
    const url = `https://example.com/${id}`;
    const hints = [
      ['D', () => ReactDOM.prefetchDNS(url)],
      ['C', () => ReactDOM.preconnect(url, {crossOrigin: 'anonymous'})],
      ['L', () => ReactDOM.preload(url, {as: 'image', fetchPriority: 'high'})],
      ['m', () => ReactDOM.preloadModule(url)],
      ['X', () => ReactDOM.preinit(url, {as: 'script', nonce: 'nonce'})],
      ['S', () => ReactDOM.preinit(url, {as: 'style', precedence: 'low'})],
      ['M', () => ReactDOM.preinitModule(url)],
    ];
    const hint = hints[variant];
    if (hint !== undefined) {
      hint[1]();
      onHint(`${hint[0]} ${url}`);
    }
  }

  // Many components do something with their children before they return them.
  function copyNodes({variant}, nodes) {
    const {Children, cloneElement, isValidElement} = React;
    if (!nodes.every(isValidElement)) {
      return nodes;
    }
    if (variant === 2 && nodes.length === 1) {
      return [cloneElement(Children.only(nodes[0]), {ref: undefined})];
    }
    if (variant === 5) {
      let count = 0;
      Children.forEach(nodes, () => count++);
      if (Children.count(nodes) !== count) {
        throw new Error('Children counted something else');
      }
      return Children.map(nodes, node => node);
    }
    return variant === 8 ? Children.toArray(nodes) : nodes;
  }

  const MemoComponent = React.memo?.(Component);
  const ForwardRefComponent = React.forwardRef?.(props => Component(props));
  const LazyComponent = React.lazy(async () => {
    await wait('the code of a component');
    return {default: Component};
  });
  const COMPONENTS = [
    ...[Component, Component, Component, MemoComponent],
    ...[ForwardRefComponent, LazyComponent],
  ];

  async function AsyncComponent({spec}) {
    if (isLate(spec)) {
      await wait(spec.id);
    }
    if (spec.variant % 3 === 2) {
      await wait(spec.id + ' again');
    }
    const nodes = getNodes(spec);
    return nodes.length === 1 ? nodes[0] : nodes;
  }

  function Throws({spec}) {
    throw new ExpectedError(spec.id);
  }

  async function RejectsLater({spec}) {
    await wait(spec.id);
    throw new ExpectedError(spec.id);
  }

  function getValue(spec) {
    if (spec.kind === 'again') {
      // If it's gone from a smaller case, there's nothing instead.
      const target = specs.get(spec.target);
      return target === undefined ? null : getValue(target);
    }
    if (values.has(spec.id)) {
      return values.get(spec.id);
    }
    const value = createValue(spec);
    if (!values.has(spec.id)) {
      values.set(spec.id, value);
    }
    return values.get(spec.id);
  }

  function getKey(spec) {
    return spec.variant % 2 === 0 ? spec.id : undefined;
  }

  function createValue(spec) {
    switch (spec.kind) {
      case 'array': {
        const array = [];
        values.set(spec.id, array);
        spec.children.forEach(child => array.push(getValue(child)));
        return array;
      }
      case 'object': {
        const object = {};
        values.set(spec.id, object);
        for (const [name, child] of spec.entries) {
          object[name] = getValue(child);
        }
        return object;
      }
      case 'cached':
        return getCached === undefined ? getProps(spec) : getCached(spec);
      case 'map': {
        const map = new Map();
        values.set(spec.id, map);
        for (let i = 0; i + 1 < spec.children.length; i += 2) {
          map.set(getValue(spec.children[i]), getValue(spec.children[i + 1]));
        }
        return map;
      }
      case 'set':
        return new Set(spec.children.map(getValue));
      case 'promise': {
        let resolve;
        const promise = new Promise(res => (resolve = res));
        values.set(spec.id, promise);
        if (isLate(spec)) {
          wait(spec.id).then(() => resolve(getValue(spec.children[0])));
        } else {
          resolve(getValue(spec.children[0]));
        }
        return promise;
      }
      case 'rejected': {
        const promise = isLate(spec)
          ? wait(spec.id).then(() => {
              throw new ExpectedError(spec.id);
            })
          : Promise.reject(new ExpectedError(spec.id));
        promise.catch(() => {});
        return promise;
      }
      case 'lazy':
        return React.lazy(async () => {
          if (isLate(spec)) {
            await wait(spec.id);
          }
          return {default: getValue(spec.children[0])};
        });
      case 'iterator':
        return spec.children.map(getValue)[Symbol.iterator]();
      case 'iterable': {
        const items = spec.children.map(getValue);
        return {[Symbol.iterator]: () => items[Symbol.iterator]()};
      }
      case 'asyncIterable':
        return {[Symbol.asyncIterator]: () => iterate(spec)};
      case 'asyncIterator':
        return iterate(spec);
      case 'textStream':
        return createStream(spec, undefined, ['a', 'é漢🙂', '$1', '']);
      case 'byteStream':
        return createStream(spec, 'bytes', [
          new Uint8Array([1, 2, 3]),
          new Uint8Array(3000).fill(10),
        ]);
      case 'error':
        return new ExpectedError(spec.id);
      case 'formData': {
        const data = new FormData();
        spec.children.forEach((child, i) => {
          data.append(`field ${i % 3}`, getValue(child));
        });
        return data;
      }
      case 'serverFunction': {
        const args = spec.children.map(getValue);
        const action = registerServerReference(
          (...received) => received,
          'action',
          spec.variant % 2 === 0 ? 'run' : 'other'
        );
        return args.length === 0 ? action : action.bind(null, ...args);
      }
      case 'clientReference':
        return client[getClientReferenceIndex(spec)];
      case 'host':
        return createElement(
          'div',
          {key: getKey(spec), ...getProps(spec)},
          ...getNodes(spec)
        );
      case 'media': {
        const [type, props] = getMedia(spec);
        const hint = HINTS_OF_MEDIA[spec.variant % MEDIA.length];
        if (hint) {
          onHint?.(hint);
        }
        return createElement(type, {key: getKey(spec), ...props});
      }
      case 'clientComponent':
        return createElement(
          client[spec.variant % client.length],
          {key: getKey(spec), ...getProps(spec)},
          ...getNodes(spec)
        );
      case 'suspense':
        return createElement(
          React.Suspense,
          {key: getKey(spec), fallback: 'wait'},
          ...getNodes(spec)
        );
      case 'fragment':
        return createElement(
          Fragment,
          {key: getKey(spec)},
          ...spec.children.map(getValue)
        );
      case 'component':
        // Some create what they return, and others get it.
        return createElement(COMPONENTS[spec.variant % COMPONENTS.length], {
          key: getKey(spec),
          spec,
          passed: spec.variant % 3 === 0 ? getNodes(spec) : undefined,
        });
      case 'asyncComponent':
        return createElement(AsyncComponent, {key: getKey(spec), spec});
      case 'throws':
        return createElement(Throws, {spec});
      case 'rejectsLater':
        // Its code can also be what fails.
        return spec.variant % 3 === 0
          ? createElement(React.lazy(() => RejectsLater({spec})))
          : createElement(RejectsLater, {spec});
      case 'deepNodes': {
        let node = getNodes(spec);
        for (let i = 0; i < [5, 50, 100][spec.variant % 3]; i++) {
          node =
            i % 5 === 0
              ? createElement(Component, {spec, passed: [node]})
              : createElement('p', null, node);
        }
        return node;
      }
      default:
        return getSimpleValue(spec);
    }
  }

  async function* iterate(spec) {
    for (let i = 0; i < spec.children.length; i++) {
      if ((spec.variant + i) % 3 > 0) {
        await wait(`${spec.id} ${i}`);
      }
      yield getValue(spec.children[i]);
    }
    if (spec.fails) {
      throw new ExpectedError(spec.id);
    }
    return getValue(spec.last);
  }

  function createStream(spec, type, chunks) {
    return new ReadableStream({
      type,
      async start(controller) {
        for (let i = 0; i < spec.variant % 5; i++) {
          if ((spec.variant + i) % 2 === 0) {
            await wait(`${spec.id} ${i}`);
          }
          controller.enqueue(
            type === 'bytes'
              ? chunks[i % chunks.length].slice()
              : chunks[i % chunks.length]
          );
        }
        controller.close();
      },
    });
  }

  return getValue(root);
}

module.exports = {
  ExpectedError,
  createRandomValue,
  createValues,
  forEachValue,
  getClientReferenceIndex,
  getMedia,
  getSimpleValue,
};

'use strict';

/**
 * Compares what arrived with the description of what was sent. See
 * random-server-values.js.
 */

const {
  getClientReferenceIndex,
  getMedia,
  getSimpleValue,
} = require('./random-server-values');

const WAITING = Symbol('waiting');
const FRAGMENT = Symbol.for('react.fragment');
const LAZY = Symbol.for('react.lazy');
const ELEMENT = Symbol.for('react.transitional.element');

// Thrown to stop where something never arrives because of an abort.
class Stopped extends Error {}

class ValueChecker {
  // `ticks` waits for a while. `canStop` is whether the rest may be missing.
  constructor(root, {canStop, waitALittle, client, isReply, runAction}) {
    this.specs = new Map();
    this.arrived = new Map();
    this.problems = [];
    this.root = root;
    this.canStop = canStop;
    this.waitALittle = waitALittle;
    this.client = client;
    this.isReply = isReply;
    this.runAction = runAction;
    // Whether everything has arrived.
    this.isDone = () => true;
    this.counts = {values: 0, errors: 0, stopped: 0, again: 0};
    // Loops would never end.
    this.checked = new Set();
    // Waits for all of these at the end, so that one that hangs doesn't hide others.
    this.running = [];
    this.readers = new Map();
    this.collect(root);
  }

  collect(spec) {
    this.specs.set(spec.id, spec);
    spec.children.forEach(child => this.collect(child));
    if (spec.last) {
      this.collect(spec.last);
    }
  }

  fail(path, message) {
    this.problems.push(`${path}: ${message}`);
  }

  async wait(path, promise) {
    // Nothing else is on its way, so what isn't there soon never will be.
    let result = WAITING;
    const settled = Promise.resolve(promise).then(
      value => (result = {value}),
      error => (result = {error})
    );
    for (let i = 0; i < 20 && result === WAITING; ) {
      await Promise.race([settled, this.waitALittle()]);
      i += this.isDone() ? 1 : 0;
    }
    if (result === WAITING) {
      this.fail(path, 'it waits forever');
      throw new Stopped();
    }
    if ('error' in result) {
      const {error} = result;
      const isFromStop =
        error?.digest === 'aborted' ||
        // The files for browsers only have the number.
        /Connection closed|error #412;/.test(error?.message);
      if (isFromStop && this.canStop) {
        this.counts.stopped++;
        throw new Stopped();
      }
    }
    return result;
  }

  // Runs a check on its own.
  run(check) {
    this.running.push(
      check().catch(error => {
        if (!(error instanceof Stopped)) {
          this.problems.push(`the check failed: ${error?.stack || error}`);
        }
      })
    );
  }

  async check(value) {
    // This was awaited already.
    let {root} = this;
    while (!root.isNode && this.resolve(root)?.kind === 'promise') {
      root = this.resolve(root).children[0];
    }
    this.run(() =>
      root.isNode
        ? this.checkNodes([root], value, 'root')
        : this.checkValue(root, value, 'root')
    );
    for (let i = 0; i < this.running.length; i++) {
      await this.running[i];
    }
    return this.problems;
  }

  expectError(spec, result, path) {
    if (!('error' in result)) {
      this.fail(path, `it should have failed`);
      return;
    }
    this.counts.errors++;
    const {error} = result;
    const expected = this.isReply ? /./ : spec.id;
    const actual = this.isReply ? String(error?.message) : error?.digest;
    if (this.isReply ? !expected.test(actual) : actual !== expected) {
      this.fail(path, `the error is ${error?.message} (${error?.digest})`);
    }
  }

  // Whether something in there failed, and that's part of the same row.
  failedInside(spec, error) {
    const inner = this.specs.get(error?.digest);
    return (
      inner !== undefined &&
      (inner === spec ||
        inner === this.resolve(spec) ||
        spec.children.some(child => this.failedInside(child, error)))
    );
  }

  // Returns false if there's nothing more to check.
  checkIdentity(spec, value, path) {
    this.counts.values++;
    if (this.arrived.has(spec.id)) {
      // What an iterable yields is always sent again, wherever else it is.
      const first = this.arrived.get(spec.id);
      if (
        first.value !== value &&
        !path.includes('[') &&
        !first.path.includes('[')
      ) {
        this.fail(path, `it's another ${spec.kind} than before`);
      }
      this.counts.again++;
      return false;
    }
    if (value !== null && typeof value === 'object') {
      this.arrived.set(spec.id, {value, path});
    }
    return true;
  }

  checkType(value, Type, path) {
    if (!(value instanceof Type)) {
      this.fail(path, `it's ${describe(value)} instead of a ${Type.name}`);
      return false;
    }
    return true;
  }

  checkLength(actual, expected, path) {
    if (actual !== expected) {
      this.fail(path, `there are ${actual} instead of ${expected}`);
      return false;
    }
    return true;
  }

  async checkValue(spec, given, path) {
    if (spec.kind === 'again') {
      const target = this.specs.get(spec.target);
      if (target === undefined) {
        return given === null
          ? undefined
          : this.fail(path, `it's ${describe(given)} instead of null`);
      }
      return this.checkValue(target, given, path);
    }
    if (spec.isNode) {
      return this.checkNodes([spec], given, path);
    }
    let value = given;
    if (value?.$$typeof === LAZY && !NODE_LIKE.has(spec.kind)) {
      // What isn't there yet arrives as a lazy element.
      const result = await this.wait(path, readLazy(value));
      if ('error' in result) {
        this.fail(path, `it failed: ${result.error?.message}`);
        return;
      }
      value = result.value;
    }
    switch (spec.kind) {
      case 'array':
      case 'iterable':
      case 'iterator': {
        if (
          spec.kind === 'array'
            ? !Array.isArray(value)
            : typeof value?.[Symbol.iterator] !== 'function'
        ) {
          return this.fail(path, `it's ${describe(value)}`);
        }
        if (spec.kind === 'array' && !this.checkIdentity(spec, value, path)) {
          return;
        }
        const items = [...value];
        if (this.checkLength(items.length, spec.children.length, path)) {
          this.checkMany(
            spec.children,
            items,
            spec.kind === 'array' ? path : `${path} [iterable]`
          );
        }
        return;
      }
      case 'set': {
        if (
          !this.checkType(value, Set, path) ||
          !this.checkIdentity(spec, value, path)
        ) {
          return;
        }
        // The same string can be in there twice.
        const items = [...value];
        const isPrimitive = child =>
          SIMPLE.has(this.resolve(child)?.kind ?? 'null');
        const others = spec.children.filter(child => !isPrimitive(child));
        const unique = new Set(others.map(child => this.resolve(child)));
        const received = items.filter(isObject);
        if (others.some(child => /component/i.test(this.resolve(child).kind))) {
          // A component can also give a text, or nothing.
          return;
        }
        if (this.checkLength(received.length, unique.size, path)) {
          this.checkMany([...unique], received, path);
        }
        return;
      }
      case 'map': {
        if (
          !this.checkType(value, Map, path) ||
          !this.checkIdentity(spec, value, path)
        ) {
          return;
        }
        const entries = [];
        for (let i = 0; i + 1 < spec.children.length; i += 2) {
          entries.push([spec.children[i], spec.children[i + 1]]);
        }
        // Later ones with the same key replace earlier ones.
        const byKey = new Map();
        for (const [key, child] of entries) {
          const resolved = this.resolve(key);
          byKey.set(
            resolved === null
              ? null
              : SIMPLE.has(resolved.kind) && resolved.kind !== 'date'
                ? getSimpleValue(resolved)
                : resolved,
            [key, child]
          );
        }
        const actual = [...value];
        if (this.checkLength(actual.length, byKey.size, path)) {
          [...byKey.values()].forEach(([key, child], i) => {
            this.run(() =>
              this.checkValue(key, actual[i][0], `${path} key ${i}`)
            );
            this.run(() =>
              this.checkValue(child, actual[i][1], `${path} ${i}`)
            );
          });
        }
        return;
      }
      case 'object':
      case 'cached':
        if (value === null || typeof value !== 'object') {
          return this.fail(
            path,
            `it's ${describe(value)} instead of an object`
          );
        }
        if (!this.checkIdentity(spec, value, path)) {
          return;
        }
        return this.checkEntries(spec.entries, value, path);
      case 'promise': {
        if (typeof value?.then !== 'function') {
          return this.fail(
            path,
            `it's ${describe(value)} instead of a promise`
          );
        }
        if (!this.checkIdentity(spec, value, path)) {
          return;
        }
        const result = await this.wait(path, value);
        return this.checkPromised(spec.children[0], result, path);
      }
      case 'rejected':
        if (typeof value?.then !== 'function') {
          return this.fail(
            path,
            `it's ${describe(value)} instead of a promise`
          );
        }
        return this.expectError(spec, await this.wait(path, value), path);
      case 'asyncIterable':
      case 'asyncIterator':
        return this.checkAsyncIterable(spec, value, path);
      case 'textStream':
      case 'byteStream':
        return this.checkStream(spec, value, path);
      case 'typedArray': {
        const expected = getSimpleValue(spec);
        if (!this.checkType(value, expected.constructor, path)) {
          return;
        }
        if (!Buffer.from(toBytes(expected)).equals(toBytes(value))) {
          this.fail(
            path,
            `the bytes of the ${expected.constructor.name} differ`
          );
        }
        return;
      }
      case 'blob': {
        const expected = getSimpleValue(spec);
        if (!this.checkType(value, Blob, path)) {
          return;
        }
        if (value.type !== expected.type) {
          this.fail(path, `its type is ${value.type}`);
        }
        if (
          this.isReply &&
          expected instanceof File &&
          value.name !== expected.name
        ) {
          this.fail(path, `its name is ${value.name}`);
        }
        const result = await this.wait(path, value.text());
        if (result.value !== (await expected.text())) {
          this.fail(path, 'its text is different');
        }
        return;
      }
      case 'formData': {
        if (
          !this.checkType(value, FormData, path) ||
          !this.checkIdentity(spec, value, path)
        ) {
          return;
        }
        const expected = spec.children.map((child, i) => [
          `field ${i % 3}`,
          child,
        ]);
        const actual = [...value];
        if (this.checkLength(actual.length, expected.length, path)) {
          expected.forEach(([name, child], i) => {
            if (name !== actual[i][0]) {
              this.fail(path, `the field ${i} is ${actual[i][0]}`);
            }
            this.run(() =>
              this.checkValue(child, actual[i][1], `${path} ${name}`)
            );
          });
        }
        return;
      }
      case 'serverFunction': {
        if (typeof value !== 'function') {
          return this.fail(
            path,
            `it's ${describe(value)} instead of a function`
          );
        }
        // It can have an iterator that only works once.
        if (this.runAction === undefined || this.checked.has(spec)) {
          return;
        }
        this.checked.add(spec);
        const args = await this.runAction(value, path, this);
        if (
          args !== null &&
          this.checkLength(args.length, spec.children.length, path)
        ) {
          this.checkMany(spec.children, args, path + ' arguments');
        }
        return;
      }
      case 'clientReference':
        if (value !== this.client[getClientReferenceIndex(spec)]) {
          this.fail(path, `it's ${describe(value)} instead of the component`);
        }
        return;
      case 'error':
        // Only that it's one. Production hides the message.
        this.checkType(value, Error, path);
        return;
      case 'host':
      case 'clientComponent':
      case 'component':
      case 'asyncComponent':
        return this.checkNodes([spec], given, path);
      case 'date':
        if (this.checkType(value, Date, path)) {
          if (value.getTime() !== getSimpleValue(spec).getTime()) {
            this.fail(path, `it's ${value.getTime()}`);
          }
        }
        return;
      default: {
        this.counts.values++;
        let expected = getSimpleValue(spec);
        if (this.isReply && path.includes('field ')) {
          // That's how browsers send a FormData.
          expected = expected.replace(/\n/g, '\r\n');
          value = value.replace(/\r?\n/g, '\r\n');
        }
        // A Map or Set turns -0 into 0.
        if (!Object.is(value, expected) && !(value === 0 && expected === 0)) {
          this.fail(
            path,
            `it's ${describe(value)} instead of ${describe(expected)}`
          );
        }
      }
    }
  }

  // A promise can resolve to another one, and then it waits for that too.
  async checkPromised(spec, result, path) {
    let inner = this.resolve(spec);
    while (inner?.kind === 'promise') {
      inner = this.resolve(inner.children[0]);
    }
    if (inner?.kind === 'rejected') {
      return this.expectError(inner, result, path);
    }
    if ('error' in result) {
      return this.failedInside(spec, result.error)
        ? undefined
        : this.fail(path, `it failed: ${result.error?.message}`);
    }
    return this.checkValue(inner ?? spec, result.value, path);
  }

  resolve(spec) {
    return spec.kind === 'again' ? (this.specs.get(spec.target) ?? null) : spec;
  }

  checkMany(specs, values, path) {
    specs.forEach((child, i) => {
      this.run(() => this.checkValue(child, values[i], `${path} ${i}`));
    });
  }

  checkEntries(entries, value, path) {
    const names = Object.keys(value);
    for (const [name, child] of entries) {
      if (!names.includes(name)) {
        // React leaves out what's undefined.
        if (this.resolve(child)?.kind !== 'undefined') {
          this.fail(path, `the property ${name} is missing`);
        }
        continue;
      }
      this.run(() => this.checkValue(child, value[name], `${path}.${name}`));
    }
    for (const name of names) {
      if (!entries.some(([other]) => other === name)) {
        this.fail(path, `there's another property ${name}`);
      }
    }
  }

  async checkAsyncIterable(spec, value, path) {
    if (typeof value?.[Symbol.asyncIterator] !== 'function') {
      return this.fail(path, `it's ${describe(value)}`);
    }
    if (
      spec.kind === 'asyncIterable' &&
      !this.checkIdentity(spec, value, path)
    ) {
      return;
    }
    const iterator = value[Symbol.asyncIterator]();
    for (let i = 0; i <= spec.children.length; i++) {
      const result = await this.wait(`${path} [${i}]`, iterator.next());
      if (i === spec.children.length && spec.fails) {
        return this.expectError(spec, result, path);
      }
      if ('error' in result) {
        // An item that is a rejected promise ends an iterator early.
        const failing = this.resolve(spec.children[i] ?? spec.last);
        return failing?.kind === 'rejected' ||
          (failing != null && this.failedInside(failing, result.error))
          ? undefined
          : this.fail(path, `item ${i} failed: ${result.error?.message}`);
      }
      const isLast = i === spec.children.length;
      if (result.value.done !== isLast) {
        return this.fail(
          path,
          `it's ${isLast ? 'too long' : 'too short'} (${i})`
        );
      }
      const child = isLast ? spec.last : spec.children[i];
      this.run(() =>
        this.checkPromised(child, {value: result.value.value}, `${path} [${i}]`)
      );
    }
  }

  async checkStream(spec, value, path) {
    if (!this.checkType(value, ReadableStream, path)) {
      return;
    }
    if (value.locked) {
      // It's in there twice, and the other check reads it.
      return;
    }
    const reader = value.getReader();
    const count = spec.variant % 5;
    if (spec.kind === 'textStream') {
      for (let i = 0; i <= count; i++) {
        const result = await this.wait(path, reader.read());
        if ('error' in result) {
          return this.fail(path, `it failed: ${result.error?.message}`);
        }
        if (result.value.done !== (i === count)) {
          return this.fail(path, `it has another length (${i})`);
        }
        const expected =
          i === count ? undefined : ['a', 'é漢🙂', '$1', ''][i % 4];
        if (result.value.value !== expected) {
          return this.fail(
            path,
            `piece ${i} is ${describe(result.value.value)}`
          );
        }
      }
      return;
    }
    let size = 0;
    for (;;) {
      const result = await this.wait(path, reader.read());
      if ('error' in result) {
        return this.fail(path, `it failed: ${result.error?.message}`);
      }
      if (result.value.done) {
        break;
      }
      size += result.value.value.length;
    }
    let expectedSize = 0;
    for (let i = 0; i < count; i++) {
      expectedSize += i % 2 === 0 ? 3 : 3000;
    }
    this.checkLength(size, expectedSize, path);
  }

  // Compares what would be rendered. Server Components are gone, so only what they
  // returned is there.
  async checkNodes(specs, value, path) {
    const expected = [];
    this.flattenSpecs(specs, expected, []);
    const actual = [];
    await this.flattenNodes(value, actual, path, 0);
    for (let i = 0; i < Math.max(expected.length, actual.length); i++) {
      const spec = expected[i];
      const item = actual[i];
      const name = `${path}/${i}`;
      if (spec === undefined || item === undefined) {
        return this.fail(
          name,
          `there's ${item === undefined ? 'nothing' : describe(item.node ?? item.error)} ` +
            `instead of ${spec === undefined ? 'nothing' : spec.kind}`
        );
      }
      if (spec.kind === 'throws' || spec.kind === 'rejectsLater') {
        this.expectError(spec, item, name);
        if (!('error' in item)) {
          return;
        }
        continue;
      }
      if ('error' in item) {
        return this.fail(
          name,
          `${spec.kind} failed: ${item.error?.message} (${item.error?.digest})`
        );
      }
      const {node} = item;
      if (spec.kind === 'text') {
        if (!Object.is(node, spec.value) && !(node === 0 && spec.value === 0)) {
          return this.fail(
            name,
            `it's ${describe(node)} instead of ${describe(spec.value)}`
          );
        }
        continue;
      }
      if (
        node === null ||
        typeof node !== 'object' ||
        node.$$typeof !== ELEMENT
      ) {
        return this.fail(
          name,
          `it's ${describe(node)} instead of ${spec.kind}`
        );
      }
      const Type =
        spec.kind === 'media'
          ? getMedia(spec)[0]
          : spec.kind === 'host'
            ? 'div'
            : spec.kind === 'paragraph'
              ? 'p'
              : spec.kind === 'suspense'
                ? Symbol.for('react.suspense')
                : this.client[spec.variant % this.client.length];
      let type = node.type;
      if (type?.$$typeof === LAZY) {
        // The script of a Client Component still loads.
        const result = await this.wait(name, readLazy(type));
        type = result.value;
      }
      if (type !== Type) {
        return this.fail(name, `its type is ${describe(type)}`);
      }
      if (
        spec.kind !== 'paragraph' &&
        spec.variant % 2 === 0 &&
        !String(node.key).endsWith(spec.id)
      ) {
        this.fail(name, `its key is ${node.key} instead of ${spec.id}`);
      }
      if (this.checked.has(node)) {
        continue;
      }
      this.checked.add(node);
      const {children, ...props} = node.props;
      if (spec.kind === 'suspense') {
        delete props.fallback;
      }
      if (spec.kind === 'media') {
        const expected = JSON.stringify(getMedia(spec)[1]);
        if (JSON.stringify(props) !== expected) {
          this.fail(name, `its props are ${JSON.stringify(props)}`);
        }
        continue;
      }
      this.run(() => this.checkNodes(spec.nodes, children, name));
      this.checkEntries(spec.entries ?? [], props, name);
    }
  }

  flattenSpecs(specs, result, parents) {
    for (const spec of specs) {
      switch (spec.kind) {
        case 'again': {
          const target = this.specs.get(spec.target);
          if (target !== undefined && !parents.includes(target)) {
            this.flattenSpecs([target], result, parents);
          }
          break;
        }
        case 'fragment':
        case 'array':
        case 'set':
        case 'promise':
        case 'lazy':
          this.flattenSpecs(
            spec.kind === 'set' ? dedupe(spec.children) : spec.children,
            result,
            [...parents, spec]
          );
          break;
        case 'component':
        case 'asyncComponent':
          this.flattenSpecs(spec.nodes, result, [...parents, spec]);
          break;
        case 'deepNodes': {
          // One paragraph in another.
          const count = [5, 50, 100][spec.variant % 3];
          let nodes = spec.nodes;
          for (let i = 0; i < count; i++) {
            if (i % 5 !== 0) {
              nodes = [
                {
                  id: spec.id + i,
                  kind: 'paragraph',
                  nodes,
                  variant: 1,
                  entries: [],
                },
              ];
            }
          }
          this.flattenSpecs(nodes, result, parents);
          break;
        }
        case 'string':
        case 'longString':
        case 'number':
          result.push({kind: 'text', value: getSimpleValue(spec)});
          break;
        case 'null':
          break;
        default:
          result.push(spec);
      }
    }
  }

  async flattenNodes(node, result, path, depth) {
    if (node === null || node === undefined || typeof node === 'boolean') {
      return;
    }
    if (typeof node !== 'object') {
      result.push({node});
      return;
    }
    if (depth > 3000) {
      this.fail(path, 'it never ends');
      throw new Stopped();
    }
    if (node.$$typeof === LAZY || typeof node.then === 'function') {
      const value = await this.wait(
        path,
        node.$$typeof === LAZY ? readLazy(node) : node
      );
      if ('error' in value) {
        result.push(value);
      } else {
        await this.flattenNodes(value.value, result, path, depth + 1);
      }
      return;
    }
    if (node.$$typeof === ELEMENT) {
      if (node.type === FRAGMENT) {
        await this.flattenNodes(node.props.children, result, path, depth + 1);
      } else {
        result.push({node});
      }
      return;
    }
    if (typeof node[Symbol.iterator] === 'function') {
      for (const child of node) {
        await this.flattenNodes(child, result, path, depth + 1);
      }
      return;
    }
    result.push({node});
  }
}

const NODE_LIKE = new Set([
  ...['host', 'clientComponent', 'component', 'asyncComponent'],
]);

const SIMPLE = new Set([
  ...['string', 'longString', 'number', 'bigint', 'boolean', 'null'],
  ...['undefined', 'symbol'],
]);

function isObject(value) {
  return (
    (typeof value === 'object' && value !== null) || typeof value === 'function'
  );
}

// A Set of elements has each of them once, but every text is its own description.
function dedupe(specs) {
  const seen = new Set();
  return specs.filter(spec => {
    const key = ['string', 'longString', 'number'].includes(spec.kind)
      ? getSimpleValue(spec)
      : (spec.target ?? spec.id);
    const isNew = !seen.has(key);
    seen.add(key);
    return isNew;
  });
}

async function readLazy(lazy) {
  for (;;) {
    try {
      return lazy._init(lazy._payload);
    } catch (thrown) {
      if (typeof thrown?.then !== 'function') {
        throw thrown;
      }
      await thrown;
    }
  }
}

function toBytes(value) {
  return value instanceof ArrayBuffer
    ? Buffer.from(value)
    : Buffer.from(value.buffer, value.byteOffset, value.byteLength);
}

function describe(value) {
  if (typeof value === 'string') {
    return JSON.stringify(value.slice(0, 60));
  }
  if (typeof value === 'object' && value !== null) {
    if (value.$$typeof === ELEMENT) {
      return `<${String(value.type?.name ?? value.type?.toString())}>`;
    }
    return `a ${value.constructor?.name ?? 'object'} (${Object.keys(value).slice(0, 5)})`;
  }
  return Object.is(value, -0) ? '-0' : String(value).slice(0, 100);
}

module.exports = {ValueChecker};

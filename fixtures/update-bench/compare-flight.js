'use strict';

/**
 * Checks what two builds of React send for Server Components.
 *
 * It makes up random trees with Server and Client Components, promises, lazy elements,
 * iterables, streams, Maps, Sets, dates, typed arrays, files, forms, Server Functions
 * with bound arguments, hints for the browser, and errors. The server renders them while data arrives in a
 * random order and whoever reads is slow, and it may be aborted. The client gets the
 * result cut into random pieces. Other seeds send arguments of Server Functions in the
 * other direction, in all ways that React has to read them.
 *
 * For each build, it checks that what arrives is what was sent, that something that was
 * sent twice is still one object, that everything settles, and that each error arrives
 * with the digest from onError. Then it compares the output of the two builds.
 *
 * How to run it
 *
 *   yarn compare-flight <build a> <build b> [first seed] [last seed]
 *
 *   Make both builds with SERVER=1. The default is seeds 1 to 500.
 *
 *   RUNTIME=edge Use the files for edge functions, or for `browser`. The default is `node`.
 *                These have fewer ways to send something. Make the builds with SERVER=all.
 *   SHOW=10      Print the first 10 of each problem, instead of 2.
 *   REDUCE=0     Don't make values with a problem smaller.
 *   DEV=1        The builds are development builds.
 *   SAME=0       Don't compare the output of the builds.
 *
 *   It exits with 1 if build b has a problem that a doesn't have, or if the output is
 *   different.
 *
 * What React doesn't support, and what this leaves out or doesn't count:
 *
 *   - Something in an iterable that contains itself. From a Server Component, the
 *     stream then never ends.
 *   - The same object twice in an iterable is still one object. It's sent again.
 *   - A Server Function that's bound to what contains it.
 *
 * React has a test like this too, ReactFlightFuzz. It checks when things arrive, and
 * knows more about objects that contain each other. This one also has what goes to the
 * server, streams, files, aborts and slow readers, and compares two builds.
 */

const path = require('path');
const {PassThrough} = require('stream');
const esbuild = require('esbuild');
// This comes from the root of the repository.
const busboy = require('busboy');
const {findBuilds} = require('./builds');
const {createRandom} = require('./src/compare-runs');
const {PLATFORM, SlowDestination} = require('./src/run-server');
const {
  createRandomValue,
  createValues,
  forEachValue,
} = require('./src/random-server-values');
const {ValueChecker} = require('./src/check-server-values');

const MAX_IDLE_TICKS = 200;
const MAX_REDUCTIONS = 500;
const isDevelopment = process.env.DEV === '1';
const ABORT_REASON = new Error('aborted by the test');

const RUNTIME = process.env.RUNTIME || 'node';
const SERVER_WAYS = {
  node: ['pipe', 'web', 'prerender', 'prerenderToNodeStream'],
  edge: ['web', 'prerender'],
  browser: ['web', 'prerender'],
}[RUNTIME];
const REPLY_WAYS = {
  node: ['decodeReply', 'busboy', 'iterable', 'formAction', 'temporary'],
  edge: ['decodeReply', 'iterable', 'formAction', 'temporary'],
  browser: ['decodeReply', 'temporary'],
}[RUNTIME];

function tick() {
  return new Promise(resolve => setImmediate(resolve));
}

// -----------------------------------------------------------------------------
// The builds
// -----------------------------------------------------------------------------

async function bundle(folder, modules, alias) {
  const contents = Object.entries(modules)
    .map(([name, file]) => `${name}: require(${JSON.stringify(file)})`)
    .join(', ');
  const result = await esbuild.build({
    stdin: {contents: `module.exports = {${contents}};`, resolveDir: folder},
    alias: Object.fromEntries(
      Object.entries(alias).map(([name, file]) => [
        name,
        path.join(folder, file),
      ])
    ),
    define: {
      'process.env.NODE_ENV': isDevelopment ? '"development"' : '"production"',
    },
    bundle: true,
    write: false,
    platform: 'node',
    format: 'cjs',
  });
  const module = {exports: {}};
  const parameters = ['module', 'require', ...Object.keys(PLATFORM)];
  new Function(...parameters, `'use strict';\n${result.outputFiles[0].text}`)(
    module,
    require,
    ...Object.values(PLATFORM)
  );
  return module.exports;
}

// Like the code that compilers write for an import.
function getDefaultExport(module) {
  return module && module.__esModule ? module.default : module;
}

async function loadBuild(name, folder) {
  const flight = {'react-server-dom-webpack': 'react-server-dom-webpack'};
  const server = await bundle(
    folder,
    {
      React: 'react',
      ReactDOM: 'react-dom',
      Server: `react-server-dom-webpack/server.${RUNTIME}`,
      Static: `react-server-dom-webpack/static.${RUNTIME}`,
    },
    {
      ...flight,
      react: 'react/react.react-server.js',
      'react-dom': 'react-dom/react-dom.react-server.js',
    }
  );
  const client = await bundle(
    folder,
    {
      React: 'react',
      ReactDOM: 'react-dom',
      Client: `react-server-dom-webpack/client.${RUNTIME}`,
    },
    {...flight, react: 'react', 'react-dom': 'react-dom'}
  );
  // What the client does with the hints of the server.
  const receivedHints = new Set();
  const internals =
    client.ReactDOM
      .__DOM_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
  ['D', 'C', 'L', 'm', 'X', 'S', 'M'].forEach(name => {
    internals.d[name] = url => receivedHints.add(`${name} ${url}`);
  });
  const references = CLIENT_COMPONENTS.map((_, i) =>
    i > 1
      ? getDefaultExport(server.Server.createClientModuleProxy('module' + i))
      : server.Server.registerClientReference(
          () => {
            throw new Error('This only runs on the client.');
          },
          'module' + i,
          'default'
        )
  );
  return {name, server, client, references, receivedHints};
}

// -----------------------------------------------------------------------------
// Client Components and Server Functions
// -----------------------------------------------------------------------------

const CLIENT_COMPONENTS = [
  function First() {
    return null;
  },
  function Second() {
    return null;
  },
  // The server gets this one like in Next.js: from an object for all exports of the file. The
  // file isn't an ES module, so this is all that it exports.
  function Third() {
    return null;
  },
  // The same, and its file has a top-level await.
  function Fourth() {
    return null;
  },
];
const ACTIONS = {
  run: (...args) => args,
  other: (...args) => args,
};

const modules = new Map([['action', ACTIONS]]);
globalThis.__webpack_require__ = id => {
  if (!modules.has(id)) {
    const component = CLIENT_COMPONENTS[Number(id)];
    const module = {__esModule: true, default: component};
    modules.set(
      id,
      id === '2' ? component : id === '3' ? tick().then(() => module) : module
    );
  }
  return modules.get(id);
};
globalThis.__webpack_chunk_load__ = () => tick().then(tick);
globalThis.__webpack_get_script_filename__ = id => id;

// The second one has a script that loads later.
const CLIENT_MODULES = CLIENT_COMPONENTS.map((_, i) => ({
  id: String(i),
  chunks: i % 2 === 0 ? [] : ['chunk', 'chunk.js'],
  name: 'default',
  async: i === 3,
}));
const CLIENT_MANIFEST = Object.fromEntries(
  CLIENT_MODULES.flatMap((entry, i) => [
    [`module${i}#default`, entry],
    [`module${i}`, {...entry, name: '*'}],
  ])
);
const SERVER_MANIFEST = Object.fromEntries(
  Object.keys(ACTIONS).map(name => [
    `action#${name}`,
    {id: 'action', chunks: [], name},
  ])
);
const CONSUMER_MANIFEST = {
  moduleMap: Object.fromEntries(
    CLIENT_MODULES.map(entry => [
      entry.id,
      {default: entry, '': {...entry, name: ''}, '*': {...entry, name: '*'}},
    ])
  ),
  moduleLoading: null,
  serverModuleMap: null,
};

// -----------------------------------------------------------------------------
// A case
// -----------------------------------------------------------------------------

function createCase(seed) {
  const random = createRandom(seed);
  const isReply = random(4) === 0;
  const ways = isReply ? REPLY_WAYS : SERVER_WAYS;
  return {
    seed,
    isReply,
    value: createRandomValue(random, isReply),
    way: ways[random(ways.length)],
    // After how many steps it's aborted.
    abortStep: !isReply && random(4) === 0 ? random(20) : -1,
    isSlow: random(2) === 0,
    highWaterMark: [1, 100, 16384][random(3)],
    // How large the pieces are at most.
    pieceSize: [1, 3, 50, 2000, 1e9][random(5)],
    // Whether the client reads while the server still renders.
    isLive: random(3) > 0,
    usesWebStream: random(2) === 0,
  };
}

// Data that arrives when the test says so, in a random order.
function createGates(random) {
  const waiting = [];
  return {
    waiting,
    wait: () => new Promise(resolve => waiting.push(resolve)),
    openOne() {
      if (waiting.length > 0) {
        waiting.splice(random(waiting.length), 1)[0]();
      }
    },
  };
}

async function runCase(build, testCase) {
  const random = createRandom(testCase.seed + 3);
  const problems = [];
  const onUncaught = error =>
    problems.push(`there was an uncaught error: ${error?.stack || error}`);
  process.on('unhandledRejection', onUncaught);
  process.on('uncaughtException', onUncaught);
  const originalError = console.error;
  console.error = text => {
    if (!/unique "key" prop/.test(text)) {
      problems.push(`it logged: ${text}`);
    }
  };
  try {
    const run = testCase.isReply ? runReply : runServer;
    const result = await run(build, testCase, random, problems);
    await tick();
    return {output: null, log: [], counts: {}, ...result, problems};
  } finally {
    console.error = originalError;
    process.off('unhandledRejection', onUncaught);
    process.off('uncaughtException', onUncaught);
  }
}

const FAILING = ['rejected', 'throws', 'rejectsLater'];

async function checkRoot(checker, testCase, response, problems) {
  try {
    const root = await checker.wait('root', response);
    if (!('error' in root)) {
      await checker.check(root.value);
    } else {
      const spec = checker.resolve(testCase.value);
      // What's in there can be part of the root.
      const fails = FAILING.includes(root.error?.valueId)
        ? true
        : [...checker.specs.values()].some(
            other =>
              FAILING.includes(other.kind) &&
              (checker.isReply || other.id === root.error?.digest)
          );
      if (spec === null || !fails) {
        problems.push(`the root failed: ${root.error?.stack}`);
      }
    }
  } catch (error) {
    // The checker has it, or it was aborted.
    if (error?.stack && checker.problems.length === 0 && !checker.canStop) {
      problems.push(`the check failed: ${error.stack}`);
    }
  }
  problems.push(...checker.problems);
}

async function runServer(build, testCase, random, problems) {
  const {React, ReactDOM, Server, Static} = build.server;
  const gates = createGates(random);
  const hints = new Set();
  build.receivedHints.clear();
  const value = createValues(testCase.value, {
    React,
    ReactDOM,
    registerServerReference: Server.registerServerReference,
    client: build.references,
    wait: gates.wait,
    onHint: hint => hints.add(hint),
  });
  const log = [];
  const chunks = [];
  const pieces = [];
  let isDone = false;
  let hasFailed = false;
  let idleTicks = 0;
  let grant = () => {};

  const session = {
    receive(chunk) {
      idleTicks = 0;
      const bytes = Buffer.from(chunk);
      chunks.push(bytes);
      for (let i = 0; i < bytes.length; ) {
        const size = 1 + random(Math.min(testCase.pieceSize, bytes.length - i));
        // Each has its own memory, like what a socket reads.
        pieces.push(Uint8Array.from(bytes.subarray(i, i + size)));
        i += size;
      }
    },
  };
  const controller = new AbortController();
  const options = {
    signal: controller.signal,
    onError(error) {
      if (error === ABORT_REASON) {
        log.push('aborted');
        return 'aborted';
      }
      if (error?.valueId === undefined) {
        problems.push(
          `React had an error of its own: ${error?.stack || error}`
        );
        return 'internal';
      }
      log.push(error.valueId);
      return error.valueId;
    },
  };
  let abort = () => controller.abort(ABORT_REASON);
  const fail = error => {
    hasFailed = isDone = true;
    problems.push(`the server failed: ${error?.message}`);
  };
  const read = stream => {
    if (typeof stream.getReader !== 'function') {
      stream.on('data', chunk => session.receive(chunk));
      stream.on('end', () => (isDone = true));
      stream.on('error', fail);
      return;
    }
    const reader = stream.getReader();
    let isReading = false;
    grant = () => {
      if (isReading || isDone) {
        return;
      }
      isReading = true;
      reader.read().then(({done, value: chunk}) => {
        isReading = false;
        if (done) {
          isDone = true;
        } else {
          session.receive(chunk);
        }
      }, fail);
    };
  };
  if (testCase.way === 'pipe') {
    const stream = Server.renderToPipeableStream(
      value,
      CLIENT_MANIFEST,
      options
    );
    abort = () => stream.abort(ABORT_REASON);
    const destination = new SlowDestination(
      session,
      testCase.highWaterMark,
      testCase.isSlow
    );
    destination.on('finish', () => (isDone = true));
    destination.on('error', fail);
    stream.pipe(destination);
    grant = () => destination.grant();
  } else if (testCase.way === 'web') {
    read(Server.renderToReadableStream(value, CLIENT_MANIFEST, options));
  } else {
    Static[testCase.way](value, CLIENT_MANIFEST, options).then(
      ({prelude}) => read(prelude),
      fail
    );
  }

  const {Client} = build.client;
  let input = null;
  let response = null;
  let didEnd = false;
  const connect = () => {
    if (testCase.usesWebStream || RUNTIME !== 'node') {
      let streamController;
      const stream = new ReadableStream({
        start: c => {
          streamController = c;
        },
      });
      input = {
        write: piece => streamController.enqueue(piece),
        end: () => streamController.close(),
      };
      response = Client.createFromReadableStream(stream, {
        serverConsumerManifest: CONSUMER_MANIFEST,
      });
    } else {
      input = new PassThrough();
      response = Client.createFromNodeStream(input, CONSUMER_MANIFEST);
    }
    // It's checked later.
    response.then(
      () => {},
      () => {}
    );
  };
  const feed = count => {
    for (let i = 0; i < count && pieces.length > 0; i++) {
      input.write(pieces.shift());
    }
    if (isDone && pieces.length === 0 && !didEnd) {
      didEnd = true;
      input.end();
    }
  };

  let didAbort = false;
  if (testCase.isLive) {
    connect();
  }
  for (let step = 0; !isDone; step++) {
    if (step === testCase.abortStep) {
      didAbort = true;
      abort();
    }
    const action = random(6);
    if (action < 2) {
      gates.openOne();
    } else if (action < 4) {
      grant();
    } else if (action === 4 && testCase.isLive) {
      feed(1 + random(20));
    }
    await tick();
    if (gates.waiting.length === 0 && ++idleTicks > MAX_IDLE_TICKS) {
      problems.push('the server never ends');
      return {log};
    }
  }
  if (hasFailed) {
    return {log};
  }
  if (!testCase.isLive) {
    connect();
  }
  const checker = new ValueChecker(testCase.value, {
    canStop: didAbort,
    client: CLIENT_COMPONENTS,
    isReply: false,
    // The rest arrives while the values are checked.
    async waitALittle() {
      feed(testCase.pieceSize < 4 ? 500 : 1 + random(20));
      await tick();
    },
  });
  // Nothing may wait forever once everything has arrived.
  checker.isDone = () => didEnd;
  await checkRoot(checker, testCase, response, problems);
  if (didEnd && !didAbort) {
    for (const hint of hints) {
      if (!build.receivedHints.has(hint)) {
        problems.push(`the client didn't get the hint ${hint}`);
      }
    }
  }
  const output = Buffer.concat(chunks);
  return {
    output,
    log: log.sort(),
    counts: {
      ...checker.counts,
      hints: hints.size,
      aborted: didAbort ? 1 : 0,
      bytes: output.length,
    },
  };
}

// What the client sends, if it isn't only the value.
function createSentValue(build, way, value) {
  const {Server} = build.server;
  const {Client} = build.client;
  if (way === 'formAction') {
    return createFormAction(Server, Client, value);
  }
  if (way === 'temporary') {
    return createValueWithTemporaryReferences(Server, Client, value);
  }
  return {encode: () => Client.encodeReply(value)};
}

// Someone submits a form without JavaScript. Its action is bound to the value.
function createFormAction(Server, Client, value) {
  const action = Client.createServerReference('action#run', () => {}).bind(
    null,
    value
  );
  async function encode() {
    let fields = null;
    while (fields === null) {
      try {
        fields = action.$$FORM_ACTION('p');
      } catch (thrown) {
        if (typeof thrown?.then !== 'function') {
          throw thrown;
        }
        await thrown;
      }
    }
    const body = new FormData();
    body.append('field', 'typed');
    fields.data?.forEach((entry, name) => body.append(name, entry));
    body.append(fields.name, '');
    body.append('$ACTION_KEY', 'key');
    return body;
  }
  async function decode(body, problems) {
    const run = await Server.decodeAction(body, SERVER_MANIFEST);
    const [received, form] = await run();
    if (form.get('field') !== 'typed' || [...form.keys()].length !== 1) {
      problems.push('the action got other fields');
    }
    const state = await Server.decodeFormState('result', body, SERVER_MANIFEST);
    if (JSON.stringify(state) !== '["result","key","action#run",0]') {
      problems.push(`the state of the form is ${JSON.stringify(state)}`);
    }
    return received;
  }
  return {encode, decode};
}

// The value, and something next to it that can't be sent. The server only gets a placeholder for
// that, and the client gets its own one back.
function createValueWithTemporaryReferences(Server, Client, value) {
  const own = [() => 'own', Symbol('own'), new (class Own {})(), new WeakMap()];
  const references = Client.createTemporaryReferenceSet();
  async function decode(body, problems) {
    const temporaryReferences = Server.createTemporaryReferenceSet();
    const received = await Server.decodeReply(body, SERVER_MANIFEST, {
      temporaryReferences,
    });
    const stream = await Server.renderToReadableStream(
      received.own,
      CLIENT_MANIFEST,
      {
        temporaryReferences,
        onError: error => problems.push(`it can't send it back: ${error}`),
      }
    );
    const back = await Client.createFromReadableStream(stream, {
      serverConsumerManifest: CONSUMER_MANIFEST,
      temporaryReferences: references,
    });
    own.forEach((item, i) => {
      if (back[i] !== item) {
        problems.push(`the client got something else back for its item ${i}`);
      }
    });
    return received.value;
  }
  return {
    encode: () =>
      Client.encodeReply({value, own}, {temporaryReferences: references}),
    decode,
  };
}

async function runReply(build, testCase, random, problems) {
  const {React, Server} = build.server;
  const {Client} = build.client;
  const {way} = testCase;
  const gates = createGates(random);
  const value = createValues(testCase.value, {
    React,
    // On the client, a Server Function is a reference.
    registerServerReference: (_, id, name) =>
      Client.createServerReference(`${id}#${name}`, () => {}),
    client: CLIENT_COMPONENTS,
    wait: gates.wait,
  });
  let encoded = null;
  const sent = createSentValue(build, way, value);
  sent.encode().then(
    body => (encoded = {body}),
    error => (encoded = {error})
  );
  for (let i = 0; encoded === null; i++) {
    if (i > 5000) {
      problems.push('encodeReply never ends');
      return {};
    }
    gates.openOne();
    await tick();
  }
  if ('error' in encoded) {
    const isUnsupported =
      // Something that contains itself, or a stream that's there twice, in an iterable.
      /circular structure|is locked/.test(encoded.error?.message) ||
      // A Server Function that the browser bound to something.
      (RUNTIME === 'browser' && /error #469;/.test(encoded.error?.message));
    if (encoded.error?.valueId === undefined && !isUnsupported) {
      problems.push(`encodeReply failed: ${encoded.error?.stack}`);
    }
    return {log: [String(encoded.error?.message)]};
  }
  const {body} = encoded;
  const entries = typeof body === 'string' ? [['0', body]] : [...body];
  let isSent = way !== 'busboy' || typeof body === 'string';
  let response;
  if (sent.decode !== undefined) {
    response = sent.decode(body, problems);
  } else if (way === 'decodeReply' || typeof body === 'string') {
    response = Server.decodeReply(body, SERVER_MANIFEST);
  } else if (way === 'iterable') {
    response = Server.decodeReplyFromAsyncIterable(
      (async function* () {
        for (const entry of entries) {
          if (random(3) === 0) {
            await tick();
          }
          yield entry;
        }
      })(),
      SERVER_MANIFEST
    );
  } else {
    // Like a request from a browser.
    const request = new Response(body);
    const type = request.headers.get('content-type');
    const bytes = Buffer.from(await request.arrayBuffer());
    const parser = busboy({
      headers: {'content-type': type},
      defParamCharset: 'utf8',
      limits: {fieldSize: 1e8},
    });
    response = Server.decodeReplyFromBusboy(parser, SERVER_MANIFEST);
    (async () => {
      for (let i = 0; i < bytes.length; ) {
        const size = 1 + random(Math.max(testCase.pieceSize, 50));
        parser.write(bytes.subarray(i, i + size));
        i += size;
        if (random(3) === 0) {
          await tick();
        }
      }
      parser.end();
      isSent = true;
    })();
  }
  response.then(
    () => {},
    () => {}
  );
  const checker = new ValueChecker(testCase.value, {
    canStop: false,
    client: CLIENT_COMPONENTS,
    isReply: true,
    waitALittle: tick,
    async runAction(action, where, check) {
      if (RUNTIME === 'browser' && way === 'temporary') {
        // The browser can't send one that it bound to something, so this is a placeholder.
        return null;
      }
      const result = await check.wait(where, action('extra'));
      if ('error' in result) {
        check.fail(where, `the function failed: ${result.error?.message}`);
        return null;
      }
      if (!Array.isArray(result.value) || result.value.pop() !== 'extra') {
        check.fail(where, 'the function got other arguments');
        return null;
      }
      return result.value;
    },
  });
  checker.isDone = () => isSent;
  await checkRoot(checker, testCase, response, problems);
  return {
    output: entries
      .map(([name, entry]) => {
        const text = typeof entry === 'string' ? entry : `${entry.size} bytes`;
        return `${name}=${text}`;
      })
      .join('\n'),
    counts: {...checker.counts, replies: 1},
  };
}

// -----------------------------------------------------------------------------
// Making a value smaller
// -----------------------------------------------------------------------------

function getKind(problem) {
  return problem
    .split('\n')[0]
    .replace(/^root.*?: /, '')
    .replace(/v\d+/g, 'v')
    .replace(/"[^"]*"/g, '"..."')
    .replace(/\d+/g, '0')
    .slice(0, 120);
}

function cloneValue(spec) {
  const next = {...spec, children: spec.children.map(cloneValue)};
  if (spec.last) {
    next.last = cloneValue(spec.last);
  }
  // Entries and nodes are the same children, with names.
  if (spec.entries) {
    next.entries = spec.entries.map(([name], i) => [name, next.children[i]]);
  }
  if (spec.nodes) {
    next.nodes = next.children.slice(spec.entries?.length ?? 0);
  }
  return next;
}

function removeChild(spec, index) {
  spec.children.splice(index, 1);
  const entryCount = spec.entries?.length ?? 0;
  if (index < entryCount) {
    spec.entries.splice(index, 1);
  } else if (spec.nodes) {
    spec.nodes.splice(index - entryCount, 1);
  }
}

function listValues(root) {
  const all = [];
  forEachValue(root, spec => all.push(spec));
  return all;
}

function* getSmallerCases(testCase) {
  const all = listValues(testCase.value);
  const change = (index, callback) => {
    const value = cloneValue(testCase.value);
    callback(listValues(value)[index]);
    return {...testCase, value};
  };
  for (const spec of all.slice(1)) {
    if (spec.isNode === testCase.value.isNode) {
      yield {...testCase, value: cloneValue(spec)};
    }
  }
  for (let i = 0; i < all.length; i++) {
    const {kind, children, variant} = all[i];
    if (kind !== 'promise' && kind !== 'lazy') {
      for (let j = 0; j < children.length; j++) {
        yield change(i, spec => removeChild(spec, j));
      }
    }
    if (variant !== 1) {
      yield change(i, spec => {
        spec.variant = 1;
      });
    }
    if (kind !== 'null' && i > 0) {
      yield change(i, spec => {
        spec.kind = 'null';
        spec.children = [];
        delete spec.last;
        delete spec.nodes;
        delete spec.entries;
      });
    }
  }
  const simple = {
    abortStep: -1,
    isSlow: false,
    isLive: false,
    usesWebStream: false,
    pieceSize: 1e9,
    highWaterMark: 16384,
    way: (testCase.isReply ? REPLY_WAYS : SERVER_WAYS)[0],
  };
  for (const name in simple) {
    if (testCase[name] !== simple[name]) {
      yield {...testCase, [name]: simple[name]};
    }
  }
}

async function reduce(build, testCase, kind) {
  let smallest = testCase;
  let attempts = 0;
  for (let isSmaller = true; isSmaller; ) {
    isSmaller = false;
    for (const next of getSmallerCases(smallest)) {
      if (++attempts > MAX_REDUCTIONS) {
        return smallest;
      }
      const {problems} = await runCase(build, next);
      if (problems.some(problem => getKind(problem) === kind)) {
        smallest = next;
        isSmaller = true;
        break;
      }
    }
  }
  return smallest;
}

function describeCase({value, seed, ...plan}) {
  const lines = ['  ' + JSON.stringify(plan)];
  const describe = (spec, indentation, name) => {
    const target = spec.target ? ` of ${spec.target}` : '';
    const fails = spec.fails ? ' fails' : '';
    lines.push(
      `${indentation}${name}${spec.id} ${spec.kind}${target} (${spec.variant})${fails}`
    );
    spec.children.forEach((child, i) => {
      const entry = spec.entries?.[i];
      describe(child, indentation + '  ', entry ? `${entry[0]}=` : '');
    });
    if (spec.last) {
      describe(spec.last, indentation + '  ', 'at the end: ');
    }
  };
  describe(value, '    ', '');
  return lines.join('\n');
}

// -----------------------------------------------------------------------------
// The command
// -----------------------------------------------------------------------------

function printDifference(textA, textB) {
  let start = 0;
  while (start < textA.length && textA[start] === textB[start]) {
    start++;
  }
  const from = Math.max(0, start - 60);
  console.log(`  a: ${JSON.stringify(textA.slice(from, start + 120))}`);
  console.log(`  b: ${JSON.stringify(textB.slice(from, start + 120))}`);
}

async function main() {
  const [folderA, folderB, first = '1', last = '500'] = process.argv.slice(2);
  if (folderA === undefined || folderB === undefined) {
    console.error(
      'Usage: yarn compare-flight <build a> <build b> [first seed] [last seed]\n' +
        'See the top of the file for what these are.'
    );
    process.exit(2);
  }
  const folders = findBuilds([folderA, folderB]).map(build => build.root);
  const builds = [
    await loadBuild('a', folders[0]),
    await loadBuild('b', folders[1]),
  ];
  const maxShown = Number(process.env.SHOW || 2);
  console.log(`a: ${folders[0]}\nb: ${folders[1]}`);
  console.log(`seeds: ${first} to ${last}\n`);

  const found = new Map();
  const totals = {};
  const kinds = {};
  const add = (kind, name, seed) => {
    if (!found.has(kind)) {
      found.set(kind, {a: [], b: []});
    }
    const seeds = found.get(kind)[name];
    seeds.push(seed);
    return seeds.length;
  };

  for (let seed = Number(first); seed <= Number(last); seed++) {
    const testCase = createCase(seed);
    totals.seeds = (totals.seeds || 0) + 1;
    forEachValue(testCase.value, ({kind}) => {
      kinds[kind] = (kinds[kind] || 0) + 1;
    });
    const results = [];
    for (const build of builds) {
      results.push(await runCase(build, testCase));
    }
    const [a, b] = results;
    const kindsInB = new Set(b.problems.map(getKind));
    for (const [i, build] of builds.entries()) {
      const {problems} = results[i];
      let isFirst = true;
      for (const kind of new Set(problems.map(getKind))) {
        const count = add(kind, build.name, seed);
        const isShown = i === 1 || !kindsInB.has(kind);
        if (count > maxShown || !isFirst || !isShown) {
          continue;
        }
        isFirst = false;
        const problem = problems.find(text => getKind(text) === kind);
        console.log(`Seed ${seed} with build ${build.name}: ${problem}`);
        if (process.env.REDUCE !== '0') {
          const smallest = await reduce(build, testCase, kind);
          const again = await runCase(build, smallest);
          console.log(describeCase(smallest));
          console.log(`  ${again.problems.join('\n  ')}`);
          console.log(`${String(again.output).slice(0, 1500)}\n`);
        }
      }
    }
    for (const name in b.counts) {
      totals[name] = (totals[name] || 0) + b.counts[name];
    }
    // Otherwise it's different because a has a bug.
    if (process.env.SAME !== '0' && a.problems.length === 0) {
      for (const name of ['output', 'log']) {
        const textA = String(a[name]);
        const textB = String(b[name]);
        if (
          textA !== textB &&
          add(`different ${name}`, 'b', seed) <= maxShown
        ) {
          console.log(`Seed ${seed}: different ${name}`);
          printDifference(textA, textB);
        }
      }
    }
  }

  const print = counts =>
    Object.entries(counts)
      .sort((x, y) => y[1] - x[1])
      .map(([name, count]) => `${name} ${count}`)
      .join(', ');
  console.log(`\nin b: ${print(totals)}`);
  console.log(`components: ${print(kinds)}`);
  if (found.size === 0) {
    console.log('\nNo problems.');
    return;
  }
  console.log('\nProblems, with how many seeds had them in a and in b:');
  for (const [kind, {a, b}] of found) {
    const seeds = [...new Set([...b, ...a])].slice(0, 8).join(', ');
    console.log(`  ${a.length}, ${b.length}: ${kind} (${seeds})`);
    if (b.some(seed => !a.includes(seed))) {
      process.exitCode = 1;
    }
  }
}

main();

'use strict';

/**
 * Renders a random app on the server, in one of the ways that React has for it. Data
 * arrives in a random order, whoever reads is slow, and the render may be aborted.
 */

const path = require('path');
const {AsyncLocalStorage} = require('async_hooks');
const {Writable} = require('stream');
const esbuild = require('esbuild');
const {createServerApp, createServerAppState} = require('./random-server-app');
const {FROM_ABORT} = require('./check-server-page');

// Which files of React DOM to use. Bundlers and platforms take the ones for "browser" in
// Cloudflare Workers and Deno Deploy, and "edge" in Vercel's and Netlify's edge functions. They're
// separate files, so what works in Node says little about them.
const RUNTIME = process.env.RUNTIME || 'node';
const HAS_NODE_STREAMS = RUNTIME === 'node';

const MODES = [
  ...['pipe', 'pipe', 'pipe', 'pipe', 'pipe when all is ready'],
  ...['web', 'web', 'web when all is ready'],
  ...['prerender', 'prerender', 'resume', 'resume', 'resume', 'string'],
];
// If nothing happened for this long, nothing will.
const MAX_IDLE_TICKS = 60;

// Puts the server renderer and its React into a single script, because it needs the
// React of its own build.
async function loadServerVersion(folder, isDevelopment) {
  const result = await esbuild.build({
    stdin: {
      contents: `module.exports = {
        React: require('react'),
        ReactDOM: require('react-dom'),
        Server: require('react-dom/server.${RUNTIME}'),
        Static: require('react-dom/static.${RUNTIME}'),
      };`,
      resolveDir: folder,
    },
    alias: {
      react: path.join(folder, 'react'),
      'react-dom': path.join(folder, 'react-dom'),
    },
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
  // Strict also if a bundler dropped that, or something else comes before it.
  new Function(...parameters, `'use strict';\n${result.outputFiles[0].text}`)(
    module,
    require,
    ...Object.values(PLATFORM)
  );
  return module.exports;
}

const getAvailableMode = mode =>
  HAS_NODE_STREAMS ? mode : mode.replace('pipe', 'web');
const AVAILABLE_MODES = [...new Set(MODES.map(getAvailableMode))];

// In one of ten cases, the files for other platforms get the real ones, because these let
// other work in between.
let usesRealTimers = false;

// Sends a message as soon as possible, like setImmediate.
class FastMessageChannel {
  port1 = {onmessage: null};
  port2 = {
    postMessage: data => runSoon(() => this.port1.onmessage?.({data})),
  };
}

function runSoon(callback) {
  if (usesRealTimers) {
    setTimeout(callback);
  } else {
    setImmediate(callback);
  }
}

// What the files for this platform use of it.
const PLATFORM = {
  // It's global in edge functions.
  AsyncLocalStorage: RUNTIME === 'edge' ? AsyncLocalStorage : undefined,
  // The files for other platforms than Node continue in a timer or a message, and the one for
  // Node has a few timers too. A timer takes at least a millisecond, and that's most of the
  // time that a page would take.
  setTimeout: (callback, delay) =>
    delay > 0 ? setTimeout(callback, delay) : runSoon(callback),
  MessageChannel: FastMessageChannel,
};

function tick() {
  return new Promise(runSoon);
}

// Collects what's written. If it's slow, each piece waits until `grant` is called.
class SlowDestination extends Writable {
  constructor(session, highWaterMark, isSlow) {
    super({highWaterMark});
    this.session = session;
    this.isSlow = isSlow;
    this.waiting = null;
  }
  _write(chunk, encoding, callback) {
    this.session.receive(chunk);
    if (this.isSlow) {
      this.waiting = callback;
    } else {
      callback();
    }
  }
  grant() {
    const callback = this.waiting;
    if (callback !== null) {
      this.waiting = null;
      callback();
    }
  }
  // Compression has this.
  flush() {}
}

// How an app is rendered, and what happens meanwhile. Both builds get the same.
function createPlan(random, tree) {
  const mode = getAvailableMode(MODES[random(MODES.length)]);
  const requests = [...tree.requests];
  for (let i = requests.length - 1; i > 0; i--) {
    const j = random(i + 1);
    [requests[i], requests[j]] = [requests[j], requests[i]];
  }
  const canResume = mode === 'resume';
  const steps = Array.from({length: 4 + requests.length * 3}, () => random(10));
  // Only these render for someone who submitted a form.
  const canHaveFormState =
    tree.submittedForm !== null && /^(pipe|web)/.test(mode);
  return {
    mode,
    requests,
    steps,
    // Some data is there before the render starts.
    earlyRequests: random(4) === 0 ? random(requests.length + 1) : 0,
    // After how many steps it's aborted.
    abortStep: canResume || random(3) === 0 ? random(steps.length + 1) : -1,
    // A render that continues can be aborted too.
    secondAbortStep: random(2) === 0 ? random(12) : -1,
    resumesInPrerender: random(3) === 0,
    usesNodeStream: random(2) === 0 && HAS_NODE_STREAMS,
    // Some data never arrives, but then it has to be aborted.
    losesData: random(4) === 0,
    cancels: random(40) === 0,
    isSlow: random(2) === 0,
    highWaterMark: [1, 1, 100, 2000, 16384][random(5)],
    startsLate: random(4) === 0,
    options: {
      progressiveChunkSize: [undefined, undefined, 1, 600, 5000][random(5)],
      identifierPrefix: random(6) === 0 ? 'prefix-' : undefined,
      nonce: ['nonce', {script: 'script'}][random(16)],
      bootstrapScriptContent: [
        ...['testBoots++', 'testBoots++;"</script><script>"', undefined],
        undefined,
      ][random(4)],
      bootstrapScripts:
        random(6) === 0
          ? [
              'boot.js',
              {src: 'boot2.js', integrity: 'a"b', crossOrigin: 'anonymous'},
              {src: 'boot3.js', crossOrigin: 'use-credentials'},
            ]
          : undefined,
      bootstrapModules:
        random(6) === 0 ? ['boot.mjs', {src: 'boot2.mjs'}] : undefined,
      importMap:
        random(6) === 0 ? {imports: {a: '/a.js?</script>'}} : undefined,
      maxHeadersLength: [undefined, 100][random(2)],
      hasHeaders: random(4) === 0,
      formState: canHaveFormState
        ? ['submitted', `p/${tree.submittedForm}`, 'action', 0]
        : undefined,
    },
  };
}

class ServerSession {
  constructor(version, tree, plan) {
    this.version = version;
    this.tree = tree;
    this.plan = plan;
    this.chunks = [];
    this.byteCount = 0;
    this.marks = [];
    this.log = [];
    this.problems = [];
    this.isDone = false;
    this.wasCanceled = false;
    this.didAbort = false;
    this.didFail = false;
    this.hasHTML = false;
    this.idleTicks = 0;
    this.steps = [...plan.steps];
    this.step = 0;
    this.didFinishSteps = false;
    this.abortStep = plan.abortStep;
    this.requests = [...plan.requests];
    this.abort = () => {};
    this.grant = () => {};
    this.counts = {errors: 0, resumes: 0};
    this.headers = '';
    this.app = createServerAppState(tree);
    this.app.formState = plan.options.formState ?? null;
    this.App = createServerApp(
      {
        React: version.React,
        ReactDOM: version.ReactDOM,
        renderToString: version.Server.renderToString,
      },
      this.app,
      'server'
    );
    this.signals = [];
  }

  receive(chunk) {
    if (this.isDone) {
      this.problems.push('it writes after the end');
    }
    const bytes = Buffer.from(chunk);
    this.chunks.push(bytes);
    this.byteCount += bytes.length;
    this.hasHTML = true;
    this.idleTicks = 0;
  }

  createElement() {
    return this.version.React.createElement(this.App, {tree: this.tree});
  }

  call(name) {
    this.log.push(name);
    this.idleTicks = 0;
  }

  getOptions(isResuming) {
    const {options} = this.plan;
    const onError = (error, errorInfo) => {
      // Many apps send this somewhere.
      if (
        typeof errorInfo?.componentStack !== 'string' &&
        !/large document|#561;/.test(error?.message)
      ) {
        this.problems.push('an error has no component stack');
      }
      this.counts.errors++;
      this.idleTicks = 0;
      if (error === ABORT_REASON) {
        this.log.push('error: aborted');
        return FROM_ABORT;
      }
      if (error !== null && this.app.thrown.has(error?.nodeId)) {
        this.log.push(`error: ${error.nodeId}`);
        return error.nodeId;
      }
      this.log.push(`error: ${error?.message}`);
      if (
        // In production, it only has the number.
        /^(This rendered a large document|Minified React error #561;)/.test(
          error?.message
        )
      ) {
        this.hasLargeShell = true;
        return 'large';
      }
      if (this.wasCanceled) {
        // The destination is gone.
        return 'canceled';
      }
      this.problems.push(
        `React had an error of its own: ${error?.stack || error}`
      );
      return 'internal';
    };
    if (isResuming) {
      return {onError};
    }
    const result = {onError};
    for (const name in options) {
      if (options[name] !== undefined && name !== 'hasHeaders') {
        result[name] = options[name];
      }
    }
    if (options.hasHeaders) {
      result.onHeaders = headers => {
        this.call('headers');
        this.headers += JSON.stringify(headers);
        for (const value of Object.values(headers)) {
          if (typeof value === 'string' && value.length > 5000) {
            this.problems.push('the headers are too long');
          }
        }
      };
    }
    return result;
  }

  createSignal() {
    const controller = new AbortController();
    this.signals.push(controller);
    this.abort = () => controller.abort(ABORT_REASON);
    return controller.signal;
  }

  finish() {
    this.isDone = true;
  }

  fail(error) {
    if (this.didFail) {
      this.problems.push('it failed twice');
    }
    this.didFail = true;
    this.log.push(
      `failed: ${error === ABORT_REASON ? FROM_ABORT : error?.message}`
    );
    this.isDone = true;
  }

  start() {
    const {plan} = this;
    for (let i = 0; i < plan.earlyRequests; i++) {
      this.app.requests.get(this.requests.shift()).finish();
    }
    switch (plan.mode) {
      case 'pipe':
      case 'pipe when all is ready':
        this.pipe(callbacks =>
          this.version.Server.renderToPipeableStream(this.createElement(), {
            ...this.getOptions(false),
            ...callbacks,
          })
        );
        break;
      case 'web':
      case 'web when all is ready':
        this.readWeb(signal =>
          this.version.Server.renderToReadableStream(this.createElement(), {
            ...this.getOptions(false),
            signal,
          })
        );
        break;
      case 'prerender':
      case 'resume':
        this.prerender((method, signal) =>
          this.version.Static[method](this.createElement(), {
            ...this.getOptions(false),
            nonce: undefined,
            signal,
          })
        );
        break;
      case 'string':
        this.renderToString();
        break;
      default:
        throw new Error(plan.mode);
    }
  }

  pipe(render) {
    const {plan} = this;
    const destination = new SlowDestination(
      this,
      plan.highWaterMark,
      plan.isSlow
    );
    this.destination = destination;
    let isPiping = false;
    let stream = null;
    const startPiping = () => {
      isPiping = true;
      stream.pipe(destination);
    };
    this.startLate = null;
    const start = () => {
      if (plan.startsLate) {
        this.startLate = () => {
          this.startLate = null;
          startPiping();
        };
      } else {
        startPiping();
      }
    };
    const waitsForAll = plan.mode === 'pipe when all is ready';
    destination.on('finish', () => this.finish());
    destination.on('error', error => {
      this.log.push(`stream error: ${error.message}`);
      this.isDone = true;
    });
    stream = render({
      onShellReady: () => {
        this.call('shell ready');
        if (!waitsForAll) {
          start();
        }
      },
      onShellError: error => {
        this.call('shell error');
        if (isPiping) {
          this.problems.push('it failed after onShellReady');
        }
        this.fail(error);
      },
      onAllReady: () => {
        this.call('all ready');
        if (waitsForAll && !this.didFail) {
          start();
        }
      },
    });
    this.abort = () => stream.abort(ABORT_REASON);
    this.cancel = () => destination.destroy();
    this.grant = () => {
      if (this.startLate !== null) {
        this.startLate();
      }
      destination.grant();
    };
    this.isWaiting = () =>
      this.startLate !== null || destination.waiting !== null;
  }

  // Reads a stream piece by piece, when `grant` is called.
  read(stream, onEnd) {
    const {plan} = this;
    let isReading = false;
    let hasEnded = false;
    if (typeof stream.getReader === 'function') {
      const reader = stream.getReader();
      const readNext = () => {
        isReading = true;
        reader.read().then(
          ({done, value}) => {
            isReading = false;
            if (done) {
              hasEnded = true;
              onEnd();
            } else {
              this.receive(value);
              if (!plan.isSlow) {
                readNext();
              }
            }
          },
          error => {
            hasEnded = true;
            this.log.push(
              `stream error: ${error === ABORT_REASON ? FROM_ABORT : error?.message}`
            );
            this.isDone = true;
          }
        );
      };
      this.grant = () => {
        if (!isReading && !hasEnded) {
          readNext();
        }
      };
      this.cancel = () => {
        reader.cancel(ABORT_REASON).catch(() => {});
      };
    } else {
      stream.on('error', error => {
        this.log.push(`stream error: ${error?.message}`);
        this.isDone = true;
      });
      stream.on('end', () => {
        hasEnded = true;
        onEnd();
      });
      this.grant = () => {
        if (hasEnded) {
          return;
        }
        if (plan.isSlow) {
          const chunk = stream.read();
          if (chunk !== null) {
            this.receive(chunk);
          }
        } else if (stream.listenerCount('data') === 0) {
          stream.on('data', chunk => this.receive(chunk));
        }
      };
      this.cancel = () => stream.destroy();
    }
    this.isWaiting = () => !hasEnded && !isReading;
    if (!plan.startsLate) {
      this.grant();
    }
  }

  readWeb(render) {
    const signal = this.createSignal();
    render(signal).then(
      stream => {
        this.call('shell ready');
        const waitsForAll = this.plan.mode === 'web when all is ready';
        stream.allReady.then(
          () => {
            this.call('all ready');
            if (waitsForAll) {
              this.read(stream, () => this.finish());
            }
          },
          () => {
            this.call('all ready failed');
            if (waitsForAll) {
              this.isDone = true;
            }
          }
        );
        if (!waitsForAll) {
          this.read(stream, () => this.finish());
        }
      },
      error => this.fail(error)
    );
  }

  prerender(render) {
    const {plan} = this;
    const isNode = plan.usesNodeStream;
    const signal = this.createSignal();
    render(isNode ? 'prerenderToNodeStream' : 'prerender', signal).then(
      result => {
        this.call('all ready');
        this.abortStep = -1;
        this.read(result.prelude, () => {
          this.call('prelude ends');
          if (result.postponed === null) {
            this.finish();
            return;
          }
          this.log.push('postponed');
          if (!this.didAbort) {
            this.problems.push("it postponed something, but wasn't aborted");
          }
          // This is what an app would store, together with the HTML.
          this.resume(JSON.stringify(result.postponed));
        });
      },
      error => this.fail(error)
    );
  }

  resume(postponed) {
    const {plan} = this;
    const {Server, Static} = this.version;
    const state = JSON.parse(postponed);
    this.counts.resumes++;
    this.didAbort = false;
    this.didFinishSteps = false;
    this.step = 0;
    this.steps = [...plan.steps];
    if (plan.resumesInPrerender && this.counts.resumes === 1) {
      this.abortStep = plan.secondAbortStep;
      this.prerender((method, signal) =>
        Static[
          method === 'prerender'
            ? 'resumeAndPrerender'
            : 'resumeAndPrerenderToNodeStream'
        ](this.createElement(), state, {...this.getOptions(true), signal})
      );
      return;
    }
    this.abortStep = plan.resumesInPrerender ? -1 : plan.secondAbortStep;
    if (plan.usesNodeStream) {
      this.pipe(callbacks =>
        Server.resumeToPipeableStream(this.createElement(), state, {
          ...this.getOptions(true),
          ...callbacks,
        })
      );
    } else {
      this.readWeb(signal =>
        Server.resume(this.createElement(), state, {
          ...this.getOptions(true),
          signal,
        })
      );
    }
  }

  renderToString() {
    const {Server} = this.version;
    // What waits for data is left to the client.
    this.didAbort = true;
    const {identifierPrefix} = this.plan.options;
    const originalError = console.error;
    try {
      const html = Server.renderToString(this.createElement(), {
        identifierPrefix,
      });
      this.receive(html);
      const staticHTML = Server.renderToStaticMarkup(this.createElement(), {
        identifierPrefix,
      });
      // The other one also has what the client needs.
      const removeExtras = text =>
        text.replace(
          /<!--.*?-->|<template[^>]*><\/template>|<script>[^]*?<\/script>/g,
          ''
        );
      const withoutExtras = removeExtras(html);
      // A deferred boundary is sent on its own, also here.
      if (
        removeExtras(staticHTML) !== withoutExtras &&
        !html.includes('<!--$?-->')
      ) {
        this.problems.push(
          `renderToStaticMarkup is different: ${staticHTML.slice(0, 300)} ` +
            `instead of ${withoutExtras.slice(0, 300)}`
        );
      }
      this.finish();
    } catch (error) {
      this.fail(error);
    } finally {
      console.error = originalError;
    }
  }

  // Does one of the random things.
  async act() {
    const {plan} = this;
    if (this.step === this.abortStep) {
      this.doAbort();
    }
    if (plan.cancels && this.step === 6 && this.cancel !== undefined) {
      this.wasCanceled = true;
      this.cancel();
    }
    const action = this.steps[this.step++];
    if (action === undefined) {
      return;
    }
    if (action < 4) {
      this.finishRequest();
    } else if (action < 7) {
      this.grant();
    } else if (action === 7) {
      this.finishRequest();
      this.finishRequest();
    } else if (action === 8) {
      for (let i = 0; i < 5; i++) {
        this.grant();
        await this.tick();
      }
    }
  }

  doAbort() {
    if (!this.didAbort) {
      this.didAbort = true;
      this.log.push('abort');
      this.abort();
    }
  }

  finishRequest() {
    const id = this.requests.shift();
    if (id !== undefined) {
      this.app.requests.get(id).finish();
    }
  }

  // After this, everything has to end on its own.
  finishSteps() {
    const {plan} = this;
    if (plan.losesData && this.requests.length > 0 && plan.mode !== 'resume') {
      this.doAbort();
      return;
    }
    while (this.requests.length > 0) {
      this.finishRequest();
    }
  }

  async tick() {
    await tick();
    this.idleTicks++;
    if (
      this.idleTicks === 2 &&
      this.hasHTML &&
      !this.isDone &&
      !this.isWaiting() &&
      (this.destination === undefined || !this.destination.writableNeedDrain)
    ) {
      const last = this.marks[this.marks.length - 1];
      if (last !== this.byteCount) {
        this.marks.push(this.byteCount);
      }
    }
  }

  isStuck() {
    // A prerender writes nothing until all data is there.
    return this.didFinishSteps && this.idleTicks > MAX_IDLE_TICKS;
  }
}

const ABORT_REASON = new Error('aborted by the test');

function checkCallbacks(session, plan) {
  const {log, problems} = session;
  const count = name => log.filter(line => line === name).length;
  if (plan.mode.startsWith('pipe')) {
    const shells = count('shell ready') + count('shell error');
    if (shells !== 1) {
      problems.push(`onShellReady or onShellError ran ${shells} times`);
    }
    if (!session.wasCanceled) {
      const expected = count('shell error') === 1 ? 0 : 1;
      if (count('all ready') !== expected && expected === 1) {
        problems.push(`onAllReady ran ${count('all ready')} times`);
      }
    }
    if (
      count('all ready') === 1 &&
      count('shell ready') === 1 &&
      log.indexOf('all ready') < log.indexOf('shell ready')
    ) {
      problems.push('onAllReady ran before onShellReady');
    }
  }
  if (count('headers') > 1) {
    problems.push(`onHeaders ran ${count('headers')} times`);
  }
  if (session.counts.errors > 0 && !session.hadError()) {
    problems.push('onError ran, but nothing failed');
  }
}

ServerSession.prototype.hadError = function () {
  return (
    this.app.thrown.size > 0 ||
    this.hasLargeShell ||
    this.log.includes('abort') ||
    this.wasCanceled
  );
};

// Runs several apps at once, and returns what each of them did.
async function runServer(version, trees, plans, random) {
  usesRealTimers = !HAS_NODE_STREAMS && random(10) === 0;
  const consoleErrors = [];
  const originalError = console.error;
  console.error = (...args) => consoleErrors.push(args.join(' '));
  const uncaught = [];
  const onUncaught = error => uncaught.push(error);
  process.on('uncaughtException', onUncaught);
  process.on('unhandledRejection', onUncaught);
  const sessions = trees.map(
    (tree, i) => new ServerSession(version, tree, plans[i])
  );
  try {
    for (const session of sessions) {
      session.start();
    }
    // One that continues a prerender starts with its steps again.
    for (;;) {
      const active = sessions.filter(
        session => !session.isDone && !session.isStuck()
      );
      if (active.length === 0) {
        break;
      }
      const session = active[random(active.length)];
      if (!session.didFinishSteps) {
        await session.act();
        if (random(2) === 0) {
          await Promise.all(active.map(other => other.tick()));
        }
        if (session.step >= session.steps.length && !session.didFinishSteps) {
          session.didFinishSteps = true;
          session.finishSteps();
          session.idleTicks = 0;
        }
      } else {
        session.grant();
        await Promise.all(active.map(other => other.tick()));
      }
    }
    await tick();
    await tick();
  } finally {
    console.error = originalError;
    process.off('uncaughtException', onUncaught);
    process.off('unhandledRejection', onUncaught);
  }
  for (const error of uncaught) {
    sessions[0].problems.push(
      `there was an uncaught error: ${error?.stack || error}`
    );
  }
  return sessions.map((session, i) => {
    const plan = plans[i];
    if (!session.isDone && !session.wasCanceled) {
      session.problems.push('it never ends');
    }
    checkCallbacks(session, plan);
    const bytes = Buffer.concat(session.chunks);
    const html = bytes.toString('utf8');
    const marks = session.marks
      .filter(mark => mark < bytes.length)
      .map(mark => bytes.subarray(0, mark).toString('utf8').length);
    return {
      mode: plan.mode,
      html:
        session.didFail || session.wasCanceled || !session.isDone ? null : html,
      partialHTML: html,
      marks,
      log: session.log,
      headers: session.headers,
      formState: session.app.formState,
      problems: session.problems,
      consoleErrors: i === 0 ? consoleErrors : [],
      didFail: session.didFail,
      wasCanceled: session.wasCanceled,
      canAbort: session.didAbort,
      wasAborted: session.log.includes('abort'),
      hasBootScript:
        plan.mode !== 'string' &&
        plan.options.bootstrapScriptContent !== undefined,
      counts: session.counts,
      app: session.app,
      signals: session.signals,
    };
  });
}

module.exports = {
  AVAILABLE_MODES,
  MODES,
  PLATFORM,
  SlowDestination,
  loadServerVersion,
  createPlan,
  runServer,
};

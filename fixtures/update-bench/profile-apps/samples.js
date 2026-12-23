'use strict';

// Reads what perf, V8 and the browser wrote down about one run, and says for each
// sample what the page was doing.

const fs = require('fs');
const {spawn} = require('child_process');
const readline = require('readline');

// What the browser does, from the innermost of its own events around a sample. What's
// not here only passes on to the event around it.
const EVENTS = [
  [
    'garbage collection',
    /^(V8\.)?GC_|^(Minor|Major)GC|^V8\.GC|^BlinkGC|^CppGC|^ThreadState/,
  ],
  // V8 does this on another thread, unless it runs with --single-threaded.
  [
    'optimizing',
    /^V8\.(Optimize|Maglev|TF|MarkCandidates|Concurrent|Recompile|Install|Turbo|GetOptimized|Turbofan)/,
  ],
  [
    'compiling',
    /^V8\.(Compile|Parse|PreParse|Finalize|Deopt|Baseline|Sparkplug|BytecodeBudget)|^v8\.(compile|parse)|^EvaluateScript$|^V8\.ScriptCompiler/,
  ],
  [
    'style',
    /^(UpdateLayoutTree|RecalculateStyles|ScheduleStyleRecalculation|InvalidateLayout|ParseAuthorStyleSheet|StyleRecalc|Animation)/,
  ],
  ['layout', /^(Layout|HitTest|IntersectionObserver)/],
  [
    'paint',
    /^(PrePaint|Paint|Layerize|Commit|UpdateLayer|CompositeLayers|RasterTask|UpdateLayerTree)/,
  ],
];
const SCRIPT_EVENTS =
  /^(FunctionCall|EventDispatch|v8\.callFunction|RunMicrotasks|v8\.run|TimerFire|FireAnimationFrame|EvaluateScript|V8\.Execute|XHR)/;

function readTrace(file, processId) {
  const {traceEvents} = JSON.parse(fs.readFileSync(file, 'utf8'));
  const main = traceEvents.find(
    ({name, pid, args}) =>
      name === 'thread_name' &&
      pid === processId &&
      args.name === 'CrRendererMain'
  ).tid;
  const marks = {};
  const events = [];
  const counts = {};
  for (const event of traceEvents) {
    if (event.pid !== processId) {
      continue;
    }
    if (
      /blink.user_timing/.test(event.cat) &&
      event.name.startsWith('phase:')
    ) {
      marks[event.name.slice(6)] = event.ts;
    }
    if (event.tid === main && event.ph === 'X' && event.dur > 0) {
      const kind = EVENTS.find(([, pattern]) => pattern.test(event.name))?.[0];
      const isScript = SCRIPT_EVENTS.test(event.name);
      // Compiling a script and running it are both in EvaluateScript.
      const what =
        event.name === 'EvaluateScript'
          ? 'script'
          : (kind ?? (isScript ? 'script' : null));
      if (what !== null) {
        events.push({
          start: event.ts,
          end: event.ts + event.dur,
          what,
          name: event.name,
          type: event.args?.data?.type,
          // How many elements it was about.
          amount:
            event.args?.elementCount ??
            event.args?.beginData?.dirtyObjects ??
            0,
        });
      }
    }
  }
  // An event comes after the one around it.
  events.sort((a, b) => a.start - b.start || b.end - a.end);
  return {main, marks, events, counts};
}

// What V8 compiled, and when. Code can be collected, and other code is then at the
// same address, so this looks for the latest one before a sample.
function readCode(folder, processId) {
  const buffer = fs.readFileSync(`${folder}/jit-${processId}.dump`);
  const code = [];
  let offset = buffer.readUInt32LE(8);
  while (offset + 16 <= buffer.length) {
    const type = buffer.readUInt32LE(offset);
    const size = buffer.readUInt32LE(offset + 4);
    // V8 can stop in the middle of the last one.
    if (size === 0 || offset + size > buffer.length) {
      break;
    }
    if (type === 0) {
      const time = Number(buffer.readBigUInt64LE(offset + 8)) / 1e3;
      const start = Number(buffer.readBigUInt64LE(offset + 32));
      const length = Number(buffer.readBigUInt64LE(offset + 40));
      const end = buffer.indexOf(0, offset + 56);
      code.push({
        time,
        start,
        end: start + length,
        name: buffer.toString('utf8', offset + 56, end),
      });
    }
    offset += size;
  }
  // Built-in functions are only in this one.
  for (const line of fs
    .readFileSync(`${folder}/perf.map`, 'utf8')
    .split('\n')) {
    const match =
      /^(\w+) (\w+) ((?:Builtin|BytecodeHandler|Stub|RegExp).*)$/.exec(line);
    if (match) {
      const start = parseInt(match[1], 16);
      code.push({
        time: 0,
        start,
        end: start + parseInt(match[2], 16),
        name: match[3],
      });
    }
  }
  return code;
}

// Finds code by pages of 4 KB.
function createFinder(code) {
  const pages = new Map();
  for (const entry of code) {
    for (
      let page = Math.floor(entry.start / 4096);
      page <= Math.floor(entry.end / 4096);
      page++
    ) {
      let entries = pages.get(page);
      if (entries === undefined) {
        pages.set(page, (entries = []));
      }
      entries.push(entry);
    }
  }
  return (address, time) => {
    let found = null;
    for (const entry of pages.get(Math.floor(address / 4096)) ?? []) {
      if (
        address >= entry.start &&
        address < entry.end &&
        entry.time <= time &&
        (found === null || entry.time >= found.time)
      ) {
        found = entry;
      }
    }
    return found;
  };
}

// Line of the bundle -> file. esbuild writes the name of each file above its code.
function readModules(script) {
  const lines = script.split('\n');
  const files = [];
  let current = '';
  for (let i = 0; i < lines.length; i++) {
    const match = /^ {0,2}\/\/ (\S+\.(?:[cm]?[jt]sx?|json))$/.exec(lines[i]);
    if (match) {
      current = match[1];
    }
    files[i + 1] = current;
  }
  return files;
}

const isReact = file =>
  /\/(react|react-dom|scheduler)\/(cjs\/|esm\/|index|client|jsx)/.test(file) &&
  !/node_modules/.test(file);

// Whether the code at an offset of a bundle is React's.
function createOwnerFinder(script) {
  const modules = readModules(script);
  const starts = [0];
  for (
    let i = script.indexOf('\n');
    i !== -1;
    i = script.indexOf('\n', i + 1)
  ) {
    starts.push(i + 1);
  }
  return offset => {
    let low = 0;
    let high = starts.length - 1;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (starts[middle] <= offset) {
        low = middle;
      } else {
        high = middle - 1;
      }
    }
    return isReact(modules[low + 1] ?? '');
  };
}

const TIERS = {
  '*': 'TurboFan',
  '+': 'Maglev',
  '^': 'Sparkplug',
  '~': 'Ignition',
};

// Whose a function is, from the line where it starts in the bundle.
function describeFunction(name, isInApp, line, modules) {
  const file = modules[line] ?? '';
  return {
    // Playwright has its own functions in the page.
    kind: !isInApp
      ? 'harness'
      : isReact(file)
        ? 'React'
        : /define-app|realistic-app\.js/.test(file)
          ? 'harness'
          : 'app',
    name: name || '(anonymous)',
    file,
    line,
  };
}

// JS:*name file:line:column, or only :line:column.
function describeCode(entry, modules) {
  if (entry.description !== undefined) {
    return entry.description;
  }
  const match =
    /^(?:JS|Function|Script|Eval|LazyCompile|Handler):?([*+^~])?'?(\S*) (.*?):(\d+):(\d+)$/.exec(
      entry.name
    );
  let result;
  if (match === null) {
    result = {kind: 'builtin', name: entry.name.replace(/^Builtin:/, '')};
  } else {
    result = {
      ...describeFunction(
        match[2],
        match[3].endsWith('app.js'),
        Number(match[4]),
        modules
      ),
      tier: TIERS[match[1]] ?? 'other',
    };
  }
  entry.description = result;
  return result;
}

// Calls back with {phase, what, frames, time} for each sample of the main thread, and
// with only a thread for the others. `frames` start at the innermost.
async function readSamples(folder, processId, callback) {
  const {main, marks, events} = readTrace(`${folder}/trace.json`, processId);
  const find = createFinder(readCode(folder, processId));
  const modules = readModules(fs.readFileSync(`${folder}/app.js`, 'utf8'));
  const phases = Object.entries(marks).sort((a, b) => a[1] - b[1]);
  const child = spawn(
    'perf',
    ['script', '-i', `${folder}/perf.data`, '-F', 'tid,time,event,ip', '--ns'],
    {stdio: ['ignore', 'pipe', 'ignore']}
  );
  const open = [];
  let next = 0;
  let sample = null;
  let last = 0;
  const finish = () => {
    if (sample === null) {
      return;
    }
    const {tid, time, addresses, counter} = sample;
    let phase = null;
    for (const [name, start] of phases) {
      if (time >= start) {
        phase = name;
      }
    }
    if (tid !== main) {
      callback({phase, counter, thread: tid});
      return;
    }
    if (time < last) {
      throw new Error('The samples are not in order.');
    }
    last = time;
    while (next < events.length && events[next].start <= time) {
      while (
        open.length > 0 &&
        open[open.length - 1].end < events[next].start
      ) {
        open.pop();
      }
      open.push(events[next++]);
    }
    while (open.length > 0 && open[open.length - 1].end < time) {
      open.pop();
    }
    const event = open[open.length - 1];
    const frames = [];
    let isNative = false;
    for (let i = 0; i < addresses.length; i++) {
      const entry = find(addresses[i], time);
      if (entry === null) {
        isNative ||= i === 0;
      } else {
        frames.push(describeCode(entry, modules));
      }
    }
    const isHandled = events.length > 0 && event !== undefined;
    callback({
      phase,
      counter,
      time,
      what: isHandled ? event.what : 'nothing',
      event: isHandled ? event : null,
      isNative,
      // Only if it's in script, because the stack can go on to what called the event.
      frames,
    });
  };
  for await (const line of readline.createInterface({input: child.stdout})) {
    const header = /^\s*(\d+)\s+([\d.]+):\s*([\w.-]+)/.exec(line);
    if (header) {
      finish();
      sample = {
        tid: Number(header[1]),
        time: Number(header[2]) * 1e6,
        counter: header[3],
        addresses: [],
      };
    } else if (sample !== null && line.trim() !== '') {
      sample.addresses.push(parseInt(line, 16));
    }
  }
  finish();
  return {marks, modules, events};
}

module.exports = {
  readSamples,
  readModules,
  describeFunction,
  isReact,
  createOwnerFinder,
};

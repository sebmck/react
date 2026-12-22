'use strict';

/**
 * Shows why a random app behaves differently in two builds of React.
 *
 * compare-apps finds an app that differs, but not where React went another way.
 * This runs the same app again with both builds, writes down what each of them
 * does to one component, and prints the difference.
 *
 * How to run it
 *
 *   yarn trace-app <build a> <build b> <seed> [features] [options]
 *
 *   Use the seed and the features that compare-apps found, because the features
 *   change the app too. INTERRUPT_TWICE=1 and DEV=1 also work like there.
 *
 *   --component r/2/5   What happens to this component. compare-apps prints
 *                       these paths in its steps and in the log.
 *   --functions a,b     Every call to these functions of React, with their
 *                       arguments and result. With --component, only the calls
 *                       that get a fiber of it, or no fiber at all.
 *   --steps 4           Another step than the first one that's different. Also a
 *                       range like 2-4, or all.
 *
 *   It needs a component, functions, or both.
 *
 * Reading the result
 *
 *   -  Only in a.
 *   +  Only in b.
 *
 *   A line that's indented happened during the one above it. What comes after
 *   the arrow was only known at the end of the call.
 *
 *   A component has more than one fiber: the one that picks its kind (Node), its
 *   own, and those of what it returns, up to the next component with a path.
 *
 *   Lines that start with "app:" are from the app and not from React. These are
 *   the effects, refs and lifecycles that compare-apps compares.
 *
 * How it works
 *
 *   It copies both builds to a temporary folder. There, it parses React DOM and
 *   wraps functions by their name. If one that it needs doesn't exist or has
 *   other parameters, it stops and says so.
 *
 * What it can't show
 *
 *   - Functions that the compiler inlined, and variables inside of functions.
 *   - Names of lanes, flags and kinds of fibers that have another number in an
 *     older build. They come from the source of this checkout.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const {parseArgs} = require('util');
// These come from the root of the repository.
const hermesParser = require('hermes-parser');
const {diffLinesRaw} = require('jest-diff');
const {findBuilds} = require('./builds');
const {
  loadVersion,
  runApp,
  findDifference,
  printDifference,
  parseFeatures,
} = require('./compare-apps');

const RECONCILER = path.join(__dirname, '../../packages/react-reconciler/src');
const REACT_DOM_FILE =
  process.env.DEV === '1'
    ? 'react-dom/cjs/react-dom-client.development.js'
    : 'react-dom/cjs/react-dom-client.production.js';

// Something that the person who runs this can fix, so it's printed without a stack.
class TraceError extends Error {}

// -----------------------------------------------------------------------------
// Names for numbers
// -----------------------------------------------------------------------------

// Compiled code only has numbers, so their names are read from the source. This
// skips constants that are made of others, like masks.
function readConstants(file) {
  const code = fs.readFileSync(path.join(RECONCILER, file), 'utf8');
  const constants = new Map();
  for (const statement of hermesParser.parse(code).body) {
    const declaration =
      statement.type === 'ExportNamedDeclaration'
        ? statement.declaration
        : statement;
    if (declaration && declaration.type === 'VariableDeclaration') {
      for (const {id, init} of declaration.declarations) {
        if (init && typeof init.value === 'number') {
          constants.set(id.name, init.value);
        }
      }
    }
  }
  return constants;
}

// Returns names by number. Only the listed ones, or all of them.
function readNames(file, wanted) {
  const constants = readConstants(file);
  const names = new Map();
  for (const name of wanted || constants.keys()) {
    if (!constants.has(name)) {
      throw new TraceError(`${file} doesn't have a number called ${name}.`);
    }
    names.set(constants.get(name), name);
  }
  return names;
}

const isSingleBit = number => number !== 0 && (number & (number - 1)) === 0;

function readBitNames(file, rename = name => name) {
  const names = new Map();
  readConstants(file).forEach((number, name) => {
    if (isSingleBit(number)) {
      names.set(number >>> 0, rename(name));
    }
  });
  return names;
}

const laneNames = readBitNames('ReactFiberLane.js', name =>
  name.replace('Lane', '')
);
const hookFlagNames = readBitNames('ReactHookEffectTags.js');
const flagNames = readBitNames('ReactFiberFlags.js', name => {
  // These bits have two meanings. The first one is only for hydration and for
  // React Native, which these apps don't have.
  switch (name) {
    case 'ForceClientRender':
      return 'HostUpdate';
    case 'Cloned':
      return 'DirectUpdate';
    default:
      return name;
  }
});
const tagNames = readNames('ReactWorkTags.js');
const resumedStatusNames = readNames('ReactFiberPausedRender.js', [
  'RenderNormally',
  'AlreadyComplete',
  'ContinueWithChildren',
  'RenderFromCurrent',
]);
const directUpdateStatusNames = readNames('ReactFiberDirectUpdates.js', [
  'Unchanged',
  'UpdatedDirectly',
  'NeedsFiber',
  'AlwaysNeedsFiber',
]);

function nameBits(number, names) {
  const result = [];
  for (let i = 0; i < 32; i++) {
    const bit = (1 << i) >>> 0;
    if ((number & bit) !== 0) {
      result.push(names.get(bit) || `bit ${i}`);
    }
  }
  return result.join(' ') || 'none';
}

const nameLanes = lanes => nameBits(lanes, laneNames);
const nameFlags = flags => nameBits(flags, flagNames);

// -----------------------------------------------------------------------------
// Describing fibers and other values
// -----------------------------------------------------------------------------

function isFiber(value) {
  return (
    value !== null &&
    typeof value === 'object' &&
    typeof value.tag === 'number' &&
    'pendingProps' in value &&
    'memoizedState' in value
  );
}

// All components of the app get their path as the prop `id`. What they return
// doesn't have one, so it belongs to the nearest parent that does.
function getComponentPath(fiber) {
  for (let parent = fiber; parent !== null; parent = parent.return) {
    const props = parent.pendingProps || parent.memoizedProps;
    if (props && typeof props.id === 'string') {
      return props.id;
    }
  }
  return null;
}

function getFiberName({tag, type}) {
  if (typeof type === 'string') {
    return `<${type}>`;
  }
  if (typeof type === 'function') {
    return type.name;
  }
  if (type && typeof type.type === 'function') {
    return `memo(${type.type.name})`;
  }
  return (tagNames.get(tag) || `tag ${tag}`).replace('Component', '');
}

// The part of the state that explains what a fiber shows.
function describeState({tag, memoizedState}) {
  switch (tagNames.get(tag)) {
    case 'FunctionComponent':
    case 'SimpleMemoComponent':
      // The number that updates increase is always in the first hook.
      return memoizedState && typeof memoizedState.memoizedState === 'number'
        ? `state ${memoizedState.memoizedState}`
        : null;
    case 'ClassComponent':
      return memoizedState && typeof memoizedState.count === 'number'
        ? `state ${memoizedState.count}`
        : null;
    case 'SuspenseComponent':
      return memoizedState === null ? 'shows its children' : 'shows a fallback';
    case 'OffscreenComponent':
      return memoizedState === null ? 'visible' : 'hidden';
    default:
      return null;
  }
}

function describeValueProp({memoizedProps, pendingProps}) {
  const next = pendingProps && pendingProps.value;
  const previous = memoizedProps && memoizedProps.value;
  if (typeof next !== 'number') {
    return null;
  }
  return typeof previous === 'number' && previous !== next
    ? `value ${previous} to ${next}`
    : `value ${next}`;
}

function describeFiber(fiber, tracedPath) {
  const componentPath = getComponentPath(fiber);
  const details = [describeValueProp(fiber), describeState(fiber)];
  const shown = details.filter(detail => detail !== null).join(', ');
  return (
    getFiberName(fiber) +
    (componentPath === null || componentPath === tracedPath
      ? ''
      : ` in ${componentPath}`) +
    (shown === '' ? '' : ` (${shown})`)
  );
}

function describeLanesOfFiber({lanes, childLanes}) {
  return `lanes: ${nameLanes(lanes)}, below: ${nameLanes(childLanes)}`;
}

function describeFlagsOfFiber({flags, subtreeFlags}) {
  return `flags: ${nameFlags(flags)}, below: ${nameFlags(subtreeFlags)}`;
}

function describeError(error) {
  if (error && typeof error.then === 'function') {
    return 'a promise';
  }
  const message = String((error && error.message) || error);
  return JSON.stringify(message.split('\n')[0].slice(0, 60));
}

// What a number means depends on the name of its parameter or function.
function describeValue(name, value, tracedPath) {
  if (typeof value === 'number') {
    if (/lanes?$/i.test(name)) {
      return nameLanes(value);
    }
    return /flags$/i.test(name) ? nameFlags(value) : String(value);
  }
  if (typeof value === 'string') {
    return JSON.stringify(value.slice(0, 40));
  }
  if (typeof value === 'function') {
    return `function ${value.name}`.trim();
  }
  if (value === null || typeof value !== 'object') {
    return String(value);
  }
  if (isFiber(value)) {
    return describeFiber(value, tracedPath);
  }
  if (Array.isArray(value)) {
    return `array of ${value.length}`;
  }
  return 'pendingLanes' in value ? 'root' : 'object';
}

// -----------------------------------------------------------------------------
// What's traced
// -----------------------------------------------------------------------------

// Each of these describes the calls to one function of React:
//
//   params    The parameters that it uses. A function with the same name and
//             without these is another one.
//   fiber     The parameter with the fiber that the call is about.
//   before    What to print, from the arguments by name.
//   after     What to add once the call is done.
//   isShown   Whether to print it, if that's only known once the call is done.
//   optional  Builds can be without it, because not every version of React works
//             like this. The others have to be there, so that a function with a
//             new name doesn't look like something that didn't happen.

// What happens to the whole root. They're always printed, because they say which
// render or commit the rest belongs to.
const ROOT_EVENTS = {
  prepareFreshStack: {
    params: ['root', 'lanes'],
    before: ({lanes}) => `START A RENDER of ${nameLanes(lanes)}`,
  },
  markRootSuspended: {
    params: ['suspendedLanes'],
    before: ({suspendedLanes}) =>
      `THE RENDER SUSPENDS, ${nameLanes(suspendedLanes)}`,
  },
  commitRoot: {
    params: ['root', 'lanes'],
    before: ({lanes}) => `COMMIT ${nameLanes(lanes)}`,
    after: ({root}) => `left on the root: ${nameLanes(root.pendingLanes)}`,
  },
};

// Commits call one of these for each fiber that they visit. Its flags aren't
// repeated here, because `complete` shows them, and other flags in one build would
// make all of these lines look different.
function createCommitEvent(description, fiber) {
  return {
    params: [fiber],
    fiber,
    before: (args, describe) => `${description} ${describe(args[fiber])}`,
  };
}

function createHookEffectsEvent(description) {
  return {
    params: ['flags', 'finishedWork'],
    fiber: 'finishedWork',
    before: ({flags, finishedWork}, describe) =>
      `${description} ${describe(finishedWork)}, ` +
      `those with ${nameBits(flags, hookFlagNames)}`,
  };
}

// A fiber without work of its own is updated through a list on one of its
// parents. Which entries a call handles is only known once it's done.
function getListedFibers({finishedWork, start}, end) {
  const list = [finishedWork.stateNode, finishedWork.updateQueue].find(
    Array.isArray
  );
  return list === undefined ? [] : list.slice(start, end).filter(isFiber);
}

function createListEvent(description) {
  return {
    params: ['finishedWork', 'start'],
    fiber: 'finishedWork',
    optional: true,
    getFibers: args => getListedFibers(args),
    before: ({finishedWork}, describe) =>
      `${description} through the list of ${describe(finishedWork)}`,
    isShown: (args, result, belongs) =>
      getListedFibers(
        args,
        typeof result === 'number' ? result : undefined
      ).some(belongs),
  };
}

const COMPONENT_EVENTS = {
  scheduleUpdateOnFiber: {
    params: ['fiber', 'lane'],
    fiber: 'fiber',
    before: ({fiber, lane}, describe) =>
      `get an update of ${describe(fiber)} in ${nameLanes(lane)}`,
  },

  // Rendering
  beginWork: {
    params: ['workInProgress'],
    fiber: 'workInProgress',
    before: ({workInProgress}, describe) =>
      `begin ${describe(workInProgress)}, ` +
      describeLanesOfFiber(workInProgress),
    after: (args, result, describe) =>
      result === null
        ? 'nothing to begin below'
        : `next is ${describe(result)}`,
  },
  bailoutOnAlreadyFinishedWork: {
    params: ['workInProgress'],
    fiber: 'workInProgress',
    before: () => 'bail out',
    after: (args, result) =>
      result === null ? 'skip everything below' : 'continue with its children',
  },
  completeWork: {
    params: ['workInProgress'],
    fiber: 'workInProgress',
    before: ({workInProgress}, describe) =>
      `complete ${describe(workInProgress)}`,
    after: ({workInProgress}) => describeFlagsOfFiber(workInProgress),
  },
  throwException: {
    params: ['sourceFiber', 'value'],
    fiber: 'sourceFiber',
    before: ({sourceFiber, value}, describe) =>
      `${describe(sourceFiber)} threw ${describeError(value)}`,
  },
  unwindWork: {
    params: ['workInProgress'],
    fiber: 'workInProgress',
    before: ({workInProgress}, describe) =>
      `unwind ${describe(workInProgress)}`,
    after: (args, result) =>
      result === null ? 'go on with the parent' : 'begin it again',
  },
  getResumedWorkStatus: {
    params: ['workInProgress'],
    fiber: 'workInProgress',
    optional: true,
    before: ({workInProgress}, describe) =>
      `resume ${describe(workInProgress)}`,
    after: (args, result) => resumedStatusNames.get(result) || result,
    isShown: (args, result) =>
      resumedStatusNames.get(result) !== 'RenderNormally',
  },
  updateElement: {
    params: ['fiber', 'nextProps', 'updates'],
    fiber: 'fiber',
    optional: true,
    before: ({fiber}, describe) => `compare ${describe(fiber)}`,
    after: (args, result) => directUpdateStatusNames.get(result) || result,
  },
  renderWork: {
    params: ['work'],
    fiber: 'work',
    optional: true,
    before: ({work}, describe) => `render early ${describe(work)}`,
    after: (args, early) =>
      early.didThrow
        ? `threw ${describeError(early.error)}`
        : early.thenables !== null
          ? 'suspended'
          : early.didBailOut
            ? 'bailed out'
            : 'done',
  },
  takeEarlyRender: {
    params: ['workInProgress'],
    fiber: 'workInProgress',
    optional: true,
    before: ({workInProgress}, describe) =>
      `take the early render of ${describe(workInProgress)}`,
    isShown: (args, result) => result !== null,
  },

  // Committing
  commitDeletionEffectsOnFiber: createCommitEvent('remove', 'deletedFiber'),
  commitMutationEffectsOnFiber: createCommitEvent(
    'mutation phase of',
    'finishedWork'
  ),
  commitLayoutEffectOnFiber: createCommitEvent(
    'layout phase of',
    'finishedWork'
  ),
  commitPassiveUnmountOnFiber: createCommitEvent(
    'passive unmount',
    'finishedWork'
  ),
  commitPassiveMountOnFiber: createCommitEvent('passive mount', 'finishedWork'),
  commitDirectUpdates: createListEvent('mutation phase'),
  commitDirectLayoutEffects: createListEvent('layout phase'),
  commitDirectPassiveEffects: {
    ...createListEvent('passive phase'),
    // One function does both phases.
    before: ({finishedWork, isUnmount}, describe) =>
      `passive ${isUnmount ? 'unmount' : 'mount'} through the list of ` +
      describe(finishedWork),
  },
  commitHookEffectListUnmount: createHookEffectsEvent('clean up effects of'),
  commitHookEffectListMount: createHookEffectsEvent('run effects of'),

  // Hiding and showing again what's in Suspense or Activity
  recursivelyTraverseDisappearLayoutEffects: createCommitEvent(
    'hide layout effects below',
    'parentFiber'
  ),
  recursivelyTraverseReappearLayoutEffects: createCommitEvent(
    'show layout effects below',
    'parentFiber'
  ),
  recursivelyTraverseDisconnectPassiveEffects: createCommitEvent(
    'disconnect passive effects below',
    'parentFiber'
  ),
  recursivelyTraverseReconnectPassiveEffects: createCommitEvent(
    'reconnect passive effects below',
    'parentFiber'
  ),
};

const ALL_EVENTS = {...ROOT_EVENTS, ...COMPONENT_EVENTS};

// For functions from the command line that aren't in the table.
function createEventForAnyFunction(name) {
  return {
    getFibers: args => Object.values(args).filter(isFiber),
    before: (args, describe, describeAny) => {
      const list = Object.keys(args).map(
        param => `${param}: ${describeAny(param, args[param])}`
      );
      return `${name}(${list.join(', ')})`;
    },
    after: (args, result, describe, describeAny) =>
      result === undefined ? null : describeAny(name, result),
  };
}

// Returns null if it isn't the function that the table means.
function getKnownEvent(name, params) {
  const event = Object.hasOwn(ALL_EVENTS, name) ? ALL_EVENTS[name] : null;
  return event !== null && event.params.every(param => params.includes(param))
    ? event
    : null;
}

// -----------------------------------------------------------------------------
// Adding the calls to a build
// -----------------------------------------------------------------------------

// The compiler adds a suffix if a name is used twice, like in root$jscomp$0.
function removeSuffix(name) {
  return name.replace(/\$.*/, '');
}

// Returns all function declarations, with the block that each of them is in.
function findFunctions(program) {
  const functions = [];
  const visit = (node, block, depth) => {
    if (Array.isArray(node)) {
      node.forEach(child => visit(child, block, depth));
      return;
    }
    if (node === null || typeof node !== 'object' || !node.type) {
      return;
    }
    if (node.type === 'FunctionDeclaration') {
      functions.push({
        name: removeSuffix(node.id.name),
        compiledName: node.id.name,
        params: node.params.map(param => removeSuffix(param.name || '')),
        block,
        depth,
      });
    }
    const isBlock = node.type === 'Program' || node.type === 'BlockStatement';
    for (const key in node) {
      if (key !== 'parent') {
        visit(node[key], isBlock ? node : block, isBlock ? depth + 1 : depth);
      }
    }
  };
  visit(program, null, 0);
  return functions;
}

// Decides which functions of a build to wrap, and which ones it doesn't have.
function pickFunctions(functions, build, options) {
  const picked = new Set();
  const missing = [];
  const events = options.component === null ? ROOT_EVENTS : ALL_EVENTS;
  for (const name in events) {
    const matching = functions
      .filter(
        ({name: other, params}) =>
          other === name && getKnownEvent(name, params) !== null
      )
      .sort((a, b) => a.depth - b.depth);
    if (matching.length > 0) {
      picked.add(matching[0]);
    } else if (events[name].optional) {
      missing.push(name);
    } else {
      throw new TraceError(
        `${build.name} has no function ${name}` +
          `(${events[name].params.join(', ')}). If it has another name or other ` +
          'parameters now, change the table in trace-app.js.'
      );
    }
  }
  for (const name of options.functions) {
    const matching = functions.filter(other => other.name === name);
    matching.forEach(match => picked.add(match));
    if (matching.length === 0) {
      missing.push(name);
    }
  }
  return {picked: [...picked], missing};
}

// Function declarations can be assigned to. So this wraps them at the start of the
// block that they're in, where they exist already, and nothing else has to change.
// All calls by name then go through the wrapper.
function wrapFunctions(code, picked) {
  const wrappersByPosition = new Map();
  for (const {name, compiledName, params, block} of picked) {
    const [position] = block.body.find(node => !node.directive).range;
    const wrapper =
      `${compiledName} = globalThis.traceReactFunction(` +
      `${JSON.stringify(name)}, ${JSON.stringify(params)}, ${compiledName});\n`;
    wrappersByPosition.set(
      position,
      (wrappersByPosition.get(position) || '') + wrapper
    );
  }
  let result = code;
  // From the end, so that the other positions stay correct.
  for (const position of [...wrappersByPosition.keys()].sort((a, b) => b - a)) {
    result =
      result.slice(0, position) +
      wrappersByPosition.get(position) +
      result.slice(position);
  }
  return result;
}

function readBuild(build) {
  const file = path.join(build.root, REACT_DOM_FILE);
  if (!fs.existsSync(file)) {
    throw new TraceError(
      `There's no ${file}. Development builds need DEV=1, and others can't have it.`
    );
  }
  const code = fs.readFileSync(file, 'utf8');
  return {
    code,
    functions: findFunctions(hermesParser.parse(code, {sourceType: 'script'})),
  };
}

// Writes a copy of the build with the calls in it. The build itself stays the same.
async function loadTracedVersion(name, build, {code, picked}, temporaryFolder) {
  const folder = path.join(temporaryFolder, name);
  for (const packageName of ['react', 'react-dom', 'scheduler']) {
    fs.cpSync(
      path.join(build.root, packageName),
      path.join(folder, packageName),
      {
        recursive: true,
      }
    );
  }
  fs.writeFileSync(
    path.join(folder, REACT_DOM_FILE),
    wrapFunctions(code, picked)
  );
  return loadVersion(name, folder);
}

// Without this, a wrong name would look like a function that's never called.
function checkRequestedFunctions(names, functionsA, functionsB) {
  const available = new Set(
    [...functionsA, ...functionsB].map(({name}) => name)
  );
  for (const name of names) {
    if (!available.has(name)) {
      const similar = [...available].filter(other =>
        other.toLowerCase().includes(name.toLowerCase())
      );
      throw new TraceError(
        `None of the builds has a function called ${name}. The compiler inlines ` +
          'some of them, so try the one that calls it.' +
          (similar.length > 0
            ? `\nSimilar names: ${similar.slice(0, 10).join(', ')}`
            : '')
      );
    }
  }
}

// -----------------------------------------------------------------------------
// Running the app
// -----------------------------------------------------------------------------

// Collects what happens in one run, as lines with the step that they're from.
function createTrace(component) {
  const lines = [];
  const seenPaths = new Set();
  let session = null;
  let depth = 0;

  const describe = fiber => describeFiber(fiber, component);
  const describeAny = (name, value) => describeValue(name, value, component);
  const belongs = fiber => {
    const componentPath = getComponentPath(fiber);
    seenPaths.add(componentPath);
    return component === null || componentPath === component;
  };

  function addLine(text) {
    // The steps that are done are saved, so their number is the current one.
    const line = {step: session.steps.length, depth, text};
    lines.push(line);
    return line;
  }

  function traceCall(event, args, call) {
    const fibers = event.getFibers
      ? event.getFibers(args)
      : event.fiber
        ? [args[event.fiber]]
        : [];
    if (fibers.length > 0 ? !fibers.some(belongs) : event.fiber) {
      return call();
    }
    const line = addLine(event.before(args, describe, describeAny));
    depth++;
    let result;
    try {
      result = call();
    } catch (error) {
      line.text += ` -> threw ${describeError(error)}`;
      throw error;
    } finally {
      depth--;
    }
    if (event.isShown && !event.isShown(args, result, belongs)) {
      const index = lines.lastIndexOf(line);
      lines.splice(index, 1);
      for (let i = index; i < lines.length; i++) {
        lines[i].depth--;
      }
      return result;
    }
    const outcome = event.after
      ? event.after(args, result, describe, describeAny)
      : null;
    if (outcome !== null) {
      line.text += ` -> ${outcome}`;
    }
    return result;
  }

  return {
    lines,
    seenPaths,

    wrapFunction(name, params, original) {
      const event =
        getKnownEvent(name, params) || createEventForAnyFunction(name);
      // A proxy, so that constructors and properties of functions still work.
      return new Proxy(original, {
        apply(target, thisArgument, argumentList) {
          const args = {};
          params.forEach((param, i) => {
            args[param] = argumentList[i];
          });
          return traceCall(event, args, () =>
            Reflect.apply(target, thisArgument, argumentList)
          );
        },
      });
    },

    // Also writes down what the components of the app do, so that it's in the right
    // place between what React does.
    start(newSession) {
      session = newSession;
      if (component === null) {
        return;
      }
      const {log} = session.app;
      log.push = message => {
        if (message.split(' ').includes(component)) {
          addLine('app: ' + message);
        }
        return Array.prototype.push.call(log, message);
      };
      const {Scheduler} = session;
      session.Scheduler = {
        ...Scheduler,
        // Every component calls this when it renders.
        log(id) {
          if (id === component) {
            addLine('app: render');
          } else if (id === component + '!') {
            addLine('app: render the child that can suspend');
          }
          Scheduler.log(id);
        },
      };
    },
  };
}

async function runWithTrace(version, options) {
  const trace = createTrace(options.component);
  globalThis.traceReactFunction = trace.wrapFunction;
  try {
    const run = await runApp(version, options.seed, {
      features: options.features,
      interruptTwice: options.interruptTwice,
      onStart: trace.start,
    });
    return {run, trace};
  } finally {
    delete globalThis.traceReactFunction;
  }
}

// -----------------------------------------------------------------------------
// Printing the result
// -----------------------------------------------------------------------------

function getLinesOfStep({trace}, step) {
  return trace.lines
    .filter(line => line.step === step)
    .map(({depth, text}) => '  '.repeat(depth) + text);
}

function printStep(resultA, resultB, step) {
  const {description} = resultA.run.steps[step] || resultB.run.steps[step];
  console.log(`\nStep ${step}: ${description}\n`);
  const linesA = getLinesOfStep(resultA, step);
  const linesB = getLinesOfStep(resultB, step);
  if (linesA.length === 0 && linesB.length === 0) {
    console.log('  Nothing that was traced happened.');
    return;
  }
  const signs = {'-1': '-', 0: ' ', 1: '+'};
  for (const {0: change, 1: line} of diffLinesRaw(linesA, linesB)) {
    console.log(`${signs[change]} ${line}`);
  }
}

function getStepsToPrint(steps, difference, stepCount) {
  if (steps === null) {
    if (difference === null) {
      throw new TraceError(
        'Both builds did the same, so there is no step to show. ' +
          'Use --steps to pick one.'
      );
    }
    return [difference.stepIndex];
  }
  const {first, last} = steps;
  if (first >= stepCount) {
    throw new TraceError(`The last step of this app is ${stepCount - 1}.`);
  }
  const end = Math.min(last, stepCount - 1);
  return Array.from({length: end - first + 1}, (_, i) => first + i);
}

// -----------------------------------------------------------------------------
// The command
// -----------------------------------------------------------------------------

function parseSteps(text) {
  if (text === undefined) {
    return null;
  }
  if (text === 'all') {
    return {first: 0, last: Infinity};
  }
  const match = /^(\d+)(?:-(\d+))?$/.exec(text);
  const first = match ? Number(match[1]) : NaN;
  const last = match && match[2] !== undefined ? Number(match[2]) : first;
  if (!(first <= last)) {
    throw new TraceError(
      '--steps has to be a number, a range like 2-4, or all.'
    );
  }
  return {first, last};
}

function parseOptions() {
  let parsed;
  try {
    parsed = parseArgs({
      allowPositionals: true,
      options: {
        component: {type: 'string'},
        functions: {type: 'string'},
        steps: {type: 'string'},
      },
    });
  } catch (error) {
    throw new TraceError(error.message);
  }
  const {component = null, functions = '', steps} = parsed.values;
  const [folderA, folderB, seedText, features = 'none'] = parsed.positionals;
  const seed = Number(seedText);
  if (!(Number.isInteger(seed) && seed >= 1)) {
    throw new TraceError(
      'Usage: yarn trace-app <build a> <build b> <seed> [features] ' +
        '[--component <path>] [--functions <names>] [--steps <steps>]\n' +
        'See the top of the file for what these are.'
    );
  }
  const names = functions.split(',').filter(name => name !== '');
  if (component === null && names.length === 0) {
    throw new TraceError('It needs --component, --functions, or both.');
  }
  return {
    builds: findBuilds([folderA, folderB], {allowFastBuilds: true}),
    seed,
    features: parseFeatures(features),
    component,
    functions: names,
    steps: parseSteps(steps),
    interruptTwice: process.env.INTERRUPT_TWICE === '1',
  };
}

async function traceApp(options, temporaryFolder) {
  const names = ['a', 'b'];
  const sources = options.builds.map(readBuild);
  checkRequestedFunctions(
    options.functions,
    sources[0].functions,
    sources[1].functions
  );
  const results = [];
  for (let i = 0; i < names.length; i++) {
    const build = options.builds[i];
    const {code, functions} = sources[i];
    const {picked, missing} = pickFunctions(functions, build, options);
    console.log(`${names[i]}: ${build.root}`);
    if (missing.length > 0) {
      console.log(`   without these functions: ${missing.join(', ')}`);
    }
    const version = await loadTracedVersion(
      names[i],
      build,
      {code, picked},
      temporaryFolder
    );
    results.push(await runWithTrace(version, options));
  }

  const [resultA, resultB] = results;
  const {component} = options;
  if (
    component !== null &&
    !results.some(({trace}) => trace.seenPaths.has(component))
  ) {
    throw new TraceError(
      `This app never had a component ${component}. Its features have to be the ` +
        'same as in compare-apps.'
    );
  }
  const difference = findDifference(resultA.run, resultB.run);
  if (difference !== null) {
    printDifference({seed: options.seed, ...difference});
  }
  const stepCount = Math.max(
    resultA.run.steps.length,
    resultB.run.steps.length
  );
  for (const step of getStepsToPrint(options.steps, difference, stepCount)) {
    printStep(resultA, resultB, step);
  }
}

async function main() {
  let temporaryFolder = null;
  try {
    // This comes first, because some of the checks end the process.
    const options = parseOptions();
    temporaryFolder = fs.mkdtempSync(path.join(os.tmpdir(), 'trace-app-'));
    await traceApp(options, temporaryFolder);
  } catch (error) {
    if (!(error instanceof TraceError)) {
      throw error;
    }
    console.error(error.message);
    process.exitCode = 2;
  } finally {
    if (temporaryFolder !== null) {
      fs.rmSync(temporaryFolder, {recursive: true, force: true});
    }
  }
}

main();

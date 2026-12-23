'use strict';

// Makes React count how often it tries to update without fibers, and why that gives up.
// short-way.js reads the counts. Only use it in a copy of the repository, because it
// changes the source:
//
//   git clone --shared . /tmp/counted && node short-way-counters.js /tmp/counted
//
// It stops if the source has changed so that a counter doesn't fit anymore. These aren't
// counted: a transition that has to animate or wait, an update in hidden content that's put
// off, and a component that isn't on the page anymore.

const fs = require('fs');
const path = require('path');

const [folder] = process.argv.slice(2);
if (folder === undefined) {
  console.error('Usage: node short-way-counters.js <copy of the repository>');
  process.exit(1);
}
// Where a try can give up.
const PLACES = 42;
const RECONCILER = path.join(folder, 'packages/react-reconciler/src');

function edit(name, callback) {
  const file = path.join(RECONCILER, name);
  let source = fs.readFileSync(file, 'utf8');
  callback({
    get: () => source,
    set(next) {
      source = next;
    },
    // Replaces what's there exactly once, from a place on.
    replace(before, after, from = null) {
      const start = from === null ? 0 : source.indexOf(from);
      const index = start === -1 ? -1 : source.indexOf(before, start);
      if (
        index === -1 ||
        (from === null && source.indexOf(before, index + 1) !== -1)
      ) {
        throw new Error(`${name} doesn't have this once anymore:\n${before}`);
      }
      source =
        source.slice(0, index) + after + source.slice(index + before.length);
    },
  });
  fs.writeFileSync(file, source);
}

const COUNTERS = `
// Only for counting, see short-way-counters.js.
const shortWay: any = ((globalThis as any).__shortWay = {
  reset() {
    Object.assign(shortWay, {
      nodes: 0,
      entries: 0,
      renders: 0,
      reason: null,
      detail: null,
      tries: {},
      notStarted: {},
    });
  },
});
shortWay.reset();
let tryWithoutRoot: any = null;
function giveUp(reason: string, status: any): any {
  if (shortWay.reason === null) {
    const {detail} = shortWay;
    shortWay.reason = detail === null ? reason : reason + ' < ' + detail;
  }
  shortWay.detail = null;
  return status;
}
function startTry(): any {
  shortWay.reason = shortWay.detail = null;
  const {nodes, entries, renders} = shortWay;
  return {nodes, entries, renders};
}
function endTry(kind: string, start: any, didWork: boolean): void {
  const key = kind + ' | ' + (didWork ? 'worked' : shortWay.reason || 'other');
  const counts = (shortWay.tries[key] = shortWay.tries[key] || {
    times: 0,
    nodes: 0,
    entries: 0,
    renders: 0,
  });
  counts.times++;
  for (const name in start) {
    counts[name] += shortWay[name] - start[name];
  }
  shortWay.reason = null;
}
export function countNotStarted(reason: string): void {
  shortWay.notStarted[reason] = (shortWay.notStarted[reason] || 0) + 1;
}
`;

edit('ReactFiberDirectUpdates.js', file => {
  // Each place that gives up says where it is. What only passes that on doesn't.
  let name = '';
  let isAfterStart = false;
  let places = 0;
  const lines = file.get().split('\n');
  const marked = lines.map((line, i) => {
    const declared = /^(?:export )?function (\w+)/.exec(line);
    if (declared !== null) {
      name = declared[1];
      isAfterStart = isAfterStart || name === 'compareUnchanged';
    }
    if (
      !isAfterStart ||
      (name === 'updateInside' &&
        /parentsOfFailed\.add\(child\)/.test(lines[i - 1]))
    ) {
      return line;
    }
    const place = `${name}:${i + 1}`;
    let next = line
      .replace(
        'hasOwnWork(parent) ? NeedsFiber :',
        `hasOwnWork(parent) ? giveUp('${place}', NeedsFiber) :`
      )
      .replace(
        /^(\s*return |\s*[?:] )(NeedsFiber|AlwaysNeedsFiber)(;?)$/,
        `$1giveUp('${place}', $2)$3`
      )
      .replace(
        '? AlwaysNeedsFiber : NeedsFiber;',
        `? giveUp('${place}', AlwaysNeedsFiber) : giveUp('${place}', NeedsFiber);`
      );
    if (name === 'addChild' || name === 'canRemoveDirectly') {
      next = next.replace(
        /^(\s*)return false;$/,
        `$1return ((shortWay.detail = '${place}'), false);`
      );
    }
    places += next === line ? 0 : 1;
    return next;
  });
  // If this isn't right anymore, look if each new place is counted, or if one is gone.
  if (places !== PLACES) {
    throw new Error(`${places} places give up, and not ${PLACES}.`);
  }
  file.set(marked.join('\n'));
  const imports = [...file.get().matchAll(/^import [^;]*;\n/gm)].pop();
  const end = imports.index + imports[0].length;
  file.set(file.get().slice(0, end) + COUNTERS + file.get().slice(end));

  // How much was compared, listed and rendered.
  file.replace(
    'function compareUnchanged(fiber: Fiber): DirectUpdateStatus {\n',
    'function compareUnchanged(fiber: Fiber): DirectUpdateStatus {\n  shortWay.nodes++;\n'
  );
  file.replace(
    '): DirectUpdateStatus {\n',
    '): DirectUpdateStatus {\n  shortWay.nodes++;\n',
    'function updateNode('
  );
  file.replace(
    '  const update: ListedUpdate = {\n',
    '  shortWay.entries++;\n  const update: ListedUpdate = {\n'
  );
  file.replace(
    '  let work = renderEarly(',
    '  shortWay.renders++;\n  let work = renderEarly('
  );
  file.replace(
    '  }\n  comparedDepth = depth;',
    "    giveUp('compareNode, something threw', NeedsFiber);\n  }\n  comparedDepth = depth;"
  );

  // The try for one child, in a render with fibers.
  file.replace(
    '  const status = updateNode(child, nextProps, nextRef);\n',
    `  const start = startTry();
  const isKnown = parentsOfFailed.has(child);
  const status = updateNode(child, nextProps, nextRef);
  endTry(isKnown ? 'child that failed before' : 'child', start, status <= UpdatedDirectly);
`,
    'export function updateDirectly('
  );

  // The try without the root.
  const compare = 'export function compareOnlyComponent(';
  file.replace(
    '    return false;\n  }\n  startDirectUpdates(',
    "    countNotStarted('marked the last time');\n    return false;\n  }\n  startDirectUpdates(",
    compare
  );
  file.replace(
    '      expectFibersUpTo(parent, root);\n',
    "      expectFibersUpTo(parent, root);\n      countNotStarted('a parent that it cannot go through, tag ' + parent.tag);\n",
    compare
  );
  file.replace(
    '  updated.renderId = PermanentFiberId;\n',
    '  tryWithoutRoot = startTry();\n  updated.renderId = PermanentFiberId;\n',
    compare
  );
  file.replace(
    '    return null;\n  }\n',
    `    if (shortWay.reason === null && comparedStatus !== NeedsFiber) {
      shortWay.reason = comparedStatus === UpdatedDirectly ? 'the commit needs the root' : 'nothing changed';
    }
    return null;
  }
  endTry('without the root', tryWithoutRoot, true);
`,
    'export function takeOnlyUpdates('
  );
  const give = 'export function giveOnlyUpdates(';
  file.replace(
    '    keepEarlyRenders(firstUpdate);\n',
    "    endTry('without the root', tryWithoutRoot, false);\n    keepEarlyRenders(firstUpdate);\n",
    give
  );
  file.replace(
    '  finishDirectUpdates(workInProgressRoot);\n  return true;',
    "  endTry('the root commits it', tryWithoutRoot, true);\n  finishDirectUpdates(workInProgressRoot);\n  return true;",
    give
  );
});

edit('ReactFiberWorkLoop.js', file => {
  const perform = 'export function performOnlyUpdate(';
  file.replace(
    '  takeOnlyUpdates,\n',
    '  takeOnlyUpdates,\n  countNotStarted,\n'
  );
  file.replace(
    '    return false;\n  }\n  settlePermanentTree();',
    `    countNotStarted(
      getConcurrentlyUpdatedLanesForRoot(root) === NoLanes
        ? 'no update, a render goes on'
        : lanes === NoLanes
        ? 'nothing that fits'
        : root.pausedRenders !== null
          ? 'a paused render'
          : root.finishedRender !== null
            ? 'a finished render that waits'
            : pendingEffectsStatus !== NO_PENDING_EFFECTS
              ? 'effects that are pending'
              : workInProgressRoot !== null
                  ? 'a render that is going on'
                  : 'a commit that waits, or something else',
    );
    return false;
  }
  settlePermanentTree();`,
    perform
  );
  file.replace(
    '    return false;\n  }\n  const fiber',
    "    countNotStarted(getConcurrentlyUpdatedLanesForRoot(root) === NoLanes ? 'no update, a render goes on' : current.memoizedState.isDehydrated ? 'a dehydrated root' : 'older work in the same lanes');\n    return false;\n  }\n  const fiber",
    perform
  );
  file.replace(
    '  return (\n    fiber !== null &&',
    `  if (fiber === null) {
    countNotStarted('nobody knows what updated');
  } else if (fiber === current) {
    countNotStarted('several components with only the root around them');
  }
  return (
    fiber !== null &&`,
    perform
  );
});

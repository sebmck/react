'use strict';

// Says which part of React a function belongs to, from the file that it's in.

const {execFileSync} = require('child_process');

const PARTS = [
  ['children', /ReactChildFiber|DirectUpdates|DirectChildren|PlainElements/],
  [
    'hooks',
    /FiberHooks|FiberThenable|FiberCacheComponent|ReactHooks|FiberAct\b/,
  ],
  ['commit', /FiberCommit|PermanentTree|ReactDOMHostConfig|FiberConfigDOM/],
  ['effects', /FiberCommitEffects|CommitPassive/],
  ['props of nodes', /react-dom-bindings\/src\/client/],
  [
    'events',
    /react-dom-bindings\/src\/events|ReactDOMUpdatePriority|ReactEventPriorities/,
  ],
  [
    'scheduling',
    /packages\/scheduler|RootScheduler|FiberLane|WorkLoop|ConcurrentUpdates/,
  ],
  ['context', /NewContext|FiberStack|HostContext|TreeContext|LegacyContext/],
  [
    'render',
    /BeginWork|CompleteWork|UnwindWork|EarlyRender|PausedRender|ReactFiber|ClassComponent/,
  ],
  ['elements', /packages\/react\//],
  ['other', /./],
];
const FOLDERS = [
  'packages/react-reconciler/src',
  'packages/react-dom-bindings/src',
  'packages/react-dom/src',
  'packages/scheduler/src',
  'packages/react/src',
  'packages/shared',
];

function getParts(repository, commits) {
  const parts = new Map();
  for (const commit of commits) {
    const found = execFileSync(
      'git',
      ['grep', '-E', 'function \\*?[A-Za-z_$]+', commit, '--', ...FOLDERS],
      {cwd: repository, encoding: 'utf8', maxBuffer: 2 ** 28}
    );
    for (const line of found.split('\n')) {
      const match = /^[^:]+:([^:]+):.*?function \*?([\w$]+)/.exec(line);
      if (match !== null && !/__tests__/.test(match[1])) {
        const part = PARTS.find(([, pattern]) => pattern.test(match[1]))[0];
        // The first one wins, so the commits are in the order of the builds.
        if (!parts.has(match[2])) {
          parts.set(match[2], part);
        }
      }
    }
  }
  return parts;
}

module.exports = {getParts};

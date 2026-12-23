'use strict';

// A random page that a server renders: up to three apps, and what happens to them. For
// compare-server.js and keep-searching.js.

const {createRandom, loadVersion} = require('./compare-runs');
const {createRandomServerTree, forEachNode} = require('./random-server-app');
const {checkServerPage} = require('./check-server-page');
const {
  createPlan,
  loadServerVersion,
  runServer,
  AVAILABLE_MODES,
} = require('./run-server');

const isDevelopment = process.env.DEV === '1';
const ONLY = process.env.ONLY ? process.env.ONLY.split(',') : null;

async function loadBuild(name, folder) {
  return {
    name,
    server: await loadServerVersion(folder, isDevelopment),
    client: await loadVersion(name, folder, isDevelopment),
    // Finished renders, which should be gone after a while.
    finished: [],
  };
}

function createCase(random, order) {
  if (ONLY !== null && !ONLY.some(mode => AVAILABLE_MODES.includes(mode))) {
    throw new Error(`These servers can only do ${AVAILABLE_MODES.join(', ')}.`);
  }
  const count = random(6) === 0 ? 2 + random(2) : 1;
  const trees = [];
  const plans = [];
  for (let i = 0; i < count; i++) {
    const tree = createRandomServerTree(random);
    let plan = createPlan(random, tree);
    while (ONLY !== null && !ONLY.includes(plan.mode)) {
      plan = createPlan(random, tree);
    }
    trees.push(tree);
    plans.push(plan);
  }
  return {
    // Which of several apps goes on next.
    order,
    trees,
    plans,
    page: {
      timePerTick: [1, 50, 400, 3000][random(4)],
      loadsStylesheetsEarly: random(2) === 0,
      hydrates: random(3) === 0,
    },
  };
}

function hasKind(tree, kind) {
  let result = false;
  forEachNode(tree.children, node => {
    result = result || node.kind === kind;
  });
  return result;
}

// Renders all apps of a case with one build, and checks them.
async function runCase(version, testCase) {
  const {trees, plans, page, order} = testCase;
  const runs = await runServer(
    version.server,
    trees,
    plans,
    createRandom(order)
  );
  const results = [];
  for (let i = 0; i < runs.length; i++) {
    const run = runs[i];
    const check = await checkServerPage(version.client, trees[i], run, page);
    const problems = [...run.problems, ...check.problems];
    if (run.didFail && !check.mayNotRender && !run.canAbort) {
      problems.push('it failed, but nothing in the app did');
    }
    if (isDevelopment) {
      problems.push(...run.consoleErrors.map(text => `it logged: ${text}`));
    }
    results.push({
      run,
      problems,
      counts: check.counts,
      finishedPage: check.finishedPage,
    });
  }
  return results;
}

// The same problem in another app has other names and numbers.
function getKind(problem) {
  return (
    problem
      .split('\n')[0]
      .replace(/n\d+/g, 'n')
      .replace(/\[.*\]/g, '[...]')
      // Where it is.
      .replace(/^.*(?= (still waits|shows its|doesn't say))/, 'a boundary')
      .replace(/^in .*?, there's .* instead of .*$/, 'the page is different')
      .replace(/there's .* instead of .*/, 'there is something else')
      .replace(/:[0-9a-f]+/g, ':0')
      .replace(/_R_\w+/g, '_R_')
      .replace(/\d+/g, '0')
      .slice(0, 160)
  );
}

function isInUnusedFallback(nodes, error, log) {
  return nodes.some(
    ({children, fallback}) =>
      isInUnusedFallback(children, error, log) ||
      (fallback &&
        (isInUnusedFallback(fallback, error, log) ||
          (hasNode(fallback, error) && !hasError(children, log))))
  );
}

function hasNode(nodes, error) {
  let result = false;
  forEachNode(nodes, ({id}) => {
    result = result || error === `error: ${id}`;
  });
  return result;
}

// A boundary in there shows its own fallback for an error.
function hasError(nodes, log) {
  return nodes.some(
    ({id, kind, children}) =>
      log.includes(`error: ${id}`) ||
      (kind !== 'suspense' && hasError(children, log))
  );
}

// Builds can do the same work in one step more or less. Then the parts of the page arrive
// in another way, and it depends on that what an abort still reaches. So this compares the
// finished pages, and only which callbacks ran.
//
// Two builds of almost the same code do everything at the same time. With EXACT=1, all that
// was sent has to be the same too, also if it was aborted: the HTML, the headers, and the
// order of the callbacks.
function findDifference(a, b, tree) {
  if (process.env.EXACT === '1') {
    const exact = {
      HTML: ({run}) => run.partialHTML,
      headers: ({run}) => run.headers,
      'order of callbacks': ({run}) => run.log.join('\n'),
    };
    for (const name in exact) {
      const [textA, textB] = [a, b].map(exact[name]);
      if (textA !== textB) {
        return {name, textA, textB};
      }
    }
    return null;
  }
  if ([a, b].some(({run}) => run.wasCanceled || run.wasAborted)) {
    return null;
  }
  // Once the content of a boundary is done, nobody sees its fallback anymore, and React
  // doesn't render it to its end. React today sometimes does, and reports the errors in it.
  const isUnseen = line =>
    !b.run.log.includes(line) &&
    isInUnusedFallback(tree.children, line, b.run.log);
  const texts = {
    page: result => String(result.finishedPage),
    callbacks: result =>
      result.run.log
        .filter(line => !isUnseen(line))
        .sort()
        .join('\n'),
  };
  for (const name in texts) {
    const [textA, textB] = [a, b].map(texts[name]);
    if (textA !== textB) {
      return {name, textA, textB};
    }
  }
  return null;
}

const NODE_DETAILS = [
  ...['variant', 'isLarge', 'props', 'revealOrder', 'tail', 'isIterable'],
  'element',
];

// What React's scripts contain is always the same.
function shortenHTML(html) {
  return html
    .replace(
      /<script[^>]*>(addEventListener|\$RQ=|\$R[MVB]=)[^]*?(\$R[CR]\(|<\/script>)/g,
      '<script>...$2'
    )
    .replace(/(x{10}|(large ){5})(x|large )*/g, '$1...')
    .slice(0, 2500);
}

function describeCase(testCase) {
  const lines = [];
  const describeNode = (node, indentation, name = node.kind) => {
    const details = [];
    for (const key of NODE_DETAILS) {
      if (node[key]) {
        details.push(`${key}=${JSON.stringify(node[key])}`);
      }
    }
    lines.push(`${indentation}${node.id} ${name} ${details.join(' ')}`);
    node.children.forEach(child => describeNode(child, indentation + '  '));
    if (node.fallback) {
      node.fallback.forEach(child =>
        describeNode(child, indentation + '  ', `(fallback) ${child.kind}`)
      );
    }
  };
  testCase.trees.forEach((tree, i) => {
    const {options, ...plan} = testCase.plans[i];
    const used = Object.fromEntries(
      [...Object.entries(plan), ...Object.entries(options)].filter(
        ([, value]) => value && value !== -1 && value.length !== 0
      )
    );
    lines.push(`  ${JSON.stringify(used)}`);
    lines.push(
      `  ${tree.isDocument ? `a document (${tree.documentVariant})` : 'a part of a page'}`
    );
    tree.children.forEach(node => describeNode(node, '    '));
  });
  return lines.join('\n');
}

module.exports = {
  createCase,
  describeCase,
  findDifference,
  getKind,
  hasKind,
  loadBuild,
  runCase,
  shortenHTML,
};

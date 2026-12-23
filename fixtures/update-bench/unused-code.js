'use strict';

// Which functions of React a browser checks when an app starts, but that nothing calls: in
// the realistic page that's hydrated and clicked, and in the four apps of library-apps.js,
// opened and used once in each way. It shows both builds, because React has code for things
// that few apps do, and only what one has more of than the other makes a difference.
//
//   PACKAGES=/tmp/packages COMMITS=<before>,<after> node unused-code.js <before> <after>
//
//   JSON=<file>   Also write down all functions, with their callers.
//
// A function counts with those inside of it, and as long as it is once it's minified on its
// own. What a function that runs has in it but skips isn't counted.

const {execFileSync} = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const esbuild = require('esbuild');
const {parse} = require('@babel/parser');
const traverse = require('@babel/traverse').default;
const {bundleApp} = require('./bundle-app');
const {bundleWithBuild, findBuilds} = require('./builds');
const libraryApps = require('./profile-apps/apps');
const {countCalls, withPage} = require('./profile-apps/run');
const {readModules, isReact} = require('./profile-apps/samples');

const CLICK = 'first click';
const APPS = ['realistic', 'react-admin', 'antd', 'tldraw'];
const repository = path.resolve(__dirname, '../..');

const cleanName = name => name.replace(/^exports?[._]|\$\d+$/g, '');

// The file of each function, from the source of the build.
function getFiles(commit) {
  const files = new Map();
  const found = execFileSync(
    'git',
    [
      ...['grep', '-E', 'function \\*?[A-Za-z_$]+|(const|let) [A-Za-z_$]+'],
      ...[commit, '--', 'packages/react-reconciler/src'],
      ...['packages/react-dom-bindings/src', 'packages/react-dom/src'],
      ...['packages/scheduler/src', 'packages/react/src', 'packages/shared'],
    ],
    {cwd: repository, encoding: 'utf8', maxBuffer: 2 ** 28}
  );
  for (const line of found.split('\n')) {
    const match =
      /^[^:]+:([^:]+):(?:export )?(?:default )?(?:async )?(?:function \*?([\w$]+)|(?:const|let) ([\w$]+))/.exec(
        line
      );
    if (match !== null && !/__tests__|\.(native|test|art)/.test(match[1])) {
      const name = match[2] ?? match[3];
      if (!files.has(name)) {
        files.set(name, path.basename(match[1], '.js'));
      }
    }
  }
  return files;
}

// All functions of React that aren't in another one, except for the wrapper of a CommonJS
// file. The offsets are the same in what V8 counts.
async function getFunctions(script) {
  const modules = readModules(script);
  const functions = [];
  // esbuild and Rolldown pass it to a function of their own.
  const isWrapper = ({node}) =>
    node.params[0]?.name === 'exports' ||
    /^(?:function )?\S* ?\(?\(?(?:exports|)\)?.{0,20}\{\s*var (?:require|init)_/.test(
      script.slice(node.start, node.start + 60)
    ) ||
    (node.id == null && node.end - node.start > 20000);
  const getOuter = path_ => {
    let outer = null;
    for (let it = path_; it !== null; it = it.parentPath) {
      if (it.isFunction() && !isWrapper(it)) {
        outer = it;
      }
    }
    return outer;
  };
  const callers = new Map();
  const topLevel = new Set();
  traverse(
    parse(script, {
      sourceType: 'module',
      plugins: [
        'classStaticBlock',
        'privateIn',
        'classProperties',
        'classPrivateProperties',
        'classPrivateMethods',
        'topLevelAwait',
      ],
    }),
    {
      Function(it) {
        const {node, parent} = it;
        if (!isReact(modules[node.loc.start.line] ?? '') || isWrapper(it)) {
          return;
        }
        if (getOuter(it).node !== node) {
          return;
        }
        const name =
          node.id?.name ??
          (parent.type === 'VariableDeclarator'
            ? parent.id.name
            : parent.type === 'AssignmentExpression'
              ? script.slice(parent.left.start, parent.left.end)
              : (parent.key?.name ?? '(anonymous)'));
        functions.push({name, start: node.start, end: node.end});
      },
      'VariableDeclarator|FunctionDeclaration|ClassDeclaration'(it) {
        if (
          getOuter(it.isVariableDeclarator() ? it : it.parentPath) === null &&
          it.node.id?.name
        ) {
          topLevel.add(it.node.id.name);
        }
      },
      Identifier(it) {
        const {name, loc} = it.node;
        if (!isReact(modules[loc.start.line] ?? '')) {
          return;
        }
        const outer = getOuter(it);
        const from =
          outer === null
            ? '(top)'
            : (outer.node.id?.name ??
              outer.parent.id?.name ??
              (outer.parent.left &&
                script.slice(outer.parent.left.start, outer.parent.left.end)) ??
              '(anonymous)');
        if (
          from !== name &&
          !(
            it.parentPath.isMemberExpression() &&
            it.key === 'property' &&
            !it.parent.computed
          )
        ) {
          callers.set(name, (callers.get(name) ?? new Set()).add(from));
        }
      },
    }
  );
  // A bundler also makes the names of other functions short, and `transform` can't know them.
  const shorten = code =>
    code.replace(/(?<![\w$.])[A-Za-z_$][\w$]{2,}(?![\w$])/g, name =>
      topLevel.has(name) ? 'xx' : name
    );
  for (const it of functions) {
    const {code} = await esbuild
      .transform(
        `x = (${script.slice(it.start, it.end).replace(/^(?:get |set )?([\w$]+)\(/, m => (/^(function|async)/.test(m) ? m : 'function ' + m.replace(/^(get|set) /, '')))})`,
        {minify: true}
      )
      .catch(() => ({
        code: script.slice(it.start, it.end).replace(/\s+/g, ' '),
      }));
    it.size = shorten(code).length;
    it.callers = [...(callers.get(it.name) ?? [])];
  }
  return functions;
}

async function getCallsOfClick(script, html) {
  return withPage(
    {script, css: '', html: `<div id="root">${html}</div>`},
    '',
    async page => {
      const session = await page.context().newCDPSession(page);
      await session.send('Profiler.enable');
      await session.send('Profiler.startPreciseCoverage', {callCount: true});
      await page.addScriptTag({url: 'http://app.test/app.js', type: 'module'});
      await page.evaluate(() =>
        window.runScenario('first-click', performance.now())
      );
      const {result} = await session.send('Profiler.takePreciseCoverage');
      return result
        .filter(({url}) => url.endsWith('app.js'))
        .flatMap(({functions}) => functions)
        .filter(({ranges}) => ranges[0].count > 0)
        .map(({ranges}) => ranges[0].startOffset);
    }
  );
}

async function main() {
  const builds = findBuilds(process.argv.slice(2));
  const commits = process.env.COMMITS.split(',');
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'unused-code-'));
  const server = path.join(folder, 'server.js');
  const {text} = await bundleWithBuild(
    builds.find(({root}) =>
      fs.existsSync(
        path.join(root, 'react-dom/cjs/react-dom-server.node.production.js')
      )
    ),
    'src/realistic-server.js',
    {platform: 'node', format: 'cjs'}
  );
  fs.writeFileSync(server, text);
  const html = await require(server).renderPage('tasks');
  const results = [];
  for (const [i, build] of builds.entries()) {
    const files = getFiles(commits[i]);
    // By name, because each app has its own bundle.
    const all = new Map();
    const add = async (app, script, calls) => {
      const called = new Set(calls);
      const seen = new Map();
      for (const it of await getFunctions(script)) {
        const count = (seen.get(it.name) ?? 0) + 1;
        seen.set(it.name, count);
        const key = `${cleanName(it.name)}#${count}`;
        const entry = all.get(key) ?? {
          name: cleanName(it.name),
          file: files.get(cleanName(it.name)) ?? 'unknown',
          size: it.size,
          callers: it.callers.map(cleanName),
          in: [],
          ranIn: [],
        };
        all.set(key, entry);
        entry.in.push(app);
        // esbuild puts a function that's an expression in parentheses.
        if (called.has(it.start)) {
          entry.ranIn.push(app);
        }
      }
    };
    const click = (
      await bundleApp(build, 'src/scenarios-app.js', {minify: false})
    ).text
      .replace(/^\/\/#region (?:\\0)?(.*)$/gm, (all_, name) =>
        `// ${name}`.padEnd(all_.length)
      )
      .replace(
        /^\/\/ (.*node_modules\/)(react|react-dom|scheduler)\/(.*?)( *)$/gm,
        (all_, before, name, rest) => `// ../${name}/${rest}`
      );
    await add(CLICK, click, await getCallsOfClick(click, html));
    for (const app of APPS) {
      await libraryApps.bundleApp({a: build}, app, folder);
      const files_ = libraryApps.readApp(folder, app, 'a');
      const calls = new Set();
      for (const action of libraryApps.getActions(app)) {
        const phases = await countCalls(files_, action);
        Object.values(phases)
          .flat()
          .forEach(([, offset]) => calls.add(offset));
      }
      await add(app, files_.script, calls);
      console.error(`${build.name}, ${app}`);
    }
    results.push([...all.values()]);
  }
  fs.rmSync(folder, {recursive: true});
  if (process.env.JSON) {
    fs.writeFileSync(
      process.env.JSON,
      JSON.stringify({builds: builds.map(b => b.name), results}, null, 1)
    );
  }
  const sum = list => list.reduce((total, {size}) => total + size, 0);
  const print = (label, select) =>
    console.log(
      label.padEnd(52) +
        results
          .map(list => {
            const it = list.filter(select);
            return `${String(it.length).padStart(6)} ${(sum(it) / 1000).toFixed(1).padStart(7)} KB`;
          })
          .join('   ')
    );
  console.log(
    'functions, KB minified'.padEnd(52) +
      builds.map(({name}) => name.padStart(17)).join('   ')
  );
  for (const app of [CLICK, ...APPS]) {
    print(`${app}: all`, it => it.in.includes(app));
    print(
      `${app}: never called`,
      it => it.in.includes(app) && !it.ranIn.includes(app)
    );
  }
  print('never called in any of them', it => it.ranIn.length === 0);
  const names = [...new Set(results.flat().map(({file}) => file))];
  const get = (i, file) =>
    sum(results[i].filter(it => it.file === file && it.ranIn.length === 0));
  console.log('\nnever called in any of them, KB minified, by file');
  for (const file of names.sort(
    (a, b) => get(1, b) - get(0, b) - get(1, a) + get(0, a)
  )) {
    if (Math.max(...builds.map((_, i) => get(i, file))) >= 200) {
      console.log(
        file.padEnd(40) +
          builds
            .map((_, i) => (get(i, file) / 1000).toFixed(2).padStart(9))
            .join('') +
          ((get(1, file) - get(0, file)) / 1000).toFixed(2).padStart(9)
      );
    }
  }
}

main().catch(error => {
  console.error(error);
  process.exit(1);
});

'use strict';

/**
 * Checks what the loader for Node makes of files with "use client" and "use server".
 *
 * It makes up random modules with all kinds of exports, some of them from other files, and runs
 * each one as it is and as the loader changed it. Both have to export the same names. In a file
 * for the client, each export has to be a reference to it, which fails if it's called. In a file
 * for the server, each exported function has to be registered under its name, everything else
 * stays as it is, and the source map has to lead to the line that exports it.
 *
 * How to run it
 *
 *   yarn check-loader <build> [first seed] [last seed]
 *
 *   Make the build with SERVER=all. The default is seeds 1 to 2000.
 *
 *   SHOW=10   Print the first 10 of each problem, instead of 2.
 *
 *   It exits with 1 if there's a problem.
 */

const {spawnSync} = require('child_process');
const {SourceMap} = require('module');
const path = require('path');
const vm = require('vm');
const esbuild = require('esbuild');
const {createRandom} = require('./src/compare-runs');

const SERVER_MODULE = 'react-server-dom-webpack/server';
const NODE_MODULES = path.join(__dirname, '../../node_modules');

async function loadLoader(build) {
  const result = await esbuild.build({
    entryPoints: [
      path.join(
        build,
        'react-server-dom-webpack/esm/react-server-dom-webpack-node-loader.production.js'
      ),
    ],
    nodePaths: [NODE_MODULES],
    bundle: true,
    write: false,
    platform: 'node',
    format: 'cjs',
  });
  const module = {exports: {}};
  new Function('module', 'exports', 'require', result.outputFiles[0].text)(
    module,
    module.exports,
    require
  );
  return module.exports;
}

// -----------------------------------------------------------------------------
// Random modules
// -----------------------------------------------------------------------------

const APP = 'file:///app/';
const VALUES = ['1', '"text"', 'null', '{a: 1}', '[() => 1]'];
const FUNCTIONS = [
  '() => 1',
  'async () => 1',
  'function () {}',
  'async function named() {}',
];

// All modules of a case, by URL. The first one has the directive.
function createModules(random, directive) {
  const modules = new Map();
  let nameCount = 0;
  const createName = () =>
    ['name', '$name', '_é', 'type'][random(4)] + nameCount++;
  const createValue = () =>
    random(3) === 0
      ? VALUES[random(VALUES.length)]
      : FUNCTIONS[random(FUNCTIONS.length)];

  function createModule(depth) {
    const url = `${APP}${modules.size}.js`;
    modules.set(url, '');
    const lines = [];
    let hasDefault = false;
    let hasReservedWord = depth > 0;
    const createDefault = [
      () => `export default ${createValue()};`,
      () => `export default function ${createName()}() {}`,
      () => `export default async function ${createName()}() {}`,
      () => `export default class ${createName()} {}`,
      () => {
        const name = createName();
        return `const ${name} = ${createValue()};\nexport default ${name};`;
      },
      () => {
        const name = createName();
        return `function ${name}() {}\nexport {${name} as default};`;
      },
    ];
    const createOthers = [
      () => `export function ${createName()}() {}`,
      () => `export async function ${createName()}(a, {b} = {}) {}`,
      () => `export function* ${createName()}() {}`,
      () => `export class ${createName()} {}`,
      () =>
        `export const ${createName()} = ${createValue()}, ${createName()} = ${createValue()};`,
      () => `export let ${createName()} = ${createValue()};`,
      () => `export var ${createName()};`,
      () =>
        `export const {a: ${createName()}, b: [${createName()}, , ${createName()} = () => 2], ...${createName()}} = {a() {}, b: [() => 1], c: 3};`,
      () => {
        const [a, b] = [createName(), createName()];
        return `const ${a} = ${createValue()};\nfunction ${b}() {}\nexport {${a}, ${b} as ${createName()}};`;
      },
      () => {
        // The same under two names.
        const name = createName();
        return `function ${name}() {}\nexport {${name}, ${name} as ${createName()}};`;
      },
      () => {
        // Used before it's there.
        const name = createName();
        return `export {${name}};\nasync function ${name}() {}`;
      },
      // A name can be any text.
      () => {
        const name = createName();
        return `function ${name}() {}\nexport {${name} as "a-${name}"};`;
      },
      // Or a word that a variable can't have.
      () => {
        if (hasReservedWord) {
          return '';
        }
        hasReservedWord = true;
        const name = createName();
        return `const ${name} = () => 1;\nexport {${name} as delete};`;
      },
      () => `// export const no = 1;\n/* "use client" */`,
      () => `const ${createName()} = "export const no = 1;";`,
      () => `const ${createName()} = \`\nexport function no() {}\n\`;`,
      () => '',
    ];
    if (depth < 2) {
      const getSource = () => `"./${createModule(depth + 1)}"`;
      const addTo = (source, line) => {
        const other = APP + source.slice(3, -1);
        modules.set(other, `${modules.get(other)}\n${line}`);
      };
      createOthers.push(
        () => `export * from ${getSource()};`,
        () => `export * as ${createName()} from ${getSource()};`,
        () => {
          if (hasDefault) {
            return '';
          }
          hasDefault = true;
          return `export * as default from ${getSource()};`;
        },
        () => {
          // This file's own export wins.
          const name = createName();
          const source = getSource();
          addTo(source, `export function ${name}() {}`);
          return `export * from ${source};\nexport const ${name} = () => 2;`;
        },
        () => {
          // Both files export everything of each other.
          const source = getSource();
          addTo(source, `export * from "./${url.slice(APP.length)}";`);
          return `export * from ${source};`;
        },
        () => {
          // Something in the other file, and maybe the same name for something in this one.
          const name = createName();
          const source = getSource();
          addTo(source, `export function ${name}() {}`);
          return (
            `export {${name} as ${createName()}} from ${source};` +
            (random(3) === 0 ? `\nfunction ${name}() {}` : '')
          );
        }
      );
    }
    for (let i = random(6); i >= 0; i--) {
      if (!hasDefault && random(5) === 0) {
        hasDefault = true;
        lines.push(createDefault[random(createDefault.length)]());
      } else {
        lines.push(createOthers[random(createOthers.length)]());
      }
    }
    const start = depth === 0 ? createStart(random, directive) : '';
    modules.set(
      url,
      start + lines.join(random(4) === 0 ? '\n\n' : '\n') + modules.get(url)
    );
    return url.slice(APP.length);
  }
  createModule(0);
  return modules;
}

function createStart(random, directive) {
  return (
    ['', '', '// A comment\n', '/* A\n   comment */ ', '"use strict";\n'][
      random(5)
    ] + [`'${directive}';\n`, `"${directive}"\n`, `"${directive}"; `][random(3)]
  );
}

// -----------------------------------------------------------------------------
// Running them
// -----------------------------------------------------------------------------

// Gives what the first module exports.
async function run(modules, changed, server) {
  const context = vm.createContext({});
  const all = new Map();
  const get = url => {
    let module = all.get(url);
    if (module === undefined) {
      module =
        url === SERVER_MODULE
          ? new vm.SyntheticModule(
              Object.keys(server),
              function () {
                for (const name in server) {
                  this.setExport(name, server[name]);
                }
              },
              {context}
            )
          : new vm.SourceTextModule(
              url === [...modules.keys()][0] ? changed : modules.get(url),
              {context, identifier: url}
            );
      all.set(url, module);
    }
    return module;
  };
  const first = get([...modules.keys()][0]);
  await first.link((specifier, parent) =>
    get(
      specifier === SERVER_MODULE
        ? specifier
        : new URL(specifier, parent.identifier).href
    )
  );
  await first.evaluate();
  return first.namespace;
}

function change(loader, modules) {
  let loadCount = 0;
  const load = async url => {
    if (++loadCount > 1000) {
      throw new Error('it reads the same files again and again');
    }
    return {format: 'module', source: modules.get(url)};
  };
  const resolve = async (specifier, {parentURL}) => ({
    url: new URL(specifier, parentURL).href,
  });
  const [first] = modules.keys();
  return loader
    .resolve(first, {conditions: ['react-server'], parentURL: first}, resolve)
    .then(() => loader.load(first, {conditions: [], format: 'module'}, load))
    .then(({source}) => source);
}

const quote = value => JSON.stringify(value);

async function check(loader, modules, isClient) {
  const problems = [];
  const [[url, source]] = modules;
  const original = await run(modules, source, {});
  const names = Object.keys(original);
  const registered = [];
  let code;
  let changed;
  try {
    code = await change(loader, modules);
    changed = await run(modules, code, {
      registerClientReference: (value, id, name) => {
        registered.push({value, id, name});
        return value;
      },
      registerServerReference: (value, id, name) => {
        registered.push({value, id, name});
        return value;
      },
    });
  } catch (error) {
    return [`it fails: ${error.message}`];
  }
  const changedNames = Object.keys(changed);
  for (const name of names) {
    if (!changedNames.includes(name)) {
      problems.push(`an export is missing: ${quote(name)}`);
    }
  }
  for (const name of changedNames) {
    if (!names.includes(name)) {
      problems.push(`there is another export: ${quote(name)}`);
    }
  }
  if (registered.some(({id}) => id !== url)) {
    problems.push('something is registered for another file');
  }
  for (const name of changedNames) {
    const value = changed[name];
    const own = registered.filter(entry => entry.value === value);
    if (isClient) {
      if (own.length !== 1 || own[0].name !== name) {
        problems.push(`${quote(name)} isn't a reference to itself`);
        continue;
      }
      try {
        value();
        problems.push(`${quote(name)} can be called`);
      } catch (error) {
        if (!/on the client/.test(error.message)) {
          problems.push(`${quote(name)} fails with ${error.message}`);
        }
      }
    } else if (typeof value === 'function' && isRegistered(source, name)) {
      // One function can have two names, and only needs one of them.
      if (own.length === 0) {
        problems.push(`the function ${quote(name)} isn't registered`);
      } else if (own.some(entry => changed[entry.name] !== value)) {
        problems.push(
          `the function ${quote(name)} is registered as ${quote(own[0].name)}`
        );
      }
    }
  }
  for (const {value, name} of registered) {
    if (!isClient && changed[name] !== value) {
      problems.push(`${quote(name)} is registered with something else`);
    }
  }
  if (!isClient && registered.length > 0) {
    problems.push(...checkSourceMap(source, code));
  }
  return problems;
}

// Classes can't be called. What comes from another file is registered there. And a default export
// that has no name of its own isn't registered yet, there's a TODO for that in the loader.
function isRegistered(source, exportedName) {
  const code = source.replace(/export (\*|\{)[^\n]* from .*/g, '');
  if (exportedName === 'default') {
    return /^export default (async )?function (?!\()|^export default [^\s"\d{[(]+;$|\bas default\}/m.test(
      code
    );
  }
  const name = exportedName.replace(/^a-/, '');
  const pattern = `(?<![$\\w])${name.replace('$', '\\$$')}(?!\\d)`;
  return (
    new RegExp(pattern).test(code) && !new RegExp(`class ${pattern}`).test(code)
  );
}

// Each line that registers something leads to a line of the source with the same name.
function checkSourceMap(source, code) {
  const [, encoded] =
    /\/\/# sourceMappingURL=data:application\/json;charset=utf-8;base64,(\S+)$/.exec(
      code
    ) ?? [];
  if (encoded === undefined) {
    return ['there is no source map'];
  }
  const map = new SourceMap(JSON.parse(Buffer.from(encoded, 'base64')));
  const lines = source.split('\n');
  const problems = [];
  code.split('\n').forEach((line, i) => {
    const {originalLine} = map.findEntry(i, 0);
    if (i < lines.length) {
      if (originalLine !== i) {
        problems.push(`line ${i} leads to line ${originalLine}`);
      }
      return;
    }
    const [, name] = /registerServerReference\(([^,]+),/.exec(line) ?? [];
    if (name !== undefined && !lines[originalLine]?.includes(name)) {
      problems.push(`the line that registers ${name} leads to another one`);
    }
  });
  return problems;
}

// -----------------------------------------------------------------------------

const getKind = problem => problem.replace(/[$_a-zé-]*\d+/g, 'N');

async function main([folder, first = 1, last = 2000]) {
  const loader = await loadLoader(path.resolve(folder));
  const kinds = new Map();
  let exportCount = 0;
  for (let seed = Number(first); seed <= Number(last); seed++) {
    const random = createRandom(seed);
    const isClient = random(2) === 0;
    const modules = createModules(
      random,
      isClient ? 'use client' : 'use server'
    );
    exportCount += [...modules.values()].join('').split('export').length - 1;
    for (const problem of await check(loader, modules, isClient)) {
      const kind = `${isClient ? 'use client' : 'use server'}: ${getKind(problem)}`;
      const found = kinds.get(kind) ?? [];
      kinds.set(kind, found);
      if (found.at(-1)?.seed !== seed) {
        found.push({seed, problem, modules});
      }
    }
  }
  console.log(`seeds ${first} to ${last}, ${exportCount} exports`);
  for (const [kind, found] of kinds) {
    console.log(
      `\n${kind}\n  ${found.length} seeds: ${found
        .slice(0, 8)
        .map(({seed}) => seed)
        .join(', ')}`
    );
    // The shortest ones say the most.
    const getSize = ({modules}) => [...modules.values()].join('').length;
    found.sort((a, b) => getSize(a) - getSize(b));
    for (const {seed, problem, modules} of found.slice(
      0,
      Number(process.env.SHOW || 2)
    )) {
      console.log(`  seed ${seed}: ${problem}`);
      for (const [url, source] of modules) {
        console.log(`    ${url}\n${source.replace(/^/gm, '      ')}`);
      }
    }
  }
  console.log(kinds.size === 0 ? '\nNo problems.' : '');
  process.exitCode = kinds.size === 0 ? 0 : 1;
}

if (typeof vm.SourceTextModule !== 'function') {
  // Node only has these with a flag.
  const {status} = spawnSync(
    process.execPath,
    ['--experimental-vm-modules', '--no-warnings', ...process.argv.slice(1)],
    {stdio: 'inherit'}
  );
  process.exitCode = status ?? 1;
} else {
  main(process.argv.slice(2));
}

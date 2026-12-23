'use strict';

// Makes a copy of a build that always runs React's production files, so that the tests of
// libraries can test those. Most of them need `act`, which only development has. This adds
// one from outside.
//
// The files in cjs/ and esm/ stay as they are. Only the small files that choose between
// development and production change. They give React's production code another scheduler
// and other timers when it loads, which wait for `act` like in development. There are no
// development files in the copy, so nothing can use them by mistake.

const fs = require('fs');
const path = require('path');

// What the entry file of a package becomes, after the production file that it loads.
const ADDITIONS = {
  'react/index.js': 'module.exports.act = testing.act;',
  // Compilers use this one unless NODE_ENV is production, and there it's undefined.
  'react/jsx-dev-runtime.js':
    "const jsxRuntime = require('./cjs/react-jsx-runtime.production.js');\n" +
    'module.exports.jsxDEV = (type, props, key) => jsxRuntime.jsx(type, props, key);',
  'scheduler/index.js': 'testing.wrapScheduler(module.exports);',
  'react-dom/client.js': 'testing.wrapRoots(module.exports);',
  'react-dom/profiling.js': 'testing.wrapRoots(module.exports);',
};
const RENDERERS = [
  'react-dom/client.js',
  'react-dom/index.js',
  'react-dom/profiling.js',
  'react-test-renderer/index.js',
];

// The ES modules that have to be there. Without one of them, its CommonJS file would run
// again, and everything would pass.
const NEEDED_MODULES = {
  react: ['react.production.js'],
  'react-dom': ['react-dom.production.js', 'react-dom-client.production.js'],
};

// Bundlers such as Vite take the ES modules, which our build processes further. Tests can't
// load those everywhere, so this turns them into CommonJS, and puts them where the other
// production files are. An entry can have its code in other files, so it's bundled with
// those. Everything stays in there, and other packages stay outside.
function useModules(folder) {
  const {buildSync} = require('esbuild');
  const modules = path.join(folder, 'esm');
  if (!fs.existsSync(modules)) {
    return [];
  }
  const used = [];
  for (const file of fs.readdirSync(modules)) {
    const original = path.join(folder, 'cjs', file);
    if (!file.endsWith('.production.js') || !fs.existsSync(original)) {
      continue;
    }
    const names = new Set(
      [
        ...fs.readFileSync(original, 'utf8').matchAll(/^exports\.(\w+) =/gm),
      ].map(([, name]) => name)
    );
    buildSync({
      entryPoints: [path.join(modules, file)],
      outfile: path.join(folder, 'cjs/module.' + file),
      bundle: true,
      format: 'cjs',
      treeShaking: false,
      external: ['react', 'react-dom', 'scheduler'],
      logLevel: 'error',
    });
    // Node.js finds the names that a CommonJS file exports by reading its code.
    fs.writeFileSync(
      original,
      `'use strict';\n\nconst all = require('./module.${file}');\n` +
        [...names].map(name => `exports.${name} = all.${name};\n`).join('')
    );
    used.push(file);
  }
  return used;
}

const CHOICE =
  /if \(process\.env\.NODE_ENV === 'production'\) \{\n([\s\S]*?)\n\} else \{\n[\s\S]*?\n\}/;

function makeProductionBuild(build, target, shouldUseModules) {
  fs.rmSync(target, {recursive: true, force: true});
  fs.cpSync(build, target, {recursive: true, dereference: true});
  const testing = fs.readFileSync(
    path.join(__dirname, 'production-act.js'),
    'utf8'
  );
  for (const entry of fs.readdirSync(target, {withFileTypes: true})) {
    if (!entry.isDirectory()) {
      // Such as the one that says which commit it is.
      continue;
    }
    const {name} = entry;
    const folder = path.join(target, name);
    if (shouldUseModules) {
      const used = useModules(folder);
      for (const file of NEEDED_MODULES[name] || []) {
        if (!used.includes(file)) {
          throw new Error(`Where is ${name}/esm/${file} in ${build}?`);
        }
      }
    }
    for (const file of fs.readdirSync(folder)) {
      const entryFile = path.join(folder, file);
      if (!file.endsWith('.js')) {
        continue;
      }
      const code = fs.readFileSync(entryFile, 'utf8');
      if (!CHOICE.test(code)) {
        continue;
      }
      const id = `${name}/${file}`;
      const isRenderer = RENDERERS.includes(id);
      const addition = ADDITIONS[id];
      let edited = code.replace(CHOICE, (_, production) =>
        isRenderer
          ? `const restoreGlobals = testing.replaceGlobals(${id.startsWith('react-test')});\ntry {\n${production}\n} finally {\n  restoreGlobals();\n}`
          : production
      );
      if (addition !== undefined) {
        edited += addition + '\n';
      }
      if (isRenderer || addition !== undefined) {
        // Each package gets its own copy of this, because they can be anywhere. They
        // share what they know through the global object.
        fs.writeFileSync(path.join(folder, 'cjs/testing.js'), testing);
        edited = edited.replace(
          "'use strict';\n",
          "'use strict';\n\nconst testing = require('./cjs/testing.js');\n"
        );
      }
      fs.writeFileSync(entryFile, edited);
    }
    const files = path.join(folder, 'cjs');
    if (fs.existsSync(files)) {
      for (const file of fs.readdirSync(files)) {
        if (/\.development\.js$/.test(file)) {
          fs.rmSync(path.join(files, file));
        }
      }
    }
  }
}

module.exports = {makeProductionBuild};

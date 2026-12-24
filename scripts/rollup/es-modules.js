'use strict';

/* eslint-disable no-for-of-loops/no-for-of-loops */

// The ES modules that bundlers use for apps. They're only for production, because
// removing what an app doesn't use doesn't matter in development, and tools for
// development replace functions on the object that require('react') returns.

const fs = require('fs');
const path = require('path');
const {parse} = require('@babel/parser');
const removedExports = require('./removedExports.json');

// The file in the package that has the CommonJS version of each entry.
const ENTRIES = {
  react: 'index.js',
  'react/jsx-runtime': 'jsx-runtime.js',
  'react/compiler-runtime': 'compiler-runtime.js',
  'react-dom': 'index.js',
  'react-dom/client': 'client.js',
};

function isESModuleOfApp(bundle) {
  return Object.hasOwn(ENTRIES, bundle.entry);
}

// For these, the default export is the module itself. So bundlers also remove what
// isn't used from `import React from 'react'`. It can't be changed, so assigning to
// `React.createElement` throws in production. In development, and with CommonJS, it's
// an object that can be changed.
function exportsItselfAsDefault(entry) {
  return entry === 'react' || entry === 'react-dom/client';
}

// All names that any channel exports, in development or production.
function getNamesInSource(entry) {
  const [name, file] = entry.split('/');
  const folder = path.join(__dirname, '../../packages', name);
  const names = new Set();
  for (const candidate of fs.readdirSync(folder)) {
    if (candidate.split('.')[0] !== (file ?? 'index')) {
      continue;
    }
    if (!candidate.endsWith('.js') || candidate.includes('fb.')) {
      continue;
    }
    const code = fs.readFileSync(path.join(folder, candidate), 'utf8');
    const ast = parse(code, {sourceType: 'module', plugins: ['flow']});
    for (const node of ast.program.body) {
      if (
        node.type !== 'ExportNamedDeclaration' ||
        node.exportKind === 'type'
      ) {
        continue;
      }
      for (const specifier of node.specifiers) {
        names.add(specifier.exported.name);
      }
      if (node.declaration != null) {
        for (const {id} of node.declaration.declarations ?? [
          node.declaration,
        ]) {
          names.add(id.name);
        }
      }
    }
  }
  return names;
}

const EXPORTS = /^export \{([^}]*)\};$/m;

function getExports(code) {
  return EXPORTS.exec(code)[1]
    .split(',')
    .map(name => name.trim().split(' as '))
    .filter(([local]) => local !== '')
    .map(([local, exported = local]) => ({local, exported}));
}

// Writes a module that has all of its exports as its default export, too. That takes three
// files. If a module imports itself, Parcel loses the default export in some apps, and
// Rollup 3 does if two import each other. terser can't read the shorter
// `export * as default`. With `export default all`, some bundlers would keep what isn't
// used. `yarn check-es-modules` has an app for each of these.
function writeWithItselfAsDefault(file, code) {
  const getFile = part => file.replace(/(\.production)?\.js$/, `.${part}$&`);
  const exportsFile = getFile('exports');
  const defaultFile = getFile('default');
  fs.writeFileSync(exportsFile, code);
  fs.writeFileSync(
    defaultFile,
    `import * as all from './${path.basename(exportsFile)}';\n` +
      `export { all as default };\n`
  );
  fs.writeFileSync(
    file,
    `export * from './${path.basename(exportsFile)}';\n` +
      `export { default } from './${path.basename(defaultFile)}';\n`
  );
}

// Makes `import React from 'react'` work, and imports of names that this build
// doesn't have. They're undefined, like with CommonJS. Otherwise, one old library
// would be enough that an app doesn't build anymore.
function addExports(code, entry) {
  const own = getExports(code);
  const ownNames = new Set(own.map(({exported}) => exported));
  const missing = [
    ...new Set([...getNamesInSource(entry), ...(removedExports[entry] ?? [])]),
  ].filter(name => !ownNames.has(name) && name !== 'default');

  // It reads Scheduler.log, which only a mock of scheduler has. webpack stops with
  // an error if a name is missing in a namespace, but not in a default import.
  code = code.replace(
    /^import \* as (\w+) from (['"]scheduler['"]);$/m,
    'import $1 from $2;'
  );

  if (!exportsItselfAsDefault(entry)) {
    const properties = own.map(({local, exported}) =>
      local === exported ? local : `${exported}: ${local}`
    );
    code += `export default { ${properties.join(', ')} };\n`;
  }
  if (missing.length > 0) {
    const names = missing.map(name => `missing as ${name}`);
    code += `var missing;\nexport { ${names.join(', ')} };\n`;
  }
  return code;
}

// Some bundlers don't have a mode, so they don't choose between development and
// production in package.json. They replace process.env.NODE_ENV instead, and then
// only include one of the two.
function getEntryWithoutMode(productionFile, code, entry) {
  const production = path.basename(productionFile);
  const names = [...code.matchAll(new RegExp(EXPORTS, 'gm'))]
    .flatMap(([block]) => getExports(block))
    .map(({exported}) => exported)
    .filter(name => name !== 'default');
  return (
    `import * as production from './${production}';\n` +
    `import development from '../${ENTRIES[entry]}';\n` +
    names
      .map(
        name =>
          `export var ${name} = process.env.NODE_ENV === 'production' ` +
          `? production.${name} : development.${name};\n`
      )
      .join('') +
    (entry === 'react-dom/client'
      ? ''
      : `var all = process.env.NODE_ENV === 'production' ` +
        `? production.default : development;\n` +
        `export { all as default };\n`)
  );
}

// What require() returns in a bundler. It has to lead to the ES module, because
// there would be two copies of React otherwise. But an ES module can't be changed,
// and some libraries replace functions of React. So this returns an object with the
// same names as in Node. A module also has `default`, and names that are undefined.
//
// If the bundler has a mode, there's one without process.env.NODE_ENV for production.
// Plugins that replace `process` with a polyfill can get to it first. Then it would be
// development, next to the ES module for production.
function getEntryForRequire(productionFile, entry, hasMode) {
  const production = path.basename(productionFile);
  const development = production.replace('.production.', '.development.');
  const getObject = exportsItselfAsDefault(entry)
    ? `var all = require('../esm/${production}');
  for (var name in all) {
    if (name !== 'default' && all[name] !== undefined) {
      exports[name] = all[name];
    }
  }`
    : `module.exports = require('../esm/${production}').default;`;
  if (hasMode) {
    return `'use strict';\n\n${getObject.replace(/^ {2}/gm, '')}\n`;
  }
  return `'use strict';

if (process.env.NODE_ENV === 'production') {
  ${getObject}
} else {
  module.exports = require('./${development}');
}
`;
}

// What an app gets if it only uses a part of React. `rest` is only in the code for what
// it doesn't use.
const APPS_WITH_PART_OF_REACT = {
  react: {
    code: file => `import React from ${file}; console.log(React.useState);`,
    codeWithRest: file =>
      `import React from ${file}; console.log(React.cloneElement);`,
    rest: 'The argument must be a React element',
  },
  'react-dom/client': {
    code: file => `export {createRoot} from ${file};`,
    codeWithRest: file => `export {hydrateRoot} from ${file};`,
    rest: '$$reactFormReplay',
  },
};

// Any step of the build could change what a bundler can leave out, and nothing else
// would notice. So this bundles a small app with the finished file.
async function checkWhatBundlersLeaveOut(productionFile, entry) {
  const app = APPS_WITH_PART_OF_REACT[entry];
  if (app === undefined) {
    return;
  }
  const {rolldown} = await import('rolldown');
  const file = JSON.stringify(path.resolve(productionFile));
  const hasRest = async code => {
    const bundle = await rolldown({
      input: 'app',
      external: ['react', 'react-dom', 'scheduler'],
      plugins: [
        {
          name: 'app',
          resolveId: id => (id === 'app' ? id : null),
          load: id => (id === 'app' ? code : null),
        },
      ],
    });
    const {output} = await bundle.generate({format: 'es'});
    await bundle.close();
    return output[0].code.includes(app.rest);
  };
  if (!(await hasRest(app.codeWithRest(file)))) {
    throw new Error(`"${app.rest}" isn't in ${entry} anymore.`);
  }
  if (await hasRest(app.code(file))) {
    throw new Error(
      `A bundler can't leave out what an app doesn't use of ${entry} anymore. ` +
        `This app has "${app.rest}" in it: ${app.code(file)}`
    );
  }
}

function writeESModuleEntries(productionFile, entry) {
  const file = path.basename(productionFile);
  let code = fs.readFileSync(productionFile, 'utf8');
  if (entry === 'react-dom/client' && process.env.SPLIT_DOM_CLIENT === '1') {
    const {splitDOMClient} = require('./plugins/split-dom-client');
    const helpers = file.replace('.production.js', '.helpers.production.js');
    const split = splitDOMClient(code, './' + helpers);
    if (split !== null) {
      fs.writeFileSync(
        path.join(path.dirname(productionFile), helpers),
        split.helpers
      );
      code = split.client;
    }
  }
  const fileWithoutMode = productionFile.replace('.production.js', '.js');
  const codeWithoutMode = getEntryWithoutMode(productionFile, code, entry);
  if (exportsItselfAsDefault(entry)) {
    writeWithItselfAsDefault(productionFile, code);
  }
  if (entry === 'react-dom/client') {
    writeWithItselfAsDefault(fileWithoutMode, codeWithoutMode);
  } else {
    fs.writeFileSync(fileWithoutMode, codeWithoutMode);
  }
  const folder = path.join(path.dirname(productionFile), '../cjs');
  fs.mkdirSync(folder, {recursive: true});
  fs.writeFileSync(
    path.join(folder, file.replace('.production.', '.bundler.')),
    getEntryForRequire(productionFile, entry, false)
  );
  fs.writeFileSync(
    path.join(folder, file.replace('.production.', '.bundler.production.')),
    getEntryForRequire(productionFile, entry, true)
  );
}

module.exports = {
  isESModuleOfApp,
  getNamesInSource,
  addExports,
  writeESModuleEntries,
  checkWhatBundlersLeaveOut,
};

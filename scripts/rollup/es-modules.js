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
  return (
    entry === 'react' || entry === 'react-dom' || entry === 'react-dom/client'
  );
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

function getMissingExports(code, entry) {
  const ownNames = new Set(getExports(code).map(({exported}) => exported));
  return [
    ...new Set([...getNamesInSource(entry), ...(removedExports[entry] ?? [])]),
  ].filter(name => !ownNames.has(name) && name !== 'default');
}

function formatMissingExports(missing) {
  const names = missing.map(name => `missing as ${name}`);
  return `var missing;\nexport { ${names.join(', ')} };\n`;
}

// Writes a module that has all of its exports as its default export, too. That takes three
// files (or four when it also exports names removed from earlier versions, so require()
// can read only the real exports without pulling in the removed ones or a second namespace
// object). If a module imports itself, Parcel loses the default export in some apps, and
// Rollup 3 does if two import each other. terser can't read the shorter
// `export * as default`. With `export default all`, some bundlers would keep what isn't
// used. `yarn check-es-modules` has an app for each of these.
function writeWithItselfAsDefault(file, code, missing = []) {
  const getFile = part => file.replace(/(\.production)?\.js$/, `.${part}$&`);
  const exportsFile = getFile('exports');
  const defaultFile = getFile('default');
  fs.writeFileSync(exportsFile, code);
  let allFile = exportsFile;
  if (missing.length > 0) {
    allFile = getFile('all');
    fs.writeFileSync(
      allFile,
      `export * from './${path.basename(exportsFile)}';\n` +
        formatMissingExports(missing)
    );
  }
  fs.writeFileSync(
    defaultFile,
    `import * as all from './${path.basename(allFile)}';\n` +
      `export { all as default };\n`
  );
  fs.writeFileSync(
    file,
    `export * from './${path.basename(allFile)}';\n` +
      `export { default } from './${path.basename(defaultFile)}';\n`
  );
}

// Makes `import React from 'react'` work, and imports of names that this build
// doesn't have. They're undefined, like with CommonJS. Otherwise, one old library
// would be enough that an app doesn't build anymore.
function addExports(code, entry) {
  // It reads Scheduler.log, which only a mock of scheduler has. webpack stops with
  // an error if a name is missing in a namespace, but not in a default import.
  code = code.replace(
    /^import \* as (\w+) from (['"]scheduler['"]);$/m,
    'import $1 from $2;'
  );

  if (!exportsItselfAsDefault(entry)) {
    const own = getExports(code);
    const properties = own.map(({local, exported}) =>
      local === exported ? local : `${exported}: ${local}`
    );
    code += `export default { ${properties.join(', ')} };\n`;
    const missing = getMissingExports(code, entry);
    if (missing.length > 0) {
      code += formatMissingExports(missing);
    }
  }
  return code;
}

// Some bundlers don't have a mode, so they don't choose between development and
// production in package.json. They replace process.env.NODE_ENV instead, and then
// only include one of the two.
function getEntryWithoutMode(productionFile, code, entry, missing = []) {
  const production = path.basename(productionFile);
  const usesExportsFile = exportsItselfAsDefault(entry);
  const exportsFile = usesExportsFile
    ? production.replace('.production.', '.exports.production.')
    : production;
  const defaultFile = production.replace(
    '.production.',
    '.default.production.'
  );
  const ownNames = [...code.matchAll(new RegExp(EXPORTS, 'gm'))]
    .flatMap(([block]) => getExports(block))
    .map(({exported}) => exported)
    .filter(name => name !== 'default');
  return (
    `import * as production from './${exportsFile}';\n` +
    (usesExportsFile && entry !== 'react-dom/client'
      ? `import productionDefault from './${defaultFile}';\n`
      : '') +
    `import development from '../${ENTRIES[entry]}';\n` +
    ownNames
      .map(
        name =>
          `export var ${name} = process.env.NODE_ENV === 'production' ` +
          `? production.${name} : development.${name};\n`
      )
      .join('') +
    missing
      .map(
        name =>
          `export var ${name} = process.env.NODE_ENV === 'production' ` +
          `? undefined : development.${name};\n`
      )
      .join('') +
    (entry === 'react-dom/client'
      ? ''
      : `var all = process.env.NODE_ENV === 'production' ` +
        `? ${usesExportsFile ? 'productionDefault' : 'production.default'} : development;\n` +
        `export { all as default };\n`)
  );
}

// What require() returns in a bundler. It has to lead to the ES module, because
// there would be two copies of React otherwise. But an ES module can't be changed,
// and some libraries replace functions of React. So this copies the real exports onto
// a mutable object with the same names as in Node, without pulling in `default` or
// removed exports.
//
// If the bundler has a mode, there's one without process.env.NODE_ENV for production.
// Plugins that replace `process` with a polyfill can get to it first. Then it would be
// development, next to the ES module for production.
function getEntryForRequire(productionFile, entry, hasMode) {
  const production = path.basename(productionFile);
  const development = production.replace('.production.', '.development.');
  const exportsFile = production.replace(
    '.production.',
    '.exports.production.'
  );
  const getObject = exportsItselfAsDefault(entry)
    ? `Object.assign(exports, require('../esm/${exportsFile}'));`
    : `module.exports = require('../esm/${production}').default;`;
  if (hasMode) {
    return `'use strict';\n\n${getObject}\n`;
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
  'react-dom': {
    code: file =>
      `import ReactDOM from ${file}; console.log(ReactDOM.flushSync);`,
    codeWithRest: file =>
      `import ReactDOM from ${file}; console.log(ReactDOM.createPortal);`,
    rest: 'react.portal',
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
  const code = fs.readFileSync(productionFile, 'utf8');
  const fileWithoutMode = productionFile.replace('.production.js', '.js');
  const missing = exportsItselfAsDefault(entry)
    ? getMissingExports(code, entry)
    : [];
  const codeWithoutMode = getEntryWithoutMode(
    productionFile,
    code,
    entry,
    missing
  );
  if (exportsItselfAsDefault(entry)) {
    writeWithItselfAsDefault(productionFile, code, missing);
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

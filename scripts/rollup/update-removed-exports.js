'use strict';

/* eslint-disable no-for-of-loops/no-for-of-loops */

// Collects the names that react and react-dom don't export anymore, but that code
// still imports, and writes them to removedExports.json.
//
//   node scripts/rollup/update-removed-exports.js
//
// With CommonJS, an import of a missing name is undefined. With ES modules, most
// bundlers stop with an error. So that an app with an old library still builds, the
// ES modules export these names as undefined.

const fs = require('fs');
const path = require('path');
const {parse} = require('@babel/parser');
const traverse = require('@babel/traverse').default;
const {getNamesInSource} = require('./es-modules');

const RESULT = path.join(__dirname, 'removedExports.json');
// The files that have the exports: today's, those of 16, and those before.
const FILES = {
  react: [
    'cjs/react.development.js',
    'cjs/react.production.js',
    'cjs/react.production.min.js',
    'lib/React.js',
    'lib/ReactIsomorphic.js',
    'React.js',
  ],
  'react-dom': [
    'cjs/react-dom.development.js',
    'cjs/react-dom.production.js',
    'cjs/react-dom.production.min.js',
    'lib/ReactDOM.js',
  ],
};
const OBJECTS = {
  react: ['React', 'ReactIsomorphic'],
  'react-dom': ['ReactDOM'],
};

async function fetchText(url) {
  const response = await fetch(url);
  if (response.status === 404) {
    return null;
  }
  if (!response.ok) {
    throw new Error(`${url} returned ${response.status}`);
  }
  return response.text();
}

// The rule for what's in the list:
//
// - Every name that a stable version had since React 15. Libraries with ES modules
//   became common after that.
// - From canary, experimental and older versions, only names that someone imports. See
//   USED_NAMES.
//
// Not every name that ever existed, because many libraries use React in a way that
// makes bundlers keep all of them, like {...React}. Each one is a few bytes in all of
// those apps.
const OLDEST_MAJOR = 15;

// Found in December 2026 with a regular expression for imports by name, in the
// repositories that Sourcegraph has, and in TypeScript files on GitHub. Copies of React
// don't count. If someone's build stops because of another name, add it here.
const USED_NAMES = {
  react: [
    'createServerContext',
    'experimental_taintObjectReference',
    'experimental_taintUniqueValue',
    'experimental_use',
    'experimental_useEffectEvent',
    'findDOMNode',
    'unstable_Offscreen',
    'unstable_Scope',
    'unstable_addTransitionType',
    'unstable_createMutableSource',
    'unstable_getCacheForType',
    'unstable_postpone',
    'unstable_useDeferredValue',
    'unstable_useMutableSource',
    'unstable_useTransition',
  ],
  'react-dom': ['experimental_useFormState', 'experimental_useFormStatus'],
};

// The newest patch of each stable minor.
function selectVersions(times) {
  const selected = new Map();
  for (const version of Object.keys(times)) {
    const stable = /^(\d+)\.(\d+)\.(\d+)$/.exec(version);
    if (stable === null || +stable[1] < OLDEST_MAJOR) {
      continue;
    }
    const key = `${stable[1]}.${stable[2]}`;
    const patch = +stable[3];
    if (patch >= (selected.get(key)?.patch ?? 0)) {
      selected.set(key, {version, patch});
    }
  }
  return [...selected.values()].map(({version}) => version);
}

function getNames(code, objects) {
  const names = new Set();
  const addProperties = node => {
    if (node?.type === 'ObjectExpression') {
      for (const property of node.properties) {
        const name = property.key?.name ?? property.key?.value;
        if (name !== undefined) {
          names.add(name);
        }
      }
    }
  };
  traverse(parse(code, {sourceType: 'script'}), {
    VariableDeclarator({node}) {
      if (objects.includes(node.id.name)) {
        addProperties(node.init);
      }
    },
    AssignmentExpression({node: {left, right}}) {
      if (left.type !== 'MemberExpression' || left.computed) {
        return;
      }
      const target = left.object.name;
      if (target === 'exports' || objects.includes(target)) {
        names.add(left.property.name);
      }
      if (target === 'module' && left.property.name === 'exports') {
        addProperties(right);
      }
    },
  });
  return names;
}

async function getPublishedNames(name) {
  const {time} = JSON.parse(
    await fetchText(`https://registry.npmjs.org/${name}`)
  );
  const names = new Map();
  const versions = selectVersions(time);
  while (versions.length > 0) {
    await Promise.all(
      versions.splice(0, 8).map(async version => {
        for (const file of FILES[name]) {
          const code = await fetchText(
            `https://unpkg.com/${name}@${version}/${file}`
          );
          for (const found of code === null
            ? []
            : getNames(code, OBJECTS[name])) {
            names.set(found, [...(names.get(found) ?? []), version]);
          }
        }
      })
    );
  }
  return names;
}

async function main() {
  const result = {};
  for (const name of Object.keys(FILES)) {
    const published = await getPublishedNames(name);
    const current = getNamesInSource(name);
    result[name] = [...new Set([...published.keys(), ...USED_NAMES[name]])]
      .filter(found => !current.has(found) && found !== 'default')
      .sort();
    for (const found of result[name]) {
      const versions = published.get(found) ?? ['only a used name'];
      console.log(`${name} ${found}: ${versions[0]} to ${versions.at(-1)}`);
    }
  }
  fs.writeFileSync(RESULT, JSON.stringify(result, null, 2) + '\n');
}

main();

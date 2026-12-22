'use strict';

/* eslint-disable no-for-of-loops/no-for-of-loops */

// Collects every name that react and react-dom ever exported, from the versions on
// npm, and writes those that they don't have anymore to removedExports.json.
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

// The newest patch of each stable minor, and one canary and experimental version
// per month, because some names were only in those.
function selectVersions(times) {
  const selected = new Map();
  for (const [version, time] of Object.entries(times)) {
    const stable = /^(\d+)\.(\d+)\.(\d+)$/.exec(version);
    const prerelease = /-(canary|experimental|next)-/.exec(version);
    if (version.startsWith('0.0.') && prerelease === null) {
      // These are from another project, which had the name before React.
      continue;
    }
    if (stable !== null) {
      const key = `${stable[1]}.${stable[2]}`;
      const patch = +stable[3];
      if (patch >= (selected.get(key)?.patch ?? 0)) {
        selected.set(key, {version, patch});
      }
    } else if (prerelease !== null) {
      selected.set(`${prerelease[1]} ${time.slice(0, 7)}`, {version});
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
    result[name] = [...published.keys()]
      .filter(found => !current.has(found) && found !== 'default')
      .sort();
    for (const found of result[name]) {
      const versions = published.get(found);
      console.log(`${name} ${found}: ${versions[0]} to ${versions.at(-1)}`);
    }
  }
  fs.writeFileSync(RESULT, JSON.stringify(result, null, 2) + '\n');
}

main();

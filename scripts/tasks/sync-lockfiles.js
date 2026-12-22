/* eslint-disable no-for-of-loops/no-for-of-loops */

'use strict';

// Everyone can install this repository with the package manager they prefer. This
// keeps their lockfiles the same. Run it after a change to a package.json:
//
//   node scripts/tasks/sync-lockfiles.js           Update all lockfiles.
//   node scripts/tasks/sync-lockfiles.js --check   Only say if they disagree.
//
// yarn decides which versions are used. aube then resolves everything again with
// exactly those, because yarn.lock doesn't have what the other formats need: peer
// dependencies, and which system a package is for. All of it happens in a temporary
// folder, so node_modules stays as it is.

const {execFileSync, spawnSync} = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.resolve(__dirname, '../..');
const DEPENDENCY_FIELDS = [
  'dependencies',
  'devDependencies',
  'optionalDependencies',
];
const YARN_LOCK = 'yarn.lock';
const AUBE_LOCK = 'aube-lock.yaml';
const PNPM_LOCK = 'pnpm-lock.yaml';
const TOOLS = {yarn: '1.22.22', aube: '2.13.0'};

// Each package.json of this repository, by its folder.
function readManifests(root) {
  const folders = fs
    .readdirSync(path.join(root, 'packages'))
    .map(name => `packages/${name}`)
    .filter(folder => fs.existsSync(path.join(root, folder, 'package.json')));
  return new Map(
    ['.', ...folders].map(folder => [
      folder,
      JSON.parse(
        fs.readFileSync(path.join(root, folder, 'package.json'), 'utf8')
      ),
    ])
  );
}

function splitSpecifier(specifier) {
  const at = specifier.indexOf('@', 1);
  return at === -1
    ? [specifier, '']
    : [specifier.slice(0, at), specifier.slice(at + 1)];
}

// `"a": "npm:b@^1.0.0"` installs b with the name a.
function getRealName(name, range) {
  return range.startsWith('npm:') ? splitSpecifier(range.slice(4))[0] : name;
}

// The version for each `name@range` in yarn.lock.
function readYarnLock(root) {
  const versions = new Map();
  let specifiers = [];
  for (const line of fs
    .readFileSync(path.join(root, YARN_LOCK), 'utf8')
    .split('\n')) {
    if (/^[^\s#].*:$/.test(line)) {
      specifiers = line.slice(0, -1).replaceAll('"', '').split(', ');
    } else if (line.startsWith('  version ')) {
      const version = JSON.parse(line.slice('  version '.length));
      specifiers.forEach(specifier => versions.set(specifier, version));
    }
  }
  return versions;
}

// "resolutions" in package.json replaces ranges. Its keys are either a name, or
// `**/parent/name`.
function getRange(resolutions, ownNames, parent, name, range) {
  const own = ownNames.has(parent) && ownNames.has(name);
  return (
    resolutions[`**/${parent}/${name}`] ??
    (own ? undefined : resolutions[name]) ??
    range
  );
}

// pnpm doesn't read "resolutions", and doesn't accept yarn's syntax. aube reads both,
// and each of them wants its lockfile to have exactly what it read.
function getOverrides(resolutions, lockfile) {
  const overrides = Object.fromEntries(
    Object.entries(resolutions).map(([key, range]) => [
      key.replace(/^\*\*\/((?:@[^/]+\/)?[^/]+)\//, '$1>'),
      range,
    ])
  );
  return lockfile === AUBE_LOCK ? {...resolutions, ...overrides} : overrides;
}

// aube calls this for each package. It replaces ranges with the version in yarn.lock.
function createReadPackage(root, resolutions) {
  const versions = readYarnLock(root);
  const ownNames = new Set(
    [...readManifests(root).values()].map(({name}) => name)
  );

  return function readPackage(manifest) {
    for (const field of DEPENDENCY_FIELDS) {
      const dependencies = manifest[field] ?? {};
      for (const [name, declared] of Object.entries(dependencies)) {
        const range = getRange(
          resolutions,
          ownNames,
          manifest.name,
          name,
          declared
        );
        const version = versions.get(`${name}@${range}`);
        if (range.startsWith('link:')) {
          continue;
        }
        if (version !== undefined) {
          const realName = getRealName(name, range);
          dependencies[name] =
            realName === name ? version : `npm:${realName}@${version}`;
        } else if (!ownNames.has(name) && field !== 'devDependencies') {
          // aube knows of packages that forgot to list a dependency, and adds it.
          // yarn doesn't, and no lockfile should have more than the others.
          delete dependencies[name];
        }
      }
    }
    return manifest;
  };
}

function toYaml(value) {
  const plain = /^[\w^~][\w^~.:/@<>=| -]*$/.test(value);
  const number = /^\d+(\.\d+)?$/.test(value);
  return plain && !number ? value : `'${value}'`;
}

function fromYaml(text) {
  return text.trim().replace(/^'(.*)'$/, '$1');
}

function getSection(lockfile, name) {
  const lines = lockfile.split('\n');
  const start = lines.indexOf(`${name}:`) + 1;
  if (start === 0) {
    return [];
  }
  const end = lines.findIndex((line, i) => i >= start && /^\S/.test(line));
  return lines.slice(start, end === -1 ? undefined : end);
}

// aube wrote the exact versions as what package.json asks for. This puts back what's
// really there.
function restoreSpecifiers(lockfile, manifests) {
  const {resolutions = {}} = manifests.get('.');
  let section, manifest, name;
  return lockfile
    .split('\n')
    .map(line => {
      const [, indent, key] = /^( *)(.+?):(?: .*)?$/.exec(line) ?? [];
      if (indent === '') {
        section = key;
      } else if (section === 'importers') {
        if (indent?.length === 2) {
          manifest = manifests.get(fromYaml(key));
        } else if (indent?.length === 6) {
          name = fromYaml(key);
        } else if (indent?.length === 8 && key === 'specifier') {
          const field = DEPENDENCY_FIELDS.find(f => manifest[f]?.[name]);
          const range = resolutions[name] ?? manifest[field][name];
          return `        specifier: ${toYaml(range)}`;
        }
      }
      return line;
    })
    .join('\n');
}

function addOverrides(lockfile, overrides) {
  const lines = Object.keys(overrides)
    .sort()
    .map(key => `  ${toYaml(key)}: ${toYaml(overrides[key])}\n`);
  return lockfile
    .replace(/^pnpmfileChecksum: .*\n\n/m, '')
    .replace(/^importers:$/m, `overrides:\n${lines.join('')}\nimporters:`);
}

function findMissingTools() {
  return Object.keys(TOOLS).filter(
    // In another folder, because both look at "packageManager" here.
    tool => spawnSync(tool, ['--version'], {cwd: os.tmpdir()}).status !== 0
  );
}

function updateLockfiles() {
  const missing = findMissingTools();
  if (missing.length > 0) {
    const tools = Object.entries(TOOLS).map(entry => entry.join('@'));
    console.error(
      `This needs ${missing.join(' and ')}. If you use mise, run:\n\n` +
        `  mise x ${tools.join(' ')} -- node scripts/tasks/sync-lockfiles.js`
    );
    return false;
  }
  const manifests = readManifests(ROOT);
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'react-lockfiles-'));
  try {
    const files = [
      ...[...manifests.keys()].map(name => path.join(name, 'package.json')),
      'scripts/eslint-rules/package.json',
      'pnpm-workspace.yaml',
      YARN_LOCK,
    ];
    for (const file of files) {
      fs.mkdirSync(path.dirname(path.join(folder, file)), {recursive: true});
      fs.copyFileSync(path.join(ROOT, file), path.join(folder, file));
    }
    const run = (command, args, env) =>
      execFileSync(command, args, {
        cwd: folder,
        stdio: 'inherit',
        env: {...process.env, ...env},
      });

    // yarn has no option to only write the lockfile. With this one, it at least
    // doesn't fill a node_modules folder.
    run('yarn', ['install', '--pnp', '--ignore-scripts', '--non-interactive']);

    // The pnpmfile takes care of "resolutions", so aube shouldn't do it again.
    const {resolutions = {}, ...manifest} = manifests.get('.');
    fs.writeFileSync(
      path.join(folder, 'package.json'),
      JSON.stringify(manifest, null, 2)
    );
    const workspace = path.join(folder, 'pnpm-workspace.yaml');
    fs.writeFileSync(
      workspace,
      fs.readFileSync(workspace, 'utf8').replace(/^overrides:\n(?: .*\n)*/m, '')
    );
    fs.writeFileSync(
      path.join(folder, '.pnpmfile.cjs'),
      // aube looks for the word readPackage in this file.
      `const {createReadPackage} = require(${JSON.stringify(__filename)});\n` +
        `const resolutions = ${JSON.stringify(resolutions)};\n` +
        'const readPackage = createReadPackage(__dirname, resolutions);\n' +
        'module.exports = {hooks: {readPackage}};\n'
    );
    run('aube', ['install', '--lockfile-only'], {
      AUBE_DEFAULT_LOCKFILE: PNPM_LOCK,
    });

    const lockfile = restoreSpecifiers(
      fs.readFileSync(path.join(folder, PNPM_LOCK), 'utf8'),
      manifests
    );
    fs.copyFileSync(path.join(folder, YARN_LOCK), path.join(ROOT, YARN_LOCK));
    for (const name of [AUBE_LOCK, PNPM_LOCK]) {
      fs.writeFileSync(
        path.join(ROOT, name),
        addOverrides(lockfile, getOverrides(resolutions, name))
      );
    }
    return true;
  } finally {
    fs.rmSync(folder, {recursive: true, force: true});
  }
}

function readOverrides(text) {
  const lines = getSection(text, 'overrides');
  return new Map(
    lines
      .map(line => /^ {2}(.+?): (.+)$/.exec(line))
      .filter(match => match !== null)
      .map(([, key, value]) => [fromYaml(key), fromYaml(value)])
  );
}

function readPackages(lockfile) {
  const lines = getSection(lockfile, 'packages');
  return new Map(
    lines
      .map(line => /^ {2}(\S.*):$/.exec(line))
      .filter(match => match !== null)
      .map(([, key]) => [fromYaml(key), 'installed'])
  );
}

// What each package.json asks for, and which version it gets.
function readImporters(lockfile) {
  const found = new Map();
  let folder, field, name, specifier;
  for (const line of getSection(lockfile, 'importers')) {
    const [, indent, key, value] = /^( *)(.+?):(?: (.*))?$/.exec(line) ?? [];
    if (indent?.length === 2) {
      folder = fromYaml(key);
    } else if (indent?.length === 4) {
      field = key;
    } else if (indent?.length === 6) {
      name = fromYaml(key);
    } else if (key === 'specifier') {
      specifier = fromYaml(value);
    } else if (key === 'version') {
      // What's in parentheses are the peer dependencies.
      const version = fromYaml(value).replace(/\(.*$/, '');
      found.set(
        `${name}@${specifier} in ${field} of ${folder}`,
        version.startsWith('link:') ? 'a link' : version
      );
    }
  }
  return found;
}

// Lists what doesn't fit together. This only reads files.
function findDifferences() {
  const versions = readYarnLock(ROOT);
  const manifests = readManifests(ROOT);
  const {resolutions = {}} = manifests.get('.');
  const ownNames = new Set([...manifests.values()].map(({name}) => name));
  const differences = [];

  const packages = new Map();
  for (const [specifier, version] of versions) {
    const [name, range] = splitSpecifier(specifier);
    if (!range.startsWith('link:')) {
      packages.set(`${getRealName(name, range)}@${version}`, 'installed');
    }
  }

  const importers = new Map();
  for (const [folder, manifest] of manifests) {
    for (const field of DEPENDENCY_FIELDS) {
      for (const [name, declared] of Object.entries(manifest[field] ?? {})) {
        const range = getRange(
          resolutions,
          ownNames,
          manifest.name,
          name,
          declared
        );
        const version = versions.get(`${name}@${range}`);
        if (version === undefined && !ownNames.has(name)) {
          differences.push(`${YARN_LOCK}: ${name}@${range} is missing`);
          continue;
        }
        const realName = getRealName(name, range);
        importers.set(
          `${name}@${resolutions[name] ?? declared} in ${field} of ${folder}`,
          version === undefined || range.startsWith('link:')
            ? 'a link'
            : realName === name
              ? version
              : `${realName}@${version}`
        );
      }
    }
  }

  const compare = (file, wanted, found) => {
    for (const key of new Set([...wanted.keys(), ...found.keys()])) {
      if (wanted.get(key) !== found.get(key)) {
        differences.push(
          `${file}: ${key} is ${found.get(key) ?? 'missing'}` +
            `, and should be ${wanted.get(key) ?? 'removed'}`
        );
      }
    }
  };
  const read = name => fs.readFileSync(path.join(ROOT, name), 'utf8');
  const overridesFor = name =>
    new Map(Object.entries(getOverrides(resolutions, name)));

  compare(
    'pnpm-workspace.yaml',
    overridesFor(PNPM_LOCK),
    readOverrides(read('pnpm-workspace.yaml'))
  );
  for (const name of [AUBE_LOCK, PNPM_LOCK]) {
    const lockfile = read(name);
    compare(name, overridesFor(name), readOverrides(lockfile));
    compare(name, packages, readPackages(lockfile));
    compare(name, importers, readImporters(lockfile));
  }
  return {count: packages.size, differences};
}

function main() {
  if (!process.argv.includes('--check') && !updateLockfiles()) {
    return 1;
  }
  const {count, differences} = findDifferences();
  if (differences.length > 0) {
    console.error(
      `The lockfiles don't agree:\n\n  ${differences.join('\n  ')}\n\n` +
        'Run `node scripts/tasks/sync-lockfiles.js` to update them.'
    );
    return 1;
  }
  console.log(`All lockfiles have the same ${count} packages.`);
  return 0;
}

if (require.main === module) {
  process.exitCode = main();
}

module.exports = {createReadPackage, readYarnLock};

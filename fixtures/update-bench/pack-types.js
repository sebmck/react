'use strict';

// Makes the package @types/react for this branch. It's the published one, and what's
// stable here has moved from its experimental types to the normal ones. So an app only
// replaces one package with another.
//
// To update it, change the version and its integrity, which are at
// https://registry.npmjs.org/@types/react/latest

const {execFileSync} = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const VERSION = '19.3.4';
const INTEGRITY =
  'sha512-T+yZThgNTZ3fbdj82vUZZMO8JtHd6YiHXHhd65LkIyi8wrWmc3rMXgQsFM0M7AqNqkr+A0Yvvg9+Do6MlK5GbA==';

// The parts of experimental.d.ts that are stable here, by how they start and end.
const STABLE_PARTS = [
  [
    '    export type SuspenseListRevealOrder =',
    '    export const unstable_SuspenseList: ExoticComponent<SuspenseListProps>;\n',
  ],
  // Blobs and streams as a src, and optimisticKey.
  [
    '    // @enableSrcObject\n',
    '        optimisticKey: typeof optimisticKey;\n    }\n',
  ],
];

const OLD_NAMES = `
    /** @deprecated Use {@link SuspenseList}. */
    export const unstable_SuspenseList: ExoticComponent<SuspenseListProps>;
    /** @deprecated Use {@link Activity}. */
    export const unstable_Activity: ExoticComponent<ActivityProps>;
    /** @deprecated Use {@link ViewTransition}. */
    export const unstable_ViewTransition: ExoticComponent<ViewTransitionProps>;

`;
const STABLE_TYPES_START = '    export interface ActivityProps {';

function replaceOnce(text, from, to) {
  if (text.split(from).length !== 2) {
    throw new Error(`@types/react has changed. This isn't in it once: ${from}`);
  }
  return text.replace(from, () => to);
}

function makePartsStable(folder) {
  const experimentalPath = path.join(folder, 'experimental.d.ts');
  const indexPath = path.join(folder, 'index.d.ts');
  let experimental = fs.readFileSync(experimentalPath, 'utf8');
  let stable = '';
  for (const [start, end] of STABLE_PARTS) {
    const from = experimental.indexOf(start);
    const to = experimental.indexOf(end, from) + end.length;
    if (from === -1 || to < from + end.length) {
      throw new Error(`@types/react has changed. This isn't in it: ${start}`);
    }
    stable += experimental.slice(from, to) + '\n';
    experimental = experimental.slice(0, from) + experimental.slice(to);
  }
  stable = replaceOnce(
    stable,
    'export const unstable_SuspenseList:',
    'export const SuspenseList:'
  );
  fs.writeFileSync(experimentalPath, experimental);
  fs.writeFileSync(
    indexPath,
    replaceOnce(
      fs.readFileSync(indexPath, 'utf8'),
      STABLE_TYPES_START,
      stable + OLD_NAMES.slice(1) + STABLE_TYPES_START
    )
  );
}

// Returns a folder with the content of the package. `hash` is the commit it's for.
async function createTypes(temporaryFolder, hash) {
  const response = await fetch(
    `https://registry.npmjs.org/@types/react/-/react-${VERSION}.tgz`
  );
  const archive = Buffer.from(await response.arrayBuffer());
  const digest = crypto.createHash('sha512').update(archive).digest('base64');
  if (`sha512-${digest}` !== INTEGRITY) {
    throw new Error('The download of @types/react is not what it should be.');
  }
  const archivePath = path.join(temporaryFolder, 'types.tgz');
  const folder = path.join(temporaryFolder, 'types');
  fs.mkdirSync(folder, {recursive: true});
  fs.writeFileSync(archivePath, archive);
  execFileSync('tar', [
    '-xzf',
    archivePath,
    '-C',
    folder,
    '--strip-components=1',
  ]);

  makePartsStable(folder);
  // TypeScript 5.0 and older read these.
  makePartsStable(path.join(folder, 'ts5.0'));

  const manifestPath = path.join(folder, 'package.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  // What's after the + doesn't matter for ranges like ^19.3.0.
  manifest.version = `${VERSION}+${hash}`;
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 4) + '\n');
  return folder;
}

module.exports = {createTypes};

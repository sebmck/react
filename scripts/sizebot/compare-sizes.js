/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

'use strict';

// Compares the size of everything in `build` with what's in `base-build`, and
// prints it as Markdown. CI adds that to the summary of a pull request's run.

const {promisify} = require('util');
const glob = promisify(require('glob'));
const gzipSize = require('gzip-size');
const {existsSync, readFileSync, statSync} = require('fs');

const BASE_DIR = 'base-build';
const HEAD_DIR = 'build';

const CRITICAL_THRESHOLD = 0.02;
const SIGNIFICANCE_THRESHOLD = 0.002;
// We always report the sizes of these, even if they didn't change.
const CRITICAL_ARTIFACT_PATHS = new Set([
  'oss-stable/react-dom/cjs/react-dom.production.js',
  'oss-stable/react-dom/cjs/react-dom-client.production.js',
  'oss-experimental/react-dom/cjs/react-dom.production.js',
  'oss-experimental/react-dom/cjs/react-dom-client.production.js',
]);

// GitHub ignores a summary that's larger than 1 MB.
const MAX_ROWS = 3000;

const kilobyteFormatter = new Intl.NumberFormat('en', {
  style: 'unit',
  unit: 'kilobyte',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const percentFormatter = new Intl.NumberFormat('en', {
  style: 'percent',
  signDisplay: 'exceptZero',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const header = `| Name | +/- | Base | Current | +/- gzip | Base gzip | Current gzip |
| ---- | --- | ---- | ------- | -------- | --------- | ------------ |`;

function measure(file) {
  return existsSync(file)
    ? {size: statSync(file).size, sizeGzip: gzipSize.fileSync(file)}
    : {size: null, sizeGzip: null};
}

function getChange(baseSize, headSize) {
  return baseSize === null
    ? Infinity
    : headSize === null
      ? -1
      : (headSize - baseSize) / baseSize;
}

function formatChange(change) {
  return change === Infinity
    ? 'New file'
    : change === -1
      ? 'Deleted'
      : Math.abs(change) < 0.0001
        ? '='
        : percentFormatter.format(change);
}

function formatSize(size) {
  return size === null ? '' : kilobyteFormatter.format(size / 1000);
}

function renderRow({path, base, head, change}) {
  return `| ${[
    path,
    `**${formatChange(change)}**`,
    formatSize(base.size),
    formatSize(head.size),
    formatChange(getChange(base.sizeGzip, head.sizeGzip)),
    formatSize(base.sizeGzip),
    formatSize(head.sizeGzip),
  ].join(' | ')} |`;
}

function renderTable(artifacts) {
  const rows = artifacts.slice(0, MAX_ROWS).map(renderRow);
  const rest = artifacts.length - rows.length;
  return `${header}
${rows.join('\n')}${rest > 0 ? `\n\nAnd ${rest} more.` : ''}`;
}

async function main() {
  const [headSha, baseSha] = [HEAD_DIR, BASE_DIR].map(dir =>
    readFileSync(dir + '/COMMIT_SHA', 'utf8').trim()
  );
  const paths = new Set([
    ...(await glob('**/*.js', {cwd: HEAD_DIR})),
    ...(await glob('**/*.js', {cwd: BASE_DIR})),
  ]);
  const artifacts = Array.from(paths, path => {
    const base = measure(`${BASE_DIR}/${path}`);
    const head = measure(`${HEAD_DIR}/${path}`);
    return {path, base, head, change: getChange(base.size, head.size)};
  }).sort((a, b) => b.change - a.change);

  const isCritical = ({path}) => CRITICAL_ARTIFACT_PATHS.has(path);
  const critical = [
    ...artifacts.filter(isCritical),
    ...artifacts.filter(
      artifact =>
        !isCritical(artifact) && Math.abs(artifact.change) > CRITICAL_THRESHOLD
    ),
  ];
  const significant = artifacts.filter(
    ({change}) => Math.abs(change) > SIGNIFICANCE_THRESHOLD
  );

  console.log(`Comparing: ${baseSha}...${headSha}

## Critical size changes

Includes critical production bundles, as well as any change greater than ${
    CRITICAL_THRESHOLD * 100
  }%:

${renderTable(critical)}

## Significant size changes

Includes any change greater than ${SIGNIFICANCE_THRESHOLD * 100}%:

${
  significant.length > 0
    ? `<details>
<summary>Expand to show</summary>

${renderTable(significant)}
</details>`
    : '(No significant changes)'
}`);

  const missing = Array.from(CRITICAL_ARTIFACT_PATHS).filter(
    path => !existsSync(`${HEAD_DIR}/${path}`)
  );
  if (missing.length > 0) {
    throw new Error(
      'These critical bundles are missing in the build. If that was intentional, ' +
        `update CRITICAL_ARTIFACT_PATHS: ${missing.join(', ')}`
    );
  }
}

main().catch(error => {
  console.error(error);
  process.exit(1);
});

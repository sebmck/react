'use strict';

// Reads what recording builds wrote down.

const fs = require('fs');
const path = require('path');

// The name of a point without its number.
const getName = ({key}) => key.slice(0, key.lastIndexOf('|'));

function countNames(points) {
  const counts = new Map();
  for (const point of points) {
    const name = getName(point);
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return counts;
}

// Whether a point of a development file is the one with the same key in production. If a name
// is there more often in one of them, their numbers don't mean the same.
function createComparison(builds, file, mode, points) {
  if (mode === 'production') {
    return () => true;
  }
  const production = Object.values(builds).find(
    build =>
      build.file === file &&
      build.mode === 'production' &&
      build.points.length > 0
  );
  const counts = countNames(points);
  const countsInProduction = countNames(production?.points ?? []);
  return point =>
    counts.get(getName(point)) === countsInProduction.get(getName(point));
}

// Adds up what ran, for each file of React in production. Points of the development files
// count if they're in the production file too.
function readPoints(folders) {
  const files = new Map();
  for (const folder of folders) {
    const builds = JSON.parse(
      fs.readFileSync(path.join(folder, 'points.json'), 'utf8')
    );
    const byName = new Map();
    for (const [name, {file, mode, points}] of Object.entries(builds)) {
      byName.set(name, {file, mode, points});
      if (mode === 'production') {
        const known = files.get(file) ?? new Map();
        files.set(file, known);
        for (const point of points) {
          if (!point.isRemoved && !known.has(point.key)) {
            known.set(point.key, {...point, hasRun: false});
          }
        }
      }
    }
    for (const entry of fs.readdirSync(folder)) {
      const match = entry.match(/^(.*)-(?:\d+|browser)\.bin$/);
      if (match === null) {
        continue;
      }
      const {file, mode, points} = byName.get(match[1]);
      const known = files.get(file);
      const isInProduction = createComparison(builds, file, mode, points);
      fs.readFileSync(path.join(folder, entry)).forEach((hasRun, i) => {
        const point =
          hasRun && isInProduction(points[i])
            ? known?.get(points[i].key)
            : undefined;
        if (point !== undefined) {
          point.hasRun = true;
        }
      });
    }
  }
  return files;
}

function countPoints(points) {
  const count = {functions: 0, allFunctions: 0, branches: 0, allBranches: 0};
  for (const {kind, hasRun} of points.values()) {
    const [ran, all] =
      kind === 'function'
        ? ['functions', 'allFunctions']
        : ['branches', 'allBranches'];
    count[all]++;
    count[ran] += hasRun ? 1 : 0;
  }
  return count;
}

// How many cases there are, and in how many each feature was used on the client.
function readFeatures(folders) {
  const cases = new Set();
  const byFeature = new Map();
  for (const folder of folders) {
    for (const entry of fs.readdirSync(folder)) {
      if (!entry.endsWith('.tsv')) {
        continue;
      }
      for (const line of fs
        .readFileSync(path.join(folder, entry), 'utf8')
        .split('\n')) {
        const [side, feature, name] = line.split('\t');
        if (side === 'client' && name !== undefined) {
          cases.add(name);
          byFeature.set(
            feature,
            (byFeature.get(feature) ?? new Set()).add(name)
          );
        }
      }
    }
  }
  return {
    cases: cases.size,
    byFeature: Object.fromEntries(
      [...byFeature].map(([feature, names]) => [feature, names.size])
    ),
  };
}

// What never ran, by function, with what's never called first.
function listNeverRan(points) {
  const byFunction = new Map();
  for (const {functionName, kind, condition, line, hasRun} of points.values()) {
    const entry = byFunction.get(functionName) ?? {
      name: functionName,
      isCalled: false,
      count: 0,
      neverRan: [],
    };
    byFunction.set(functionName, entry);
    entry.count++;
    if (kind === 'function') {
      entry.isCalled ||= hasRun;
    } else if (!hasRun) {
      entry.neverRan.push({kind, condition, line});
    }
  }
  return [...byFunction.values()]
    .filter(({name, isCalled, neverRan}) =>
      name === '(file)' ? neverRan.length > 0 : !isCalled || neverRan.length > 0
    )
    .sort(
      (a, b) => a.isCalled - b.isCalled || b.neverRan.length - a.neverRan.length
    );
}

module.exports = {readPoints, countPoints, readFeatures, listNeverRan};

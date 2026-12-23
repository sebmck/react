'use strict';

// Compares how long tests take with two builds, in milliseconds.
const SHORTEST = 50;

// For two runs right after each other, on the same computer.
function isSlower({before, after}) {
  return after > before * 1.5 && after > before + 500;
}

// Finds the tests to look at in two runs at another time. Then one computer can be busier,
// so this only takes those that got slower than most of the others.
function findSlowerTests(before, after) {
  const factors = Object.keys(after)
    .filter(id => Object.hasOwn(before, id))
    .map(id => after[id] / before[id])
    .sort((a, b) => a - b);
  // With only a few, a single one would decide what's normal.
  const usual =
    factors.length < 5
      ? 1
      : Math.max(1, factors[Math.floor(factors.length / 2)]);
  return Object.entries(after)
    .map(([id, duration]) => ({
      id,
      // Shorter ones aren't in the results.
      before: (before[id] ?? SHORTEST) * usual,
      after: duration,
    }))
    .filter(isSlower);
}

module.exports = {findSlowerTests, isSlower};

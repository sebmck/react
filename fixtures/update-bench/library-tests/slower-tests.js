'use strict';

// Compares how long tests take with two builds, in milliseconds.
const SHORTEST = 50;

// For two runs right after each other, on the same computer.
function isSlower({before, after}) {
  return after > before * 1.5 && after > before + 500;
}

// How many times as long the tests take, and of how many tests that's the median.
function compareSuite(before, after) {
  const factors = Object.keys(after)
    .filter(id => Object.hasOwn(before, id))
    .map(id => after[id] / before[id])
    .sort((a, b) => a - b);
  return {
    count: factors.length,
    factor: factors.length > 0 ? factors[Math.floor(factors.length / 2)] : 1,
  };
}

// If all tests of a suite take longer, findSlowerTests takes that for a busier computer. It can
// be, but it can also be React. With only a few tests, it's mostly chance.
function isSlowerSuite({count, factor}) {
  return count >= 10 && factor > 1.3;
}

// Finds the tests to look at in two runs at another time. Then one computer can be busier,
// so this only takes those that got slower than most of the others.
function findSlowerTests(before, after) {
  const {count, factor} = compareSuite(before, after);
  // With only a few, a single one would decide what's normal.
  const usual = count < 5 ? 1 : Math.max(1, factor);
  return Object.entries(after)
    .map(([id, duration]) => ({
      id,
      // Shorter ones aren't in the results.
      before: (before[id] ?? SHORTEST) * usual,
      after: duration,
    }))
    .filter(isSlower);
}

module.exports = {compareSuite, findSlowerTests, isSlower, isSlowerSuite};

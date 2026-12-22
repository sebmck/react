'use strict';

// Says whether two builds differ, or whether it could be chance.

function getMedian(numbers) {
  const sorted = [...numbers].sort((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2 === 1
    ? sorted[middle]
    : (sorted[middle - 1] + sorted[middle]) / 2;
}

// How often it gives a difference this large if all runs are split into two groups at
// random. They're the same random groups each time.
function getChance(first, second) {
  const all = [...first, ...second];
  const difference = Math.abs(getMedian(first) - getMedian(second));
  const times = 2000;
  let seed = 1;
  let larger = 0;
  for (let time = 0; time < times; time++) {
    for (let i = all.length - 1; i > 0; i--) {
      seed = (seed * 48271) % 2147483647;
      const j = seed % (i + 1);
      [all[i], all[j]] = [all[j], all[i]];
    }
    const other = Math.abs(
      getMedian(all.slice(0, first.length)) - getMedian(all.slice(first.length))
    );
    if (other >= difference * (1 - 1e-9)) {
      larger++;
    }
  }
  return larger / times;
}

// `a` and `a2` are runs of the same build, and `b` those of the other. The result is
// `clear` if the builds differ, `same` if they don't and it would show, and `unclear` if
// nobody can say. `isExact` is for what's nearly the same in each run, so that a few are
// enough.
function compare(a, b, a2, isExact) {
  const base = getMedian([...a, ...a2]);
  const value = getMedian(b);
  if (base === 0) {
    return {
      base,
      value,
      change: NaN,
      copy: 0,
      result: value === 0 ? 'same' : 'unclear',
    };
  }
  const change = value / base - 1;
  const copy = (getMedian(a2) - getMedian(a)) / base;
  const noise = Math.abs(copy);
  const isClear = isExact
    ? Math.abs(change) > Math.max(0.01, noise * 2)
    : b.length >= 4 &&
      Math.abs(change) > noise &&
      getChance([...a, ...a2], b) < 0.01;
  return {
    base,
    value,
    change,
    copy,
    result: isClear
      ? 'clear'
      : Math.abs(change) <= 0.02 && noise <= 0.02 && (isExact || b.length >= 4)
        ? 'same'
        : 'unclear',
  };
}

// How often these differences would be on one side by this much if each could as well be
// the other way around.
function getChanceOfDifferences(differences) {
  const getSum = signs =>
    Math.abs(
      differences.reduce(
        (sum, difference, i) =>
          sum + ((signs >> i) & 1 ? difference : -difference),
        0
      )
    );
  const count = 2 ** differences.length;
  const sum = getSum(count - 1);
  let larger = 0;
  for (let signs = 0; signs < count; signs++) {
    if (getSum(signs) >= sum * (1 - 1e-9)) {
      larger++;
    }
  }
  return larger / count;
}

// The same for times. What else runs on a machine changes from one round to the next, by
// more than what we look for, but it's about the same for all builds of a round. So this
// compares within each round. Less than 8 of them are never clear.
function compareRounds(a, b, a2) {
  const rounds = Math.min(a.length, b.length, a2.length);
  const changes = [];
  const copies = [];
  for (let i = 0; i < rounds; i++) {
    const base = (a[i] + a2[i]) / 2;
    if (base > 0 && b[i] > 0) {
      changes.push(b[i] / base - 1);
      copies.push((a2[i] - a[i]) / base);
    }
  }
  if (changes.length < rounds || rounds === 0) {
    return compare(a, b, a2, false);
  }
  const base = getMedian([...a, ...a2]);
  const change = getMedian(changes);
  const copy = getMedian(copies);
  const isClear =
    Math.abs(change) > Math.abs(copy) &&
    getChanceOfDifferences(changes.map(Math.log1p)) < 0.01;
  return {
    base,
    value: base * (1 + change),
    change,
    copy,
    result: isClear
      ? 'clear'
      : rounds >= 8 && Math.abs(change) <= 0.02 && Math.abs(copy) <= 0.02
        ? 'same'
        : 'unclear',
  };
}

module.exports = {getMedian, compare, compareRounds, getChanceOfDifferences};

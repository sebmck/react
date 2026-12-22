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

module.exports = {getMedian, compare};

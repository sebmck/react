'use strict';

// Each random app only depends on the numbers it got. So a list of them is an app too, that
// can be saved and made smaller, without knowing anything about the search.

// A search could wait for a number that isn't 0.
const MAX_ZEROS = 10000;

// Gives an app the numbers of another one, and then those of `next`, or only 0. `used` has
// what the app really got.
function replayNumbers(numbers, next) {
  const used = [];
  let zeros = 0;
  const random = n => {
    let number;
    if (used.length < numbers.length) {
      number = numbers[used.length] % n;
    } else if (next !== undefined) {
      number = next(n);
    } else {
      number = zeros++ < MAX_ZEROS ? 0 : zeros % n;
    }
    used.push(number);
    return number;
  };
  return {random, used};
}

// Leaves out and simplifies numbers for as long as `isStillWrong` says so.
async function shrinkNumbers(numbers, isStillWrong, maxRuns) {
  let runs = 0;
  let hasChanged = true;
  const attempt = async next => {
    if (runs >= maxRuns) {
      return false;
    }
    runs++;
    if (!(await isStillWrong(next))) {
      return false;
    }
    numbers = next;
    hasChanged = true;
    return true;
  };
  while (hasChanged && runs < maxRuns) {
    hasChanged = false;
    for (let size = numbers.length; size >= 1; size >>= 1) {
      for (let start = numbers.length - size; start >= 0; start -= size) {
        const end = start + size;
        const without = [...numbers.slice(0, start), ...numbers.slice(end)];
        if (
          !(await attempt(without)) &&
          numbers.slice(start, end).some(Boolean)
        ) {
          const zeros = numbers.map((n, i) => (i >= start && i < end ? 0 : n));
          await attempt(zeros);
        }
      }
    }
    for (let i = 0; i < numbers.length; i++) {
      for (const smaller of [1, numbers[i] >> 1, numbers[i] - 1]) {
        if (smaller > 0 && smaller < numbers[i]) {
          const next = [...numbers];
          next[i] = smaller;
          if (await attempt(next)) {
            break;
          }
        }
      }
    }
  }
  return numbers;
}

module.exports = {replayNumbers, shrinkNumbers};

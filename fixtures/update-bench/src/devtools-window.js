'use strict';

// What the window of DevTools knows about an app. It only gets lists of numbers that say
// what changed, so this follows them and builds the tree that someone would see.

// The same as in constants.js of react-devtools-shared.
const ADD = 1;
const REMOVE = 2;
const REORDER_CHILDREN = 3;
const UPDATE_TREE_BASE_DURATION = 4;
const UPDATE_ERRORS_OR_WARNINGS = 5;
const SET_SUBTREE_MODE = 7;
const SUSPENSE_ADD = 8;
const SUSPENSE_REMOVE = 9;
const SUSPENSE_REORDER_CHILDREN = 10;
const SUSPENSE_RESIZE = 11;
const SUSPENSE_SUSPENDERS = 12;
const APPLIED_ACTIVITY_SLICE_CHANGE = 13;
const ROOT = 11;

const HIDE_ELEMENTS = [{type: 1, value: 7, isEnabled: true}];

// `report` is called with what's wrong.
function createDevToolsWindow(report) {
  const elements = new Map();

  function add(getKey, [id, type, ...rest], strings) {
    if (elements.has(getKey(id))) {
      report('something was added twice');
    }
    if (type === ROOT) {
      elements.set(getKey(id), {name: 'root', key: null, children: []});
      return 7;
    }
    const [parentID, , name, key] = rest;
    elements.set(getKey(id), {
      name: `${strings[name]} (${type})`,
      key: strings[key],
      parent: getKey(parentID),
      children: [],
    });
    const parent = elements.get(getKey(parentID));
    if (parent === undefined) {
      report('something was added to an unknown parent');
    } else {
      parent.children.push(getKey(id));
    }
    return 8;
  }

  function remove(key) {
    const element = elements.get(key);
    if (element === undefined) {
      report('something unknown was removed');
      return;
    }
    if (element.children.length > 0) {
      report('something was removed before its children');
    }
    elements.delete(key);
    const parent = elements.get(element.parent);
    if (parent !== undefined) {
      parent.children = parent.children.filter(child => child !== key);
    }
  }

  function reorder(key, children) {
    const element = elements.get(key);
    if (
      element === undefined ||
      [...element.children].sort().join() !== [...children].sort().join()
    ) {
      report('something got the order of other children');
    } else {
      element.children = children;
    }
  }

  function readStrings(numbers) {
    const strings = [null];
    for (let i = 0; i < numbers.length; i += numbers[i] + 1) {
      const characters = numbers.slice(i + 1, i + 1 + numbers[i]);
      strings.push(String.fromCodePoint(...characters));
    }
    return strings;
  }

  function update(operations) {
    const [rendererID, , stringsLength] = operations;
    const getKey = id => `${rendererID}:${id}`;
    const strings = readStrings(operations.slice(3, 3 + stringsLength));
    let i = 3 + stringsLength;
    while (i < operations.length) {
      const [operation, first, second] = operations.slice(i, i + 3);
      switch (operation) {
        case ADD:
          i += add(getKey, operations.slice(i + 1, i + 8), strings);
          break;
        case REMOVE:
          for (const id of operations.slice(i + 2, i + 2 + first)) {
            remove(getKey(id));
          }
          i += 2 + first;
          break;
        case REORDER_CHILDREN: {
          const children = operations.slice(i + 3, i + 3 + second);
          reorder(getKey(first), Array.from(children, getKey));
          i += 3 + second;
          break;
        }
        case SUSPENSE_REORDER_CHILDREN:
          i += 3 + second;
          break;
        case UPDATE_TREE_BASE_DURATION:
        case SET_SUBTREE_MODE:
          i += 3;
          break;
        case UPDATE_ERRORS_OR_WARNINGS:
          i += 4;
          break;
        case SUSPENSE_ADD:
          i += 6 + Math.max(0, operations[i + 5]) * 4;
          break;
        case SUSPENSE_REMOVE:
          i += 2 + first;
          break;
        case SUSPENSE_RESIZE:
          i += 3 + Math.max(0, second) * 4;
          break;
        case SUSPENSE_SUSPENDERS:
          i += 2;
          for (let j = 0; j < first; j++) {
            i += 5 + operations[i + 4];
          }
          break;
        case APPLIED_ACTIVITY_SLICE_CHANGE:
          i += 2;
          break;
        default:
          report(`unknown operation ${operation}`);
          return;
      }
    }
  }

  function print() {
    const printElement = (key, depth) => {
      const element = elements.get(key);
      const line =
        ' '.repeat(depth) +
        element.name +
        (element.key === null ? '' : ` key=${element.key}`);
      return [
        line,
        ...element.children.flatMap(child => printElement(child, depth + 1)),
      ];
    };
    // Which root is first doesn't matter.
    return [...elements]
      .filter(([, element]) => element.parent === undefined)
      .map(([key]) => printElement(key, 0).join('\n'))
      .sort()
      .join('\n')
      .split('\n');
  }

  return {update, print};
}

module.exports = {createDevToolsWindow, HIDE_ELEMENTS};

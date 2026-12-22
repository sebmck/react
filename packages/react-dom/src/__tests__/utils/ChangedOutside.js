/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

'use strict';

// Changes the page in the same way as translators and extensions do. A translation is the
// same text in brackets, so without those, it still has to say what the app says.
//
// This also runs in real browsers, see fixtures/update-bench/check-changed-outside.js.

const TEXT_NODE = 3;
const ELEMENT_NODE = 1;

const translate = text => (/\S/.test(text) ? '[' + text + ']' : text);
const hasText = node => /\S/.test(node.textContent);
const isIgnored = element => element.nodeName === 'TEXTAREA';

function getTexts(root) {
  const texts = [];
  const visit = node => {
    if (node.nodeType === TEXT_NODE) {
      texts.push(node);
    } else if (node.nodeName !== 'FONT' && !isIgnored(node)) {
      node.childNodes.forEach(visit);
    }
  };
  visit(root);
  return texts.filter(hasText);
}

function createFont(attributes, child) {
  const font = document.createElement('font');
  for (const name in attributes) {
    font.setAttribute(name, attributes[name]);
  }
  font.appendChild(child);
  return font;
}

// Chrome merges texts that are next to each other. Then it puts the translation of each
// part before the text, in two font elements, and removes the text.
// https://github.com/react/react/issues/11538#issuecomment-390386520
// https://martijnhols.nl/blog/everything-about-google-translate-crashing-react
function translateLikeChrome(root) {
  document.documentElement.classList.add('translated-ltr');
  root.normalize();
  const style = {style: 'vertical-align: inherit;'};
  getTexts(root).forEach(text => {
    text.nodeValue
      .split(/(\d+)/)
      .filter(Boolean)
      .forEach(part => {
        const translated = document.createTextNode(translate(part));
        text.parentNode.insertBefore(
          createFont(style, createFont(style, translated)),
          text,
        );
      });
    text.remove();
  });
}

// Edge doesn't mark the page, and uses one font element with its own attributes.
// https://github.com/alexspeller/translation-resilience
function translateLikeEdge(root) {
  getTexts(root).forEach((text, i) => {
    const attributes = {_msttexthash: '27820', _msthash: String(i)};
    text.replaceWith(
      createFont(
        attributes,
        document.createTextNode(translate(text.nodeValue)),
      ),
    );
  });
}

// Firefox takes everything out of a block. Then it puts the elements back, and texts, for
// which it uses those that were there before, from the first one on. Texts that were next
// to each other are only one afterwards, and comments are gone.
// Before that, it sets the language of the page.
// `merge` in toolkit/components/translations/content/translations-document.sys.mjs
function translateLikeFirefox(root) {
  document.documentElement.lang = 'xx';
  const isBlock = element =>
    Array.from(element.childNodes).some(
      node => node.nodeType === TEXT_NODE && hasText(node),
    );
  const merge = element => {
    const nodes = Array.from(element.childNodes);
    const texts = nodes.filter(node => node.nodeType === TEXT_NODE);
    const translated = [];
    nodes.forEach(node => {
      node.remove();
      if (node.nodeType === ELEMENT_NODE) {
        translated.push(node);
      } else if (node.nodeType === TEXT_NODE) {
        if (typeof translated[translated.length - 1] === 'string') {
          translated[translated.length - 1] += node.data;
        } else {
          translated.push(node.data);
        }
      }
    });
    translated.forEach(item => {
      if (typeof item === 'string') {
        const text = texts.shift();
        text.data = translate(item);
        element.appendChild(text);
      } else {
        if (hasText(item) && !isIgnored(item)) {
          merge(item);
        }
        element.appendChild(item);
      }
    });
  };
  const visit = element => {
    if (isBlock(element)) {
      merge(element);
    } else if (!isIgnored(element)) {
      Array.from(element.children).forEach(visit);
    }
  };
  visit(root);
}

// Safari creates a new text for each one in a paragraph. It takes the elements around them
// out, and puts them back in the order of the translation. If that needs one of them twice,
// it copies it. This doesn't do that, because we don't find the copies.
// `replace` in Source/WebCore/editing/TextManipulationController.cpp
function translateParagraphLikeSafari(paragraph) {
  const texts = getTexts(paragraph).map(text => {
    const parents = [];
    let node = text;
    while ((node = node.parentNode) !== paragraph) {
      parents.unshift(node);
    }
    return {parents, text};
  });
  texts.forEach(({parents, text}) => {
    text.remove();
    parents.forEach(element => element.remove());
  });
  texts.forEach(({parents, text}) => {
    let parent = paragraph;
    parents.forEach(element => {
      if (element.parentNode !== parent) {
        parent.appendChild(element);
      }
      parent = element;
    });
    parent.appendChild(document.createTextNode(translate(text.data)));
  });
}

function translateLikeSafari(root) {
  const isParagraph = element =>
    Array.from(element.childNodes).some(
      node => node.nodeType === TEXT_NODE && hasText(node),
    ) &&
    // Everything in it is part of the text.
    Array.from(element.querySelectorAll('*')).every(
      node => hasText(node) && node.nodeName !== 'FONT',
    );
  const visit = element => {
    if (isParagraph(element)) {
      translateParagraphLikeSafari(element);
      return;
    }
    Array.from(element.childNodes).forEach(node => {
      if (node.nodeType === TEXT_NODE && hasText(node)) {
        node.replaceWith(document.createTextNode(translate(node.data)));
      } else if (node.nodeType === ELEMENT_NODE && !isIgnored(node)) {
        visit(node);
      }
    });
  };
  visit(root);
}

const translators = {
  Chrome: translateLikeChrome,
  Edge: translateLikeEdge,
  Firefox: translateLikeFirefox,
  Safari: translateLikeSafari,
};

// Extensions that mark words or numbers, for example to call them.
function wrapInExtension(node) {
  const mark = document.createElement('mark');
  node.replaceWith(mark);
  mark.appendChild(node);
}

// Grammarly and password managers put an element next to a field.
function addExtensionElement(node) {
  const element = document.createElement('grammarly-extension');
  element.setAttribute('data-grammarly-shadow-root', 'true');
  node.parentNode.insertBefore(element, node.nextSibling);
}

// The same numbers for the same seed.
function createRandom(seed) {
  let state = seed * 2654435761;
  return max => {
    state = (state + 0x6d2b79f5) | 0;
    let value = Math.imul(state ^ (state >>> 15), 1 | state);
    value ^= value + Math.imul(value ^ (value >>> 7), 61 | value);
    return ((value ^ (value >>> 14)) >>> 0) % max;
  };
}

// An app whose next version is similar to the one before.
function createRandomApp(React, ReactDOM, random) {
  const {Fragment} = React;
  const Text = ({text}) => text;
  const Group = ({children}) => children;
  // A bug in an app also takes nodes out. Then, what isn't updated stays wrong.
  const hasBugs = random(4) === 0;
  // If something else also translates what an extension wrapped, nobody can tell whether the
  // text in there is a translation or belongs to the extension.
  const isTranslated = random(4) > 0;
  const portalTarget = document.createElement('section');
  let nextKey = 1;
  let expected;

  const createNode = depth => ({
    key: nextKey++,
    kind: depth === 0 ? 'section' : pick(depth > 3 ? leaves : kinds),
    text: createText(),
    isKeyed: random(3) === 0,
    children: Array.from(
      {length: depth > 3 ? 0 : random(4) + (depth === 0 ? 1 : 0)},
      () => createNode(depth + 1),
    ),
  });
  const pick = list => list[random(list.length)];
  const createText = () =>
    pick(['a', 'one ', ' two', ' 3', '4 ', 'five 5 five', 'x\ny']) + random(10);
  const leaves = ['text', 'text', 'text', 'Text', 'only', 'textarea', 'none'];
  const kinds = ['section', 'b', 'span', 'group', 'fragment', ...leaves];
  if (random(3) === 0) {
    kinds.push('portal');
  }

  const change = (node, depth) => {
    if (random(3) === 0) {
      node.text = createText();
    }
    if (random(8) === 0 && depth > 0) {
      node.kind = node.kind === 'none' ? 'text' : 'none';
    }
    const {children} = node;
    if (random(5) === 0 && depth < 4) {
      children.splice(random(children.length + 1), 0, createNode(depth + 1));
    }
    if (random(6) === 0 && children.length > 0) {
      children.splice(random(children.length), 1);
    }
    if (random(6) === 0 && children.length > 1) {
      children.push(children.shift());
    }
    children.forEach(child => change(child, depth + 1));
  };

  const createElement = node => {
    const {key, kind, text} = node;
    const children = node.children.map(createElement);
    const create = (type, props = null) =>
      React.createElement(type, {key, ...props}, ...children);
    switch (kind) {
      case 'none':
        return null;
      case 'text':
        return node.isKeyed ? <Text key={key} text={text} /> : text;
      case 'Text':
        return <Text key={key} text={text} />;
      case 'only':
        return <i key={key}>{text}</i>;
      case 'textarea':
        return <textarea key={key} readOnly={true} />;
      case 'group':
        return create(Group);
      case 'fragment':
        return create(Fragment);
      case 'portal':
        // A text directly in a container can also be from something else.
        return ReactDOM.createPortal(
          <section>{children}</section>,
          portalTarget,
          String(key),
        );
      default:
        return create(kind, node.isKeyed ? {className: 'c' + key} : undefined);
    }
  };

  const getExpected = node => {
    let page = '';
    let portal = '';
    const {kind, text} = node;
    if (kind === 'text' || kind === 'Text' || kind === 'only') {
      page = text;
    } else if (kind !== 'none' && kind !== 'textarea') {
      node.children.forEach(child => {
        const result = getExpected(child);
        page += result.page;
        portal += result.portal;
      });
      if (kind === 'portal') {
        portal += page;
        page = '';
      }
    }
    return {page, portal};
  };

  const changeFromOutside = target => {
    [target, portalTarget].forEach(place => {
      if (isTranslated && random(3) > 0) {
        translators[pick(Object.keys(translators))](place);
      }
      const nodes = Array.from(place.querySelectorAll('*'));
      const texts = getTexts(place);
      if (!isTranslated && random(3) > 0 && texts.length > 0) {
        wrapInExtension(pick(texts));
      }
      if (random(3) === 0 && nodes.length > 0) {
        addExtensionElement(pick(nodes));
      }
      if (hasBugs && nodes.length > 0) {
        const node = pick(nodes);
        if (random(2) === 0) {
          node.remove();
        } else {
          place.appendChild(node);
        }
      }
    });
  };

  const tree = createNode(0);
  let isFirst = true;
  return {
    hasBugs,
    next() {
      if (!isFirst) {
        change(tree, 0);
      }
      isFirst = false;
      expected = getExpected(tree);
      return {element: createElement(tree), change: changeFromOutside};
    },
    check(target) {
      const actual = target.textContent.replace(/[[\]]/g, '');
      if (!hasBugs && actual !== expected.page) {
        // eslint-disable-next-line react-internal/prod-error-codes
        throw new Error(
          `Expected ${JSON.stringify(expected.page)}, but the page has ` +
            `${JSON.stringify(actual)}: ${target.innerHTML}`,
        );
      }
      const portal = portalTarget.textContent.replace(/[[\]]/g, '');
      if (!hasBugs && sort(portal) !== sort(expected.portal)) {
        // eslint-disable-next-line react-internal/prod-error-codes
        throw new Error(
          `Expected ${JSON.stringify(expected.portal)}, but the portal has ` +
            `${JSON.stringify(portal)}: ${portalTarget.innerHTML}`,
        );
      }
    },
  };
}

// The order of two portals in the same container depends on when they were added.
const sort = text => text.split('').sort().join('');

// What translators change in the root element.
function resetTranslation() {
  document.documentElement.lang = '';
  document.documentElement.className = '';
}

module.exports = {
  createRandom,
  createRandomApp,
  resetTranslation,
  translators,
  wrapInExtension,
};

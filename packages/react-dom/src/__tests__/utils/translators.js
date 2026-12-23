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

// What translators change in the root element.
function resetTranslation() {
  document.documentElement.lang = '';
  document.documentElement.className = '';
}

module.exports = {getTexts, resetTranslation, translators};

/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

import hyphenateStyleName from './hyphenateStyleName';

const aliases: Map<string, string> = new Map([
  ['htmlFor', 'for'],
  // HTML and SVG attributes, but the SVG attribute is case sensitive.
  ['crossOrigin', 'crossorigin'],
  ['xmlnsXlink', 'xmlns:xlink'],
]);

// Attributes that are the hyphenated form of their prop. Except for the first
// two, this is a list of all SVG attributes that need special casing.
// Regular attributes that just accept strings.
(
  'acceptCharset httpEquiv accentHeight alignmentBaseline arabicForm ' +
  'baselineShift capHeight clipPath clipRule colorInterpolation ' +
  'colorInterpolationFilters colorProfile colorRendering dominantBaseline ' +
  'enableBackground fillOpacity fillRule floodColor floodOpacity ' +
  'fontFamily fontSize fontSizeAdjust fontStretch fontStyle fontVariant ' +
  'fontWeight glyphName glyphOrientationHorizontal ' +
  'glyphOrientationVertical horizAdvX horizOriginX imageRendering ' +
  'letterSpacing lightingColor markerEnd markerMid markerStart maskType ' +
  'overlinePosition overlineThickness paintOrder pointerEvents ' +
  'renderingIntent shapeRendering stopColor stopOpacity ' +
  'strikethroughPosition strikethroughThickness strokeDasharray ' +
  'strokeDashoffset strokeLinecap strokeLinejoin strokeMiterlimit ' +
  'strokeOpacity strokeWidth textAnchor textDecoration textRendering ' +
  'transformOrigin underlinePosition underlineThickness unicodeBidi ' +
  'unicodeRange unitsPerEm vAlphabetic vHanging vIdeographic ' +
  'vMathematical vectorEffect vertAdvY vertOriginX vertOriginY ' +
  'wordSpacing writingMode xHeight'
)
  .split(' ')
  // Most apps use few of these, so they're hyphenated when they're first needed.
  .forEach(name => aliases.set(name, ''));

export default function getAttributeAlias(name: string): string {
  const alias = aliases.get(name);
  if (alias === undefined) {
    return name;
  }
  if (alias !== '') {
    return alias;
  }
  const hyphenated = hyphenateStyleName(name);
  aliases.set(name, hyphenated);
  return hyphenated;
}

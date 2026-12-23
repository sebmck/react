/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

// Shared by the resources of the client renderer and by ReactDOMClientFloat, which is in
// react-dom so that only apps that call preload(), preinit() and the others need it.

export type LoadingState = number;
export const NotLoaded = /*       */ 0b000;
export const Loaded = /*          */ 0b001;
export const Errored = /*         */ 0b010;
export const Settled = /*         */ 0b011;
export const Inserted = /*        */ 0b100;

export function getStylesheetSelectorFromKey(key: string): string {
  return `link[rel="stylesheet"]${key}`;
}

export function getScriptSelectorFromKey(key: string): string {
  return 'script[async]' + key;
}

/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

// The browser prefers this over the src. Only media elements have it.
/** @noinline */
export function clearSrcObject(domElement: any): void {
  if (domElement.srcObject) {
    domElement.srcObject = null;
  }
}

/** @noinline */
export function setSrcObject(domElement: Element, tag: string, value: any) {
  // We optimistically create the URL regardless of object type. This lets us
  // support cross-realms and any type that the browser supports like new types.
  let url;
  try {
    url = URL.createObjectURL(value as any);
  } catch (error) {
    if (tag === 'img') {
      throw error;
    }
    // Browsers don't create a URL for a MediaStream anymore. This throws for
    // anything that isn't one.
    (domElement as any).srcObject = value;
    domElement.removeAttribute('src');
    return;
  }
  clearSrcObject(domElement);
  const loadEvent = tag === 'img' ? 'load' : 'loadstart';
  const cleanUp = () => {
    // Once the object has started loading, then it's already collected by the
    // browser and it won't refer to it by the URL anymore so we can now revoke it.
    URL.revokeObjectURL(url);
    domElement.removeEventListener(loadEvent, cleanUp);
    domElement.removeEventListener('error', cleanUp);
  };
  domElement.addEventListener(loadEvent, cleanUp);
  domElement.addEventListener('error', cleanUp);
  domElement.setAttribute('src', url);
}

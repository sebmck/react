/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

// The only link that works without an href. Browsers that don't know imagesrcset would
// load the wrong image if it had one.
export default function isImagePreloadWithoutHref(props: any): boolean {
  return (
    props.rel === 'preload' &&
    props.as === 'image' &&
    props.href == null &&
    typeof props.imageSrcSet === 'string' &&
    props.imageSrcSet !== ''
  );
}

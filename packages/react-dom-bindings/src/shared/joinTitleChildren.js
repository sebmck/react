/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

// A <title> can only have text. With JSX, <title>{name} | Page</title> has two
// children, so we join them. Anything that isn't text stays as it is.
function joinTitleChildren(children: any): any {
  if (!Array.isArray(children)) {
    return children;
  }
  let text = '';
  for (let i = 0; i < children.length; i++) {
    const child = children[i];
    if (
      typeof child === 'string' ||
      typeof child === 'number' ||
      typeof child === 'bigint'
    ) {
      // $FlowFixMe[unsafe-addition] Flow doesn't want us to use `+` with a bigint.
      text += child;
    } else if (child != null && typeof child !== 'boolean') {
      return children;
    }
  }
  return text;
}

export default joinTitleChildren;

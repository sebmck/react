/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

function describeDependency(dependency: mixed): string {
  try {
    // Unlike other conversions, this also works for symbols.
    // eslint-disable-next-line react-internal/safe-string-coercion
    return String(dependency);
  } catch (error) {
    // An object can't always be converted, for example if it has no prototype.
    return '{…}';
  }
}

// This is only for warnings, so it must not throw for any value.
export default function describeHookDependencies(
  dependencies: Array<mixed>,
): string {
  return `[${dependencies.map(describeDependency).join(', ')}]`;
}

/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow
 */

const STATIC_RESOURCE_TYPES = /^(css|script|font|img|image|input|link)$/;

export default function estimateBandwidth(): number {
  // Estimate the current bandwidth for downloading static resources given resources already
  // loaded.
  // $FlowFixMe[method-unbinding]
  if (typeof performance.getEntriesByType === 'function') {
    let count = 0;
    let bits = 0;
    const resourceEntries = performance.getEntriesByType('resource');
    for (let i = 0; i < resourceEntries.length; i++) {
      const entry: any = resourceEntries[i];
      const transferSize: number = entry.transferSize;
      const duration = entry.duration;
      if (
        !transferSize ||
        !duration ||
        !STATIC_RESOURCE_TYPES.test(entry.initiatorType)
      ) {
        // Skip cached, cross-origin entries and resources likely to be dynamically generated.
        continue;
      }
      // Find any overlapping entries that were transferring at the same time since the total
      // bps at the time will include those bytes.
      let overlappingBytes = 0;
      const parentEndTime: number = entry.responseEnd;
      let j;
      for (j = i + 1; j < resourceEntries.length; j++) {
        const overlapEntry: any = resourceEntries[j];
        const overlapStartTime = overlapEntry.startTime;
        if (overlapStartTime > parentEndTime) {
          break;
        }
        const overlapTransferSize: number = overlapEntry.transferSize;
        if (
          !overlapTransferSize ||
          !STATIC_RESOURCE_TYPES.test(overlapEntry.initiatorType)
        ) {
          continue;
        }
        const overlapEndTime: number = overlapEntry.responseEnd;
        overlappingBytes +=
          overlapTransferSize *
          (overlapEndTime < parentEndTime
            ? 1
            : (parentEndTime - overlapStartTime) /
              (overlapEndTime - overlapStartTime));
      }
      // Skip past any entries we already considered overlapping.
      i = j - 1;

      bits += ((transferSize + overlappingBytes) * 8) / (duration / 1000);
      if (++count > 10) {
        // We have enough to get an average.
        break;
      }
    }
    if (count > 0) {
      return bits / count / 1e6;
    }
  }

  // Fallback to the navigator.connection estimate if available
  // $FlowFixMe[prop-missing]
  const connection = navigator.connection;
  if (connection && typeof connection.downlink === 'number') {
    return connection.downlink;
  }

  // Otherwise, use a default of 5mbps to compute heuristics.
  return 5;
}

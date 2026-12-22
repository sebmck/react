import React, {useMemo} from 'react';

export {React};

export function useMemoInLibrary() {
  return useMemo(() => 'memo', []) + React.useRef(' ref').current;
}

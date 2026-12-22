import {useId} from 'react';
import {useLibrary} from 'commonjs-library';

export default function Lazy() {
  return (
    <u>
      lazy {useLibrary()} {useId() === '' ? '' : 'id'}
    </u>
  );
}

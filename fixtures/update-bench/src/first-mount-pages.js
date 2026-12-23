// The pages of first-mount.js, for the client and the server.

import {useEffect, useState} from 'react';

const COUNT = 10;

function Item({number}) {
  const [value] = useState(number);
  useEffect(() => {}, []);
  return (
    <p className="item" onClick={() => {}}>
      Item {value}
    </p>
  );
}

function Field({number}) {
  const [value] = useState(number);
  return (
    <li className="row">
      <b>{value}</b>
      <a href="#here" onClick={() => {}}>
        Row {number}
      </a>
      <input defaultValue="Text" />
    </li>
  );
}

const numbers = Array.from({length: COUNT}, (_, i) => i);

export const PAGES = {
  small: (
    <main>
      {numbers.map(number => (
        <Item key={number} number={number} />
      ))}
    </main>
  ),
  fields: (
    <ul>
      {numbers.map(number => (
        <Field key={number} number={number} />
      ))}
    </ul>
  ),
};

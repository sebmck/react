import {renderToString} from 'react-dom/server';
import {cases} from './forms-cases';

export const renderToHTML = name => {
  const App = cases[name];
  return renderToString(<App />);
};

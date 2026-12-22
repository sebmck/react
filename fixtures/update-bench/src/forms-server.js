import {renderToString} from 'react-dom/server.browser';
import {cases} from './forms-cases';

window.renderToHTML = name => {
  const App = cases[name];
  return renderToString(<App />);
};

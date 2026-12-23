import {renderToString} from 'react-dom/server';
import {PAGES} from './first-mount-pages';

export const renderPage = name => renderToString(PAGES[name]);

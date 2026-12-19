import { renderToString } from 'react-dom/server';
import { App, driver } from './app.js';

export function renderFixture() {
  return {
    html: renderToString(<App />),
    startedRequests: driver.searching('') || driver.lookingUp() || driver.matrixLoading(),
  };
}

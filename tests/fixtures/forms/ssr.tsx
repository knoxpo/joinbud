import { preloadFormWidgets } from '@joinbud/forms/ui';
import { renderToString } from 'react-dom/server';
import { App, driver } from './app.js';

// renderToString cannot wait for a widget that loads on first use.
await preloadFormWidgets();

export function renderFixture() {
  return {
    html: renderToString(<App />),
    startedRequests: driver.searching('') || driver.lookingUp() || driver.matrixLoading(),
  };
}

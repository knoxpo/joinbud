// The fixture's component, shared by the server render (run.ts) and the browser (main.ts).
// Compiled just in time, so neither needs an Angular build step.
import '@angular/compiler';
import { Component } from '@angular/core';
import { injectFeature } from './features.ts';

const Footer = Component({
  selector: 'app-footer',
  template: `<output data-part="app.footer">{{ footer().value }}</output>`,
})(
  class {
    readonly footer = injectFeature('app.footer');
  },
);
export const App = Component({
  selector: 'app-root',
  imports: [Footer],
  template: `
    <output data-part="app.header">{{ header().value }}</output>
    <app-footer />
    @if (exporting().available) {
      <button id="export" type="button">Export</button>
    }
  `,
})(
  class {
    readonly header = injectFeature('app.header');
    readonly exporting = injectFeature('app.export');
  },
);

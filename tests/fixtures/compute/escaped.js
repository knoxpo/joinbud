// A-32: nothing is called here, but all of it can run later.
import * as accounting from 'virtual:joinbud/compute/accounting';

globalThis.addEventListener('message', (event) =>
  // biome-ignore lint/performance/noDynamicNamespaceImportAccess: the fixture is the dynamic access.
  accounting[event.data.name](event.data.input),
);

// A-32: nothing is called here, but all of it can run later.
import * as accounting from 'virtual:joinbud/compute/accounting';

globalThis.addEventListener('message', (event) => accounting[event.data.name](event.data.input));

import { createInjector } from '@joinbud/di';
import { invoice } from './model';

const injector = createInjector({ providers: [invoice] });
const draft = injector.get(invoice);
document.body.textContent = JSON.stringify([draft.value.peek().lines[0].item, draft.dirty.peek()]);
injector.dispose();

# @joinbud/delta-angular

Angular bindings for [`@joinbud/delta`](../delta). Not published.

```ts
import { toAngularSignal } from '@joinbud/delta-angular';

@Component({ template: `<output>{{ total() }}</output>` })
export class InvoiceTotal {
  readonly total = toAngularSignal(invoice.grandTotal);
}
```

`toAngularSignal(source)` returns a native, read-only Angular signal that follows a Delta signal. It is one-way (Delta owns the value), uses only public Angular APIs, needs no RxJS, and works with zoneless and zone-based change detection. Call it in an injection context or pass `{ injector }`; the subscription ends when that context is destroyed.

`fromAngularSignal(source, { injector? })` goes the other way: a read-only Delta signal that follows an Angular signal, so Angular state can feed Delta computeds and collections. It updates when Angular runs its effects, not synchronously with the Angular write, because Angular has no public synchronous subscription.

Server rendering with `@angular/platform-server` and client hydration both work; the application is destroyed after a server render, so nothing stays subscribed.

Licensed under either of [MIT](./LICENSE-MIT) or [Apache-2.0](./LICENSE-APACHE) at your option.

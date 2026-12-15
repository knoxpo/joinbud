# Functional injection and committed ownership

An injector identifies tokens and service descriptors by object identity. Provider configuration is immutable after construction. Lookup searches from the current owner towards the application root. A selected factory executes with the injector that registered it. A root service binds independently in each application or request root. Providing that descriptor in a descendant gives the descendant a separate instance.

Single providers accept a borrowed value, a factory, an existing-token alias or a service descriptor. Registering a second single provider requires an explicit override. Multi tokens use ordered registrations and return a stable frozen collection from the nearest owner. Requesting parent composition puts ancestors first, preserving registration order within each owner. An optional miss returns undefined. Self restricts lookup to the current injector, while skip-self starts at the parent. Combining them is invalid.

## Construction and publication

Factories must perform pure synchronous allocation. Capture dependencies with inject during a factory or synchronous injection context. Use onActivate for external work and onDispose for final cleanup. Each factory group owns an initially inactive reactive scope, so signal effects registered during construction also wait for activation. A borrowed value or alias gives the injector no right to call dispose on that value.

A resolution collects the candidate entries needed by one consumer. Reading a candidate never starts its work, including when the provider lives in an already active ancestor. Before commit the binding holds a weak reference to the candidate. Concurrent consumers of the same owner and key can share the candidate and its dependencies. A discard drops the caller's references. Pure speculative allocation must be collectable when a renderer abandons a render without calling cleanup. Only committed construction participates in final owner cleanup.

Commit publishes dependencies before dependants. Active owners activate new entries at commit. Inactive owners wait for an explicit activate call. A synchronous get uses this same protocol and commits before returning. Construct creates a fresh service under the requesting owner with the same lifecycle. Factory exceptions restore the context and allow the next lookup to retry. Cycle diagnostics include the token path. Publication rejects reentrant access to the participating injector tree while running synchronous activation callbacks. Capture injected dependencies during construction. Directly inferred provider arrays and overrides check values, factory results and alias targets against their tokens. An array deliberately widened to the generic Provider type has erased those individual key types.

## Owner lifetime

An inactive child stays detached from its parent until it commits its own entries or activates. Disposing a parent closes committed children first, then its own services in reverse acquisition order. Deactivation stops external work and allows later reactivation of the same instances. Disposal is final and idempotent. Cleanup continues after individual failures and reports accumulated errors. Errors from the effects of an injector's services go to `InjectorOptions.onError`, which children inherit; without it they are reported without ending the process. Each injector controls activation of its own entries.

The React adapter can retain a resolution across a successful render, commit it after React commits, lease the owner while mounted and deactivate on cleanup. A later renderer fixture must separately prove abandonment, Strict Mode replay and final disposal.

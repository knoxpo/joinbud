# Resources and state modules

## Ownership and loading

Construct a resource inside an editor, application or request owner. Construction without an owner leaves it idle. An explicit scope starts observation on activation and stops it on deactivation. Supplying an already active scope authorizes the resource to start. During speculative React construction, use the new service's own activation hooks. The checked catalog example creates its resource without an active scope, discards one candidate, then commits another and observes exactly one read.

The synchronous params reader collects dependencies. Each automatic run captures the settled parameters and its own abort controller. Parameter changes, refresh, cancellation and disposal supersede older operations. A loader that ignores its signal can continue physically. Its late resolution or rejection cannot publish a new value, error or loading state. Preload authorizes a single server/application read without enabling continuous observation.

Initial work reports loading. A later read retains the prior value and reports refreshing until success, failure or cancellation. Errors and cancellation also retain that value. Render status and error alongside the value. Refresh requires an active owner. A successful preload can be transferred using an explicit versioned codec, parameter key, root/scope namespace and freshness window. Apply a validated seed before activating the client. HTML transport and renderer hydration belong to the separate SSR integration.

A resource executes reads. Actions run once for each explicit invocation. An action forwards the caller's optional idempotency key to its handler. The application and its server decide whether equivalent mutation requests may be deduplicated.

## Timing and cache boundaries

The default policy makes one attempt. Retry policies bound total attempts to 16, and abort cancels a pending backoff. Debounce postpones a parameter-driven start after the last change. Throttle sets its minimum interval from the previous start. Manual refresh bypasses both schedules and requests fresh data.

Cache sharing requires a supplied cache object, explicit namespaced parameter key and maximum age. Use independent cache instances for separate server requests or security domains. A zero freshness window still allows overlapping work to be shared. The last interested consumer aborts an unfinished load. Clear a cache to evict successful values and abort all current loads. Capacity is bounded; when every slot is in use, a new unique key receives an error.

## Store and adapter behavior

Structured stores accept shallow patches and retain references for unchanged top-level properties. Actions batch signal notifications. Normalized records can use reactive maps keyed by entity ID. A map separates value, membership, size, ordered keys and entries. A reactive set tracks each member independently. Construct stores and collections per owner for SSR.

The optional HTTP client derives its defaults from the owning request. Interceptors run in registration order on the way out and unwind around the response. Relative and absolute targets must share the client's HTTP origin. Redirects are rejected. Cancellation uses the standard Request signal. Each call supplies a decoder, and unsuccessful HTTP responses reject before decoding. HTTP headers and credentials are outside resource transfer data.

The Observable adapter begins with an explicit initial value. It subscribes when its owner activates and releases that subscription on deactivation. Completion retains the last accepted snapshot. Failures expose an error signal. Late callbacks from an old subscription are ignored. Signal-to-Observable subscribers receive the current snapshot on each activation, followed by settled updates, and complete on final disposal. The optional RxJS entry supplies a real pipeable Observable. Neither core signals nor the structural adapter imports RxJS.

## Executed evidence

Bun ran the four package suites against their exported ESM entries on this Mac. The resource race fixture checks A-12 across parameter replacement, explicit cancellation, disposal and an uncooperative loader. Cache tests cover shared work, last-consumer cancellation, expiry and request separation. HTTP tests use an ephemeral loopback server with two concurrent request-local header sets. The store tests count per-key observations. Observable tests exercise terminal events, disposal and actual RxJS 7.8.2 operators. The checked catalog and Observable examples also execute through the installed workspace packages.

# Guards

Guards are functions on a route that decide whether a navigation may enter or leave it, and can send the user to another URL instead.

Use entry guards to keep pages behind sign-in or permissions, and to hide features a user cannot use. Use leave guards to protect unsaved work. Guards run before anything renders, so a refused navigation never shows the protected page, not even for a moment.

## The four kinds

| Field              | Runs                                                     | Typical use                                   |
| ------------------ | -------------------------------------------------------- | --------------------------------------------- |
| `canMatch`         | While matching, before the route's lazy children load    | Feature flags, and roles that change the tree |
| `canActivate`      | When the route enters                                    | Permissions for one page                      |
| `canActivateChild` | When any descendant enters, on each ancestor that has it | Sign-in for a whole area                      |
| `canDeactivate`    | When the route leaves                                    | Unsaved drafts                                |

To put a route behind a feature flag, use the guard from [JoinBud Features](../features/joinbud.md).

Each field takes a list. Guards in a list run one after another, and the first one that does not allow stops the attempt. [The navigation lifecycle](navigation-lifecycle.md#from-a-click-to-the-rendered-page) shows where each kind runs.

## Entry guards

An entry guard is an `EntryGuard`: it receives a context and returns a decision, directly or as a promise. The context has the candidate `route` with its params and query, an `injector` scoped to the route, and an `abortSignal`.

This shop keeps its account pages behind sign-in. The guard sits on the `account` route as `canActivateChild`, so it runs for every page that enters under `/account`, including a move from orders to settings:

::example routing-guards#entry

::example routing-guards#routes

`canActivate` runs once when its own route enters. `canActivateChild` runs on each ancestor for every entering descendant: the context's `route` is the child, `policyOwner` is the ancestor that declared the guard, and `injector` is the ancestor's. Ancestors run before descendants, and a route's `canActivateChild` runs before its child's `canActivate`.

`canMatch` is different. A `false` does not deny the navigation: the matcher skips that route and tries the next sibling, before the route's lazy children are imported. In the example, a user who is not an admin gets the not-found page at `/admin/users`, and the admin feature's code never loads.

### What a guard returns

A guard returns a `GuardDecision`:

```mermaid
flowchart LR
  Guard["Guard decision"] -->|true| Next["Next guard or step"]
  Guard -->|false| Denied["denied, nothing changes"]
  Guard -->|redirectTo| Redirect["redirect result"]
  Redirect -->|maxRedirects above 0| Follow["navigate to the new URL"]
  Redirect -->|default| Caller["your code decides"]
```

- `true` lets the attempt continue.
- `false` ends it as `denied`. The current page, its data and its drafts stay as they were. In `canMatch`, `false` means "try the next route" instead.
- `{ redirectTo: '/login' }` ends it with a `redirect` result. The URL must be root-relative.

Anything else rejects the navigation with `invalid-guard-decision`. A guard that throws rejects it with the error.

## Redirects

A redirect is a result, not an automatic navigation. Your code chooses whether to follow it, and how to write history:

::example routing-guards#redirect

Pass `maxRedirects` to let the navigation follow up to that many redirects in one call. A redirect back to a URL it already visited, or one past the budget, ends as `redirect-loop` with the offending `href`. A newer navigation stops the chain as `superseded`.

## Leave guards

A leave guard is a `LeaveGuard` in `canDeactivate`. It runs on a committed route that is not in the new plan, deepest route first, before any entry guard. Its context differs from an entry guard's:

| Field         | Value                                                                |
| ------------- | -------------------------------------------------------------------- |
| `current`     | The committed match of the route being left                          |
| `data`        | That route's resolved data                                           |
| `injector`    | That route's own injector, where its form and draft services live    |
| `to`          | The proposed plan, so you can allow some destinations and not others |
| `abortSignal` | Aborted when a newer navigation supersedes this one                  |

A route that stays in the new plan does not run its leave guards. Opening a named outlet beside a form, or moving between the form's own child pages, never asks.

## Asking before leaving

Refusing outright is rarely what users want. Instead, a leave guard can ask. Register one confirmation UI for the app under `LEAVE_CONFIRMATION`, using `createLeaveConfirmation`. Your opener shows a dialog, calls `settle(true)` for Leave and `settle(false)` for Stay, and returns a function that closes the dialog. Provide it in the app's root injector:

::example routing-guards#confirmation

The settings page's guard asks only when its form has unsaved changes:

::example routing-guards#leave

```mermaid
sequenceDiagram
  actor User
  participant Nav as Navigation
  participant Guard as Leave guard
  participant Confirm as LEAVE_CONFIRMATION
  participant Dialog
  Nav->>Guard: canDeactivate(ctx)
  Guard->>Guard: form is dirty
  Guard->>Confirm: confirm(message, abortSignal)
  Confirm->>Dialog: open(options, settle)
  User->>Dialog: choose Leave or Stay
  Dialog->>Confirm: settle(answer)
  Confirm->>Dialog: close
  Confirm-->>Guard: true or false
  Guard-->>Nav: decision
```

`confirm` settles exactly once and always closes the dialog. It resolves `false` for Stay, for dismissal, and when the navigation's signal aborts, for example because the user clicked another link while the dialog was open. With an already aborted signal it resolves `false` without opening anything.

Choosing Leave lets the navigation continue; it does not discard the draft. The draft's service lives in the route's injector, which is retired only when the navigation commits. If a later step refuses, the form is still there with its values.

The same pattern on an invoice editor, using `window.confirm` as the dialog:

::example route-navigation#confirm

## Guards and services

Every guard runs in an injection context, so it can call `ctx.injector.get(...)` or `inject(...)`. An entry guard resolves from the candidate route's injector, a child guard from its ancestor's, and a leave guard from the leaving route's. Services an entry guard creates are staged, and kept only if the navigation commits.

The invoice editor below resolves its draft from the route's own injector. The entry guard refuses archived invoices, and the leave guard refuses while the draft has text:

::example route-navigation#policies

::example route-navigation#navigate

## Reloads and closing the tab

Reloading the page, closing the tab and leaving for another site are browser unloads, not navigations. The router never runs leave guards or `LEAVE_CONFIRMATION` for them, because the browser cannot wait for an asynchronous answer while it unloads.

If you want the browser's own "leave site?" prompt, register a `beforeunload` listener yourself that reads the same state as your leave guard, and calls `event.preventDefault()` while there is unsaved work. The browser decides whether to show it, and it cannot show your text.

## Pitfalls

- Guards are not security on their own. A browser guard only hides pages; the server must check every request again. See [Resolvers](resolvers.md#data-from-the-server) for guards that run on the server.
- Call `inject()` and `ctx.injector.get()` before the first `await`. The injection context ends with the synchronous part of the guard.
- Keep guards free of side effects. An attempt can still be superseded or denied by a later guard.
- Kept routes do not rerun their entry guards when only a sibling or a child changes. When permissions change, navigate with `revalidate: true`.
- Use `canActivateChild` for an area and `canActivate` for a page. A parent's `canActivate` does not run again when you move between its children, because the parent is kept.

## API reference

- [`EntryGuard`](/docs/api/router/EntryGuard), [`EntryContext`](/docs/api/router/EntryContext), [`LeaveGuard`](/docs/api/router/LeaveGuard), [`LeaveContext`](/docs/api/router/LeaveContext), [`GuardDecision`](/docs/api/router/GuardDecision)
- [`createLeaveConfirmation`](/docs/api/router/createLeaveConfirmation), [`LEAVE_CONFIRMATION`](/docs/api/router/LEAVE_CONFIRMATION), [`LeaveConfirmation`](/docs/api/router/LeaveConfirmation), [`LeaveDialogOpener`](/docs/api/router/LeaveDialogOpener)
- [`RoutePolicies`](/docs/api/router/RoutePolicies), [`NavigateOptions`](/docs/api/router/NavigateOptions), [`RecognitionOptions`](/docs/api/router/RecognitionOptions)

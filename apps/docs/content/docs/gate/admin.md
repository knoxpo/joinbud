# Admin client and console

`@joinbud/gate-admin` contains a typed client for the routes of the [HTTP handler](http.md), and a small React console built on it. This page shows how to release a feature from a script and how to put the console on a page.

::pm add @joinbud/gate-admin @joinbud/gate @joinbud/gate-server

The client needs no React. The console needs React 19. The code on this page is the checked example [Admin client and console](/docs/examples/gate-admin).

**The server decides what a caller may do.** Neither the client nor the console protects anything. Whoever can open the page can also send the requests by hand, so authentication and permissions belong in the [handler](http.md) and the [control plane](control-plane.md).

To manage features without building anything, use the console of [the JoinBud Gate server](self-hosting.md#the-joinbud-gate-server). It edits rules in forms and is a different program from the console on this page. The client below works with that server as well.

## Create a client

A client works on one scope: a project, an environment and optionally a tenant. It keeps no state.

::example gate-admin#client

`baseUrl` is the address up to, and without, `/projects`. In a browser it can be a path such as `/api`. The client adds no authentication: pass your own `fetch` to add a token and a time limit. With a cookie sign-in on the same origin the global `fetch` is enough, and the handler must then check the `Origin` header.

## Release from a script

The client has one method for each route. Most have the name and the arguments of the control plane, without the caller and the scope:

::example gate-admin#release

`config`, `clientConfig`, `manifest`, `revisions`, `revision`, `drafts`, `draft`, `audit`, `verifyAudit` and `propagation` read. `createDraft`, `updateDraft`, `validate`, `simulate`, `approve`, `publish`, `schedule`, `archiveDraft`, `rollback`, `emergency` and `report` do what their names say.

Pass `createDraft` and `updateDraft` the `contentRevision` your policies were made from, and `publish` and `schedule` the `digest` you looked at, as above. The server then answers `conflict` when somebody published or changed something in between. Without these arguments, a draft can undo a publication, and approved content that you have not seen can be published.

## Errors

A refusal throws an [`AdminError`](/docs/api/gate-admin/AdminError) with the HTTP `status`, a stable `code` and the `issues` found in policies.

::example gate-admin#errors

Besides the [codes of the handler](http.md), two come from the client itself:

| Code           | Meaning                                                                                                                               |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `unexpected`   | The answer did not come from the control plane. It may be the error page of a proxy                                                   |
| `invalid-path` | A scope part or an identifier is empty, `.`, `..` or not valid Unicode, which a URL cannot carry. Nothing was sent, and `status` is 0 |

When no answer arrives, the client throws whatever `fetch` threw. It never sends anything twice. After a lost connection, a status of 500 or more, or the code `unexpected`, **you cannot know whether a change was made**, so read the state before you repeat it.

## Show the console

`FeatureConsole` takes a client and draws the page for its scope:

::example gate-admin#console

Create the client once, outside of rendering: the console starts over when it gets another one. `can` leaves out the actions of a permission. That only tidies the page. Without `can`, all actions are offered, and the server refuses those that are not allowed.

The caller needs the permission `read`. When the drafts, the propagation or the audit log cannot be read, for example without the permission `audit`, everything else still works.

| Section           | What it does                                                                                    |
| ----------------- | ----------------------------------------------------------------------------------------------- |
| Features          | Definitions with their policy and kill switch                                                   |
| Emergency         | Kills or restores a feature, after a reason and a confirmation                                  |
| Drafts            | Creates, edits, validates, approves, publishes and archives drafts, and shows what each changes |
| Revisions         | The newest 100 revisions, and a form to roll back                                               |
| Propagation       | How many clients reported the newest revision                                                   |
| Decision explorer | Evaluates a context with the current revision, or shows which decisions a draft would change    |
| Stale features    | Features due for review or removal, see [Lifecycle](lifecycle.md)                               |
| Audit log         | Entries, and a button to verify the log                                                         |

The console has no styles. Style its class names: `gate-console`, `gate-section`, `gate-table`, `gate-draft`, `gate-confirm`, `gate-status` and `gate-warning`.

It loads its data in the browser. Rendered on a server it gives only a heading, a status line and the **Reload** button, and sends no request:

::example gate-admin#render

## Limits of the console

The console on this page is a reference for a control plane inside your own server. Use it as it is for a small team, or read its source and build your own on the client.

::demo gate-console A small console of your own, built on the client. It reads the newest revision and sends one emergency request for each kill switch, which publishes a new revision. The handler and the control plane answer in this page, and the requests are listed.

- It edits policies as JSON. A new draft starts from the current policies, without those that no longer fit the definitions. The console names what it left out.
- It does one action at a time, except that an emergency does not wait for others. It needs the definitions and the revisions to show anything. Give `fetch` a time limit, and keep another way to call `emergency`, such as a script with the client.
- It does not refresh by itself. It loads the state again after each action and with the **Reload** button. If something was changed in the meantime, it says so and leaves the decision to you.
- It has no form for schedules or for a kill switch that ends by itself. Use the client for both.
- It starts the audit log with the newest 100 entries. A reload adds what happened since. Use the client for older ones.
- In a tenant scope the explorer works only with drafts, because the console does not have the project's configuration.

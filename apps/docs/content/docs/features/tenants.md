# Tenants

In a product for many organizations, each one may switch features off or choose between values for its own people. This page shows how one server process does that with one engine. The code is the checked example [Features of a multi-tenant product](/docs/examples/features-tenants).

## One engine, many scopes

The engine holds the definitions, one project configuration and any number of tenant configurations. A scope belongs to one context. If that context has a `tenantId`, the scope uses the project configuration and the configuration of that tenant, and no other.

::demo features-tenants Three scopes of one engine. Each uses the project configuration and only the configuration of its own tenant, and the scope without a tenant uses no tenant's. While a tenant's configuration is not loaded, public links are unavailable there with the reason not-ready, because the feature has bootstrap set to unavailable.

::example features-tenants#engine

The definitions decide what tenants may do. With `authority.tenant: 'restrict'` a tenant can only deny. With `assign` it can also choose a value. Without either, a tenant configuration that denies or assigns the feature is refused.

A rollout by `tenantId` gives everyone in an organization the same answer.

## The tenant configuration

It has the same envelope as a [project configuration](configuration.md#the-document), plus `tenantId`. Every tenant has its own sequence of revisions. A policy contains only `deny` and `assign`. If the document has an `expiresAtMs`, it affects only features with tenant authority:

::example features-tenants#storage

## Load it before you evaluate

::example features-tenants#load

The second argument of `apply` is the tenant that the document has to belong to. The engine does not take the document's word for it: a document that names another tenant is refused with `scope-mismatch`.

Three details matter here:

- **A denial that is not loaded does not deny.** A feature with tenant authority is evaluated without the tenant's policy until its configuration arrives, unless it has `bootstrap: 'unavailable'`, or `authority.server` without a `bootstrap`. Set `bootstrap: 'unavailable'` where a tenant's denial must never be missed.
- **A context without a `tenantId` belongs to no tenant.** No tenant's denial applies to it, and it does not wait for one, not even with `bootstrap: 'unavailable'`. Refuse a request that should have a tenant and has none.
- **A feature that waits needs a document.** For a tenant that saved nothing, apply an empty configuration, as above. Otherwise the feature stays unavailable with the reason `not-ready`.

## Answer a request

::example features-tenants#request

- The user and the tenant come from the session. A `tenantId` from the request body would let anyone choose the policy that applies to them.
- `pinned` keeps one configuration for the whole request, even if another request changes it meanwhile. Load the tenant before you create the scope, because a pinned scope does not see it afterwards.
- The feature decides whether public links exist for this tenant. It does not decide whether this user may share this file. That check is still yours.

## Let a tenant change its settings

::example features-tenants#settings

The server writes the envelope and takes only the policies from the input. They replace everything the tenant chose before. Validation refuses features that a tenant has no authority over. Verify first that the user may administer the tenant; the example leaves that out.

This example has one process. With several, the others have to learn about the new revision, for example by a message or by loading the tenant again after some time. Two administrators who save at the same moment need a check of the revision in your database.

::example features-tenants#use

## Isolation

::example features-tenants#isolation

- `apply(document)` without a tenant accepts only a project configuration. A tenant's document cannot become policy for everyone.
- `apply(document, tenantId)` accepts only that tenant's document.
- A scope never reads the configuration of another tenant.
- A tenant cannot lift a denial of the project. It can only add its own.

The engine keeps tenants apart. It does not know who is allowed to act for a tenant, which your authentication has to establish.

## Forget tenants

A process that serves many tenants can drop the ones it has not seen for a while:

::example features-tenants#evict

This also lifts the tenant's denials, except for features that wait for configuration. Load the tenant again before its next request. The engine remembers the last revision number of a forgotten tenant, so an older document stays refused.

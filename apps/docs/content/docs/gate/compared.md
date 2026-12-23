# Comparison

This page compares JoinBud Gate, a library for feature flags with an optional server, with LaunchDarkly, Unleash, Flagsmith and GrowthBook, and explains how it relates to OpenFeature, which is a standard and not a product. It says what each one is, where JoinBud differs, and when to pick which.

Statements about the others come from their own documentation and repositories, linked next to the claim and checked on December 23, 2026. They change, so follow the links before you decide. The [speed and size](#speed-and-size) of the JavaScript SDKs were measured by us, and you can repeat it. Prices are left out. Some functions of the others belong to certain plans, which is noted where their documentation says so.

## What JoinBud lacks

Read this first, because it settles the choice for many teams:

- **No hosted service.** Nobody runs a server for you. You start [the JoinBud Gate server](self-hosting.md#the-joinbud-gate-server) yourself, or put the [control plane](control-plane.md) into your own.
- **A small server.** It runs as one process on SQLite, with names and passwords. It has no single sign-on, no PostgreSQL, no container image and [other limits](self-hosting.md#limits-of-the-server). For another database, embed the library and write the [adapter](control-plane.md#write-a-storage-adapter).
- **Plain experiment statistics.** [Its experiments](experiments.md) have an interval and a chance to beat control for each metric. They have no sequential tests, and no variance reduction. The server can [copy events to a data warehouse](integrations.md#warehouse), but it calculates nothing from there.
- **It reads no metrics.** A [release](releases.md) stops, and a feature is switched off, only when [your monitoring says so](integrations.md#alerts-of-your-monitoring).
- **Few languages.** The packages are for TypeScript and JavaScript. A Rust evaluator that follows the same specification is in the repository, but it is not published.
- **Few connections to other tools.** There are [webhooks](integrations.md), also for Slack, and [lists](segments.md#members-from-another-tool) from three analytics tools. There is no plugin for an issue tracker, no search for features in your code, and no mail.
- **No track record.** It is new and not proven in production.

## Summary

|                            | JoinBud Gate                            | LaunchDarkly                       | Unleash                       | Flagsmith                         | GrowthBook                  |
| -------------------------- | --------------------------------------- | ---------------------------------- | ----------------------------- | --------------------------------- | --------------------------- |
| What it is                 | Library, and a server of your own       | Hosted service                     | Server, hosted or your own    | Server, hosted or your own        | Server, hosted or your own  |
| Evaluation on your server  | Local                                   | Local                              | Local                         | Remote by default, local optional | Local                       |
| Evaluation in a browser    | Local, or decisions sent by your server | By the service                     | By the server or Unleash Edge | By the server                     | Local, remote optional      |
| Where features are defined | In code                                 | In the service                     | In the server                 | In the server                     | In the server, or in code   |
| Percentage rollouts        | Yes                                     | Yes                                | Yes                           | Yes                               | Yes                         |
| Prerequisites              | Any scalar value, several levels        | Several, on select plans           | One parent, one level         | Several, one level                | Several, Pro and Enterprise |
| Approvals                  | Yes, in your server                     | Yes, required ones on select plans | Enterprise                    | Scale-Up and Enterprise           | Required ones on Enterprise |
| Record of changes          | Hash-chained log in your store          | Change history                     | Event log                     | Audit log                         | Audit log, Enterprise       |
| Experiment statistics      | [Interval and chance](experiments.md)   | Bayesian and frequentist           | Through your analytics tool   | Bayesian, in beta                 | Bayesian and frequentist    |
| SDK languages              | TypeScript and JavaScript               | Many                               | Many                          | Many                              | Many                        |
| Licence                    | MIT or Apache-2.0                       | Commercial service                 | AGPL-3.0, with a paid version | BSD-3-Clause, with paid parts     | MIT, with paid parts        |

The sections on each product give the sources and the details that a table hides.

## Portability

Where each one runs, and what ties you to it. "Not named" means that we did not find it in the product's documentation, not that it fails.

### Runtimes and frameworks

|                       | JoinBud Gate                                                                 | LaunchDarkly                                                                 | Unleash                                                            | Flagsmith                                                                                                                                                                                         | GrowthBook                                                                                                                                                                    |
| --------------------- | ---------------------------------------------------------------------------- | ---------------------------------------------------------------------------- | ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Browser               | Yes                                                                          | [Yes](https://launchdarkly.com/docs/sdk)                                     | [Yes](https://docs.getunleash.io/sdks)                             | [Yes](https://docs.flagsmith.com/integrating-with-flagsmith/sdks/client-side-sdks/javascript)                                                                                                     | [Yes](https://docs.growthbook.io/lib/js)                                                                                                                                      |
| Node.js               | Yes, no minimum declared, tested on 24                                       | [Yes](https://launchdarkly.com/docs/sdk/server-side/node-js)                 | [20 or later](https://docs.getunleash.io/sdks/node)                | [18 or later](https://docs.flagsmith.com/integrating-with-flagsmith/sdks/server-side)                                                                                                             | [18 or later](https://docs.growthbook.io/lib/node)                                                                                                                            |
| Bun                   | Yes, tested on 1.4.5                                                         | Not named. Ran in our benchmark                                              | Not named. Ran in our benchmark                                    | Not named. Ran in our benchmark                                                                                                                                                                   | Not named. Ran in our benchmark                                                                                                                                               |
| Edge platforms        | Not tested. The engine uses no API of a runtime                              | [Akamai, Cloudflare, Fastly, Vercel](https://launchdarkly.com/docs/sdk/edge) | [Next.js Edge Middleware](https://docs.getunleash.io/sdks/next-js) | Not named                                                                                                                                                                                         | [Cloudflare](https://docs.growthbook.io/lib/edge/cloudflare), [Fastly](https://docs.growthbook.io/lib/edge/fastly), [Lambda@Edge](https://docs.growthbook.io/lib/edge/lambda) |
| Rust                  | In the repository, not published                                             | [Yes](https://launchdarkly.com/docs/sdk)                                     | [Yes](https://docs.getunleash.io/sdks/rust)                        | [Yes](https://docs.flagsmith.com/integrating-with-flagsmith/sdks/server-side)                                                                                                                     | [Yes](https://docs.growthbook.io/lib/rust)                                                                                                                                    |
| JavaScript frameworks | [React](react.md), [Angular](angular.md), [Vue](vue.md), [Svelte](svelte.md) | [React, Vue](https://launchdarkly.com/docs/sdk)                              | [React, Next.js, Vue, Svelte](https://docs.getunleash.io/sdks)     | [React](https://docs.flagsmith.com/integrating-with-flagsmith/sdks/client-side-sdks/react), [Next.js](https://docs.flagsmith.com/integrating-with-flagsmith/sdks/client-side-sdks/nextjs-and-ssr) | [React](https://docs.growthbook.io/lib/react), [Next.js](https://docs.growthbook.io/lib/nextjs), [a guide for Vue](https://docs.growthbook.io/lib/vue)                        |

The four products also have SDKs for other languages, see [the products](#launchdarkly). JoinBud has published none.

### Data and leaving

|                             | JoinBud Gate                                                                                        | LaunchDarkly                                                                                                                                                                                         | Unleash                                                                                                           | Flagsmith                                                                                                                                                                                | GrowthBook                                                                                                     |
| --------------------------- | --------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| Work without a network      | Yes, always. The engine performs no I/O                                                             | [From a file, meant for tests, and for production in restricted environments](https://launchdarkly.com/docs/sdk/features/flags-from-files)                                                           | [From data or a file, as a bootstrap](https://docs.getunleash.io/sdks/node)                                       | [Offline mode with a file, in several server SDKs](https://docs.flagsmith.com/integrating-with-flagsmith/sdks/server-side)                                                               | [From a payload in code](https://docs.growthbook.io/lib/js)                                                    |
| Format of the rules         | JSON, [specified](https://github.com/knoxpo/joinbud/blob/main/spec/gate/v1/semantics.md), versioned | JSON. [The application defines it, and it may change](https://launchdarkly.com/docs/sdk/features/flags-from-files)                                                                                   | JSON, with [public tests for SDK authors](https://github.com/Unleash/client-specification)                        | JSON, the [Environment Document](https://docs.flagsmith.com/integrating-with-flagsmith/sdks/)                                                                                            | JSON, [specified for SDK authors](https://docs.growthbook.io/lib/build-your-own)                               |
| Get the data out            | It is your file or your database                                                                    | [REST API](https://launchdarkly.com/docs/api), [Terraform](https://launchdarkly.com/docs/integrations/terraform), or [with the SDK key](https://launchdarkly.com/docs/sdk/features/flags-from-files) | [Export and import](https://docs.getunleash.io/concepts/import-export) of flags, with segments as references only | [Export and import](https://docs.flagsmith.com/administration-and-security/data-management/import-and-export), [command line](https://docs.flagsmith.com/integrating-with-flagsmith/CLI) | [REST API](https://docs.growthbook.io/api), or the [payload](https://docs.growthbook.io/lib/js) that SDKs load |
| [OpenFeature](#openfeature) | [JavaScript](openfeature.md), web and server                                                        | [Yes](https://launchdarkly.com/docs/sdk/openfeature)                                                                                                                                                 | [Yes](https://docs.getunleash.io/sdks/openfeature)                                                                | [Yes](https://docs.flagsmith.com/integrating-with-flagsmith/openfeature)                                                                                                                 | [Yes](https://docs.growthbook.io/lib/openfeature)                                                              |

**Leaving JoinBud.** The packages run without a service, so nothing stops when you stop updating them. Code that reads features through OpenFeature can move to another provider. Code that uses the JoinBud API has to be changed. No tool converts a JoinBud configuration for another product, or the other way round. Rules can be translated, but a percentage rollout selects other people afterwards, because each product assigns people in its own way.

### What self-hosting takes

|                                 | JoinBud Gate                                                                                                | LaunchDarkly                                                                                                                                                               | Unleash                                                                                                                                                         | Flagsmith                                                                                           | GrowthBook                                                          |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| Can you run the management part | Yes, [as a program](self-hosting.md#the-joinbud-gate-server) or inside your own server                      | We found no way in its documentation. You can run the [Relay Proxy](https://launchdarkly.com/docs/sdk/relay-proxy), which passes on the service's data                     | [Yes](https://docs.getunleash.io/deploy/hosting-options)                                                                                                        | [Yes](https://docs.flagsmith.com/deployment-self-hosting/hosting-guides/docker)                     | [Yes](https://docs.growthbook.io/self-host)                         |
| Database                        | None for a file. SQLite, included in the server. Embedded, any with transactions, and you write the adapter | Kept by the service                                                                                                                                                        | [PostgreSQL 15 or later](https://docs.getunleash.io/deploy/upgrading-unleash)                                                                                   | [PostgreSQL](https://docs.flagsmith.com/deployment-self-hosting/hosting-guides/docker)              | [MongoDB or a compatible one](https://docs.growthbook.io/self-host) |
| Container image                 | No                                                                                                          | [For the Relay Proxy](https://launchdarkly.com/docs/sdk/relay-proxy)                                                                                                       | [Yes](https://docs.getunleash.io/deploy/getting-started)                                                                                                        | [Yes](https://docs.flagsmith.com/deployment-self-hosting/hosting-guides/docker)                     | [Yes](https://docs.growthbook.io/self-host)                         |
| Sign-in                         | Included in the server, names and passwords only. Embedded, you connect your own                            | In the service                                                                                                                                                             | [Included](https://docs.getunleash.io/deploy/getting-started)                                                                                                   | [Included](https://docs.flagsmith.com/deployment-self-hosting/hosting-guides/docker)                | [Included](https://docs.growthbook.io/self-host/env)                |
| Optional parts                  | [Console](admin.md) as a React component, for an embedded control plane                                     | The [Relay Proxy](https://launchdarkly.com/docs/sdk/relay-proxy) itself                                                                                                    | [Unleash Edge](https://docs.getunleash.io/deploy/hosting-options). Its [open-source version ends on December 31, 2026](https://docs.getunleash.io/unleash-edge) | [Edge Proxy](https://docs.flagsmith.com/deployment-self-hosting/edge-proxy)                         | [GrowthBook Proxy](https://docs.growthbook.io/self-host/proxy)      |
| Licence key                     | Never                                                                                                       | An [account](https://launchdarkly.com/docs/sdk) with the service. [Offline mode of the Relay Proxy](https://launchdarkly.com/docs/sdk/relay-proxy/offline) on select plans | [Not for the open-source version](https://docs.getunleash.io/deploy/getting-started)                                                                            | [For the Enterprise edition](https://docs.flagsmith.com/deployment-self-hosting/enterprise-edition) | [For some functions](https://docs.growthbook.io/self-host/env)      |

Unleash, Flagsmith and GrowthBook are servers with a database of their own, which you start from images. The JoinBud Gate server is one program with one file, and does much less. Or you put the control plane into a server you already have: fewer parts to run, and more to write. [Self-hosting](self-hosting.md) shows both.

## Speed and size

We measured the server SDKs of all five at the same work, offline. In short, on Node.js:

- **Reading again for a known user:** Flagsmith and JoinBud are fastest, because both keep their results. JoinBud needs 0.02 µs, and the others between 0.06 and 2.2 µs.
- **One flag for a new user:** Unleash, GrowthBook and LaunchDarkly are up to 28 times faster than JoinBud, except for GrowthBook with ten rules, which takes about as long. JoinBud needs about 2.5 µs, and Flagsmith 4.2 µs.
- **1,000 flags for a new user:** JoinBud and Flagsmith are level at about 0.6 ms. The others need 0.7 to 2.3 ms.
- **Taking in a new configuration of 1,000 flags:** JoinBud is slowest, with 13 ms against 1.6 to 9.3 ms, because it checks the whole document.
- **A browser client that applies the rules itself:** 12.9 kB for JoinBud and 15.9 kB for GrowthBook, minified and compressed.

These differences rarely matter in an application. The [performance page](performance.md#next-to-other-sdks) has all figures, versions, the method, and what makes the comparison unequal.

## LaunchDarkly

**What it is.** A commercial service. [Every SDK needs an account](https://launchdarkly.com/docs/sdk), and LaunchDarkly runs the [network that delivers the flags](https://launchdarkly.com/docs/home/getting-started/architecture). You can run its [Relay Proxy](https://launchdarkly.com/docs/sdk/relay-proxy) in your own network, which passes on the connection to the service.

**What it has.**

- **Evaluation.** [Server-side SDKs keep the rules in memory and evaluate locally. Client-side SDKs leave the evaluation to the service](https://launchdarkly.com/docs/sdk/concepts/client-side-server-side).
- **Release.** [Percentage rollouts](https://launchdarkly.com/docs/home/releases/percentage-rollouts). On select plans also [scheduled changes](https://launchdarkly.com/docs/home/releases/scheduled-changes), [prerequisites](https://launchdarkly.com/docs/home/flags/prereqs) and [guarded rollouts](https://launchdarkly.com/docs/home/releases/guarded-rollouts) that watch metrics and act on them.
- **Control.** [Approvals](https://launchdarkly.com/docs/home/releases/approvals), which can be made mandatory on select plans, and a [change history](https://launchdarkly.com/docs/home/releases/change-history).
- **Experiments.** [Bayesian and frequentist](https://launchdarkly.com/docs/guides/experimentation/bayesian-frequentist) analysis of experiments.
- **Languages.** [SDKs](https://launchdarkly.com/docs/sdk) for servers, browsers, mobile devices and edge platforms, among them Java, .NET, Go, Python, Ruby, PHP, iOS and Android. Its [JavaScript SDKs](https://github.com/launchdarkly/js-core/blob/main/LICENSE) are open source under Apache-2.0.

**Where JoinBud differs.**

- **No vendor in the path.** JoinBud has no account and sends nothing anywhere. A configuration can be a file in your repository.
- **Definitions in code.** Keys and values are [typed from the definitions](definitions.md), and a configuration that names an undefined feature is refused. LaunchDarkly's flags live in the service, and an SDK asks for them [by key, with a fallback value in the call](https://launchdarkly.com/docs/sdk/features/evaluating).
- **You do the work.** Running the server, backups, monitoring and availability are your task with JoinBud.

**Pick LaunchDarkly** when you want a service that somebody else operates, many languages, automatic rollouts or experiments in one place. **Pick JoinBud** for a TypeScript product whose flags must not depend on another company.

## Unleash

**What it is.** An open-source flag server with an admin interface. Use it [hosted, on your own servers or as a mix](https://docs.getunleash.io/deploy/hosting-options). The server has the [AGPL-3.0 licence](https://github.com/Unleash/unleash/blob/main/LICENSE).

**What it has.**

- **Evaluation.** [Backend SDKs evaluate locally. Frontend SDKs fetch the result](https://docs.getunleash.io/get-started/unleash-overview) from the server or from Unleash Edge, a cache you can place in between.
- **Release.** [Activation strategies](https://docs.getunleash.io/concepts/activation-strategies) with constraints and gradual rollouts, and [release templates](https://docs.getunleash.io/concepts/release-templates) with milestones in the Enterprise version. There, milestones can advance by themselves, and [impact metrics](https://docs.getunleash.io/concepts/impact-metrics) can pause them.
- **Dependencies.** A flag has [at most one parent, and a parent cannot have a parent](https://docs.getunleash.io/concepts/feature-flags#feature-flag-dependencies).
- **Control.** [Change requests](https://docs.getunleash.io/concepts/change-requests) with approvals and scheduling, in the Enterprise version, and an [event log](https://docs.getunleash.io/concepts/events).
- **Experiments.** Variants, and [impression data that you send to an analytics tool](https://docs.getunleash.io/guides/a-b-testing) to judge the outcome.
- **Languages.** [Official SDKs](https://docs.getunleash.io/sdks) for Go, Java, Node.js, PHP, Python, Ruby, Rust and .NET, and for browsers, mobile devices and several frameworks.

**Where JoinBud differs.**

- **No server is required.** JoinBud can start with definitions alone, and add its server or a control plane inside your own later. Unleash is always a service of its own.
- **Relations.** [Prerequisites](definitions.md#prerequisites) can form chains, and [exclusion groups](definitions.md#exclusion-groups) keep at most one of several features active.
- **Types.** In the Node.js SDK of Unleash you can [declare the flag names](https://docs.getunleash.io/sdks/node#typescript-custom-feature-flag-names) for TypeScript. In JoinBud the definition itself gives the name, the kind, the variants and the defaults.

**Pick Unleash** when several services in different languages share flags, and you want an open-source server to run yourself. **Pick JoinBud** when one TypeScript product does not justify another service.

## Flagsmith

**What it is.** A server for flags and remote configuration, [hosted or on your own infrastructure](https://docs.flagsmith.com/flagsmith-concepts/platform-architecture). Most of it is open source under [BSD-3-Clause](https://github.com/Flagsmith/flagsmith/blob/main/LICENSE.md). [Some enterprise functions, such as role-based access control, are closed source](https://docs.flagsmith.com/support/faq/open-source-self-hosted).

**What it has.**

- **Evaluation.** [Remote by default. Server-side SDKs can evaluate locally, client-side SDKs cannot](https://docs.flagsmith.com/integrating-with-flagsmith/sdks/).
- **Release.** [Overrides for single identities and segments, percentage rollouts and weighted variants](https://docs.flagsmith.com/flagsmith-concepts/targeting-and-rollouts/).
- **Dependencies.** [Any number of prerequisites, one level deep](https://docs.flagsmith.com/managing-flags/flag-dependencies).
- **Control.** [Change requests](https://docs.flagsmith.com/administration-and-security/governance-and-compliance/change-requests) on the Scale-Up and Enterprise plans, and an [audit log](https://docs.flagsmith.com/administration-and-security/governance-and-compliance/audit-logs) that can be streamed to your own systems.
- **Experiments.** [Experiments with a Bayesian engine](https://docs.flagsmith.com/experimentation/), marked as beta.
- **Languages.** [Server-side SDKs](https://docs.flagsmith.com/integrating-with-flagsmith/sdks/server-side) for Python, Java, .NET, Node.js, Ruby, PHP, Go, Rust and Elixir, and client-side SDKs for browsers, Android, iOS and Flutter.

**Where JoinBud differs.**

- **Always local.** The JoinBud engine never makes a request to decide something, on a server or in a browser. If rules must stay private, your server decides and [sends the result](server.md).
- **Tenants.** [Tenant configurations](tenants.md) are part of the engine: a tenant may deny a feature or choose a value, but only as far as the definition allows.
- **Unmet prerequisites.** In JoinBud a feature with an unmet prerequisite is always unavailable. In Flagsmith, [overrides for an identity take precedence](https://docs.flagsmith.com/managing-flags/flag-dependencies).
- **Types.** In the JavaScript SDK of Flagsmith you can [declare the names of flags and traits](https://docs.flagsmith.com/integrating-with-flagsmith/sdks/client-side-sdks/javascript#typescript-support) for TypeScript. In JoinBud they come from the definition.

**Pick Flagsmith** when people who do not write code should manage flags and remote configuration without a developer. **Pick JoinBud** when the definitions belong in your code and are reviewed with it.

## GrowthBook

**What it is.** A platform for experiments and feature flags, [hosted or on your own servers](https://docs.growthbook.io/self-host). It is under the [MIT licence, except for some enterprise directories](https://github.com/growthbook/growthbook/blob/main/LICENSE).

**What it has.**

- **Evaluation.** [SDKs download the features and evaluate them where they run](https://docs.growthbook.io/lib), in browsers too. [Remote evaluation](https://docs.growthbook.io/lib/js#remote-evaluation) hides the rules from the browser. The SDK also works [with features in a local file and no server](https://docs.growthbook.io/guides-for-agents/local-feature-flags-typescript).
- **Types.** Its command line [generates TypeScript types](https://docs.growthbook.io/tools/cli#generating-typescript-types) for the flags and attributes on the server.
- **Release.** [Ordered rules and percentage rollouts](https://docs.growthbook.io/features/rules). [Ramp-ups that advance by themselves](https://docs.growthbook.io/features/ramp-schedules) and [prerequisites](https://docs.growthbook.io/features/prerequisites) are on the Pro and Enterprise plans.
- **Control.** Drafts and revisions. [Required approvals](https://docs.growthbook.io/features/publishing-and-approval-flows#approval-flows) and the [audit log](https://docs.growthbook.io/account/audit-logs) are on the Enterprise plan.
- **Experiments.** [Bayesian and frequentist engines](https://docs.growthbook.io/statistics/overview), selectable for an organization or a project.
- **Languages.** [SDKs](https://docs.growthbook.io/lib) for JavaScript, React, Python, Ruby, PHP, Java, Go, C#, Rust, Elixir, Swift, Kotlin and others.

**Where JoinBud differs.** GrowthBook is the closest of the four: it evaluates locally everywhere, can work from a file and has typed flags.

- **Definitions.** JoinBud's definitions also hold a [safe default](definitions.md#default-and-safe-default), [who may set a value](authority.md), exclusion groups and what a client needs to run a variant. The engine refuses a configuration that does not fit them.
- **User choice.** [Labs](labs.md) lets users opt in or out, with rules for what policy may overrule.
- **Experiments.** GrowthBook works on the data in your warehouse and has several statistical methods. JoinBud has one method, and counts what your application sends to it.

**Pick GrowthBook** when experiments are the purpose, or when your data warehouse should judge a release. **Pick JoinBud** when you need switches, rollouts and entitlement conditions in a TypeScript product, and a simple comparison of two values is enough.

## OpenFeature

**What it is.** An [open specification with SDKs](https://openfeature.dev/docs/reference/intro) that gives applications one API for reading flags. It is an [incubating project of the CNCF](https://www.cncf.io/projects/openfeature/). It does not decide values itself: a provider connects it to a flag system.

So the choice is not OpenFeature or JoinBud. `@joinbud/gate-openfeature` contains [providers](openfeature.md) for its web and server SDKs in JavaScript. All four products can be used through OpenFeature too: [LaunchDarkly](https://launchdarkly.com/docs/sdk/openfeature), [Unleash](https://docs.getunleash.io/sdks/openfeature), [Flagsmith](https://docs.flagsmith.com/integrating-with-flagsmith/openfeature) and [GrowthBook](https://docs.growthbook.io/lib/openfeature) document providers.

**What you gain.** Code that reads flags through OpenFeature can change the flag system behind it without changing each call. Its [SDKs](https://openfeature.dev/docs/reference/sdks) cover more languages than JoinBud, although a JoinBud engine can serve only the JavaScript ones.

**What you lose with JoinBud.** OpenFeature takes any text as a key and the default from the caller, so the [type checks and some functions](openfeature.md#what-is-not-passed-through) of JoinBud are missing. OpenFeature has a [command line that generates typed accessors](https://github.com/open-feature/cli) from a manifest of its own, which its authors call experimental.

**Pick the OpenFeature API** when several teams or flag systems share code, or when you may leave JoinBud later. **Pick the JoinBud API** when neither applies.

## Kill switches

Each of the four products can switch a flag off while the application runs. In Flagsmith, [overrides for a segment still apply](https://docs.flagsmith.com/support/faq/segments-targeting) when the flag is off for the environment. LaunchDarkly and Unleash describe kill switches as a [use](https://launchdarkly.com/docs/home/flags/killswitch) or a [type](https://docs.getunleash.io/concepts/feature-flags#feature-flag-types) of flag. In JoinBud every feature has one in the [configuration](configuration.md). It is a field of its own that beats every assigned value and gives the `safeDefault`. In the control plane it has [a permission of its own and needs no review](control-plane.md#emergencies).

The limit is the same for all: a client that evaluates locally or keeps values in memory learns of the switch only when it gets the new data. How soon that is with JoinBud depends on the [polling or push channel](providers.md#polling-and-retries) you set up. None of them replaces [authorization on the server](security.md#a-flag-is-not-access-control).

## Which one

| You need                                                       | Look at                                                                       |
| -------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| A service that somebody else operates                          | One of the four products                                                      |
| Experiments with calculated results                            | GrowthBook or LaunchDarkly for more than [simple comparisons](experiments.md) |
| The same flags in Java, Go, Python or mobile apps              | One of the four products                                                      |
| An open-source server with a container image                   | Unleash, Flagsmith, GrowthBook                                                |
| One API over several flag systems                              | OpenFeature                                                                   |
| Typed flags in a TypeScript product, without a further service | JoinBud, or the SDK of GrowthBook                                             |
| Tenant and user choices limited by the definition in code      | JoinBud                                                                       |

## Next

- [How it works](how-it-works.md): how a decision is made.
- [Self-hosting](self-hosting.md): what you run yourself, step by step.
- [Performance](performance.md): all measurements.
- [Security](security.md): what flags do not protect.
- [OpenFeature](openfeature.md): use the engine through the standard API.

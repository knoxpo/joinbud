# Comparison

This page compares JoinBud Gate, a library for feature flags, with LaunchDarkly, Unleash, Flagsmith and GrowthBook, and explains how it relates to OpenFeature, which is a standard and not a product. It says what each one is, where JoinBud differs, and when to pick which.

Statements about the others come from their own documentation and repositories, linked next to the claim and checked on December 23, 2026. They change, so follow the links before you decide. Nothing here was benchmarked, and prices are left out. Some functions of the others belong to certain plans, which is noted where their documentation says so.

## What JoinBud lacks

Read this first, because it settles the choice for many teams:

- **No hosted service.** Nobody runs a server for you. The [control plane](control-plane.md) is a library inside your own server, with your sign-in.
- **No storage for production.** Only a memory store is included. You write the [adapter for your database](control-plane.md#write-a-storage-adapter).
- **No experiment statistics.** It can split people between variants and [report exposure](orchestration.md#report-exposure) to a function of yours. It stores no events, has no metrics and calculates no results.
- **No watch over a release.** It reads no metrics, so it cannot stop a rollout by itself when errors rise.
- **Few languages.** The packages are for TypeScript and JavaScript. A Rust evaluator that follows the same specification is in the repository, but it is not published.
- **A plain console.** The [admin console](admin.md#limits-of-the-console) is a reference that edits policies as JSON. The control plane sends no notifications.
- **No track record.** It is new and not proven in production.

## Summary

|                            | JoinBud Gate                            | LaunchDarkly                       | Unleash                       | Flagsmith                         | GrowthBook                  |
| -------------------------- | --------------------------------------- | ---------------------------------- | ----------------------------- | --------------------------------- | --------------------------- |
| What it is                 | Library                                 | Hosted service                     | Server, hosted or your own    | Server, hosted or your own        | Server, hosted or your own  |
| Evaluation on your server  | Local                                   | Local                              | Local                         | Remote by default, local optional | Local                       |
| Evaluation in a browser    | Local, or decisions sent by your server | By the service                     | By the server or Unleash Edge | By the server                     | Local, remote optional      |
| Where features are defined | In code                                 | In the service                     | In the server                 | In the server                     | In the server, or in code   |
| Percentage rollouts        | Yes                                     | Yes                                | Yes                           | Yes                               | Yes                         |
| Prerequisites              | Any scalar value, several levels        | Several, on select plans           | One parent, one level         | Several, one level                | Several, Pro and Enterprise |
| Approvals                  | Yes, in your server                     | Yes, required ones on select plans | Enterprise                    | Scale-Up and Enterprise           | Required ones on Enterprise |
| Record of changes          | Hash-chained log in your store          | Change history                     | Event log                     | Audit log                         | Audit log, Enterprise       |
| Experiment statistics      | No                                      | Bayesian and frequentist           | Through your analytics tool   | Bayesian, in beta                 | Bayesian and frequentist    |
| SDK languages              | TypeScript and JavaScript               | Many                               | Many                          | Many                              | Many                        |
| Licence                    | MIT or Apache-2.0                       | Commercial service                 | AGPL-3.0, with a paid version | BSD-3-Clause, with paid parts     | MIT, with paid parts        |

The sections below give the sources and the details that a table hides.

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
- **You do the work.** Storage, delivery, monitoring and availability are your task with JoinBud.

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

- **No server is required.** JoinBud can start with definitions alone and add a control plane inside your own server later. Unleash is a service of its own, with a finished interface that JoinBud does not have.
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

**Pick Flagsmith** when people who do not write code should manage flags and remote configuration in a finished interface. **Pick JoinBud** when the definitions belong in your code and are reviewed with it.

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
- **Experiments.** GrowthBook measures them. JoinBud does not.

**Pick GrowthBook** when experiments are the purpose, or when your data warehouse should judge a release. **Pick JoinBud** when you need switches, rollouts and entitlement conditions in a TypeScript product, and measure nothing or measure it elsewhere.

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

| You need                                                       | Look at                                       |
| -------------------------------------------------------------- | --------------------------------------------- |
| A service that somebody else operates                          | One of the four products                      |
| Experiments with calculated results                            | GrowthBook, LaunchDarkly, or Flagsmith (beta) |
| The same flags in Java, Go, Python or mobile apps              | One of the four products                      |
| An open-source server with a finished interface                | Unleash, Flagsmith, GrowthBook                |
| One API over several flag systems                              | OpenFeature                                   |
| Typed flags in a TypeScript product, without a further service | JoinBud, or the SDK of GrowthBook             |
| Tenant and user choices limited by the definition in code      | JoinBud                                       |

## Next

- [How it works](how-it-works.md): how a decision is made.
- [Security](security.md): what flags do not protect.
- [OpenFeature](openfeature.md): use the engine through the standard API.

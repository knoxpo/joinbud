# Release pipelines

A pipeline says how a new value reaches everyone: 10% of people first, half of them a day later, and then all. A release takes one feature through these steps. Both are on the page **Pipelines** of a project on [the JoinBud Gate server](self-hosting.md#the-joinbud-gate-server).

```steps A release with three steps
# 10% in production | A change request. It goes live after its review
# Wait 24 hours | The release stops if the feature becomes unhealthy
# 50% in production | The people of the first step stay in
# Wait until somebody continues | A person looks at the numbers first
# Everyone | The rules of the release are cleaned up
```

## Define a pipeline

Whoever may change the definitions of the project defines its pipelines. Each step has:

- **Environment.** Begin in `development`, and end in `production`.
- **Who gets it.** A share of people, a [segment](segments.md) or everyone.
- **How long to wait** before the next step, up to a year.
- **Whether a person has to continue it** after that.

A pipeline has up to 20 steps. A release takes a copy of them, so changing or removing a pipeline does not touch the releases that run.

## Start a release

Choose the feature, the value and the pipeline. You need the permission to write change requests in every environment of the pipeline. A feature can have one release at a time.

**A release never goes around a review.** Each step is a change request, and you are its author.

- Where nobody has to approve, it is published at once if you may publish.
- Where somebody has to approve, it waits. You cannot approve it yourself.
- If you may not publish, somebody else publishes it.
- If other features change meanwhile, the change request is written again, and needs a new approval.

People with a [value of their own](identities.md#give-somebody-a-value) keep it. Those whom the release has not reached yet get what they got before. While the share grows, nobody loses the value again.

A feature with an enforced value or a running [experiment](experiments.md) cannot have a release.

## When it stops

A release stops by itself when something is not as it expects:

- The feature is [unhealthy](integrations.md#alerts-of-your-monitoring) in an environment it reached.
- Somebody used the kill switch.
- Somebody changed the rules of the feature, or edited or closed its change request.
- Whoever started it lost the permission for it.

Somebody who may publish in the environment of the current step, or whoever started the release, can also stop it, with a reason.

**Stopping takes nothing back.** Whoever has the value keeps it, because the server cannot know whether going back is safer. Use the kill switch, or roll the environment back.

The server looks at releases every few seconds. A [webhook](integrations.md#webhooks) can tell you when one waits for a person, finishes or stops. The audit log of each environment has every step.

A release can only react to what it is told. Without alerts of your monitoring it goes on when its time is over.

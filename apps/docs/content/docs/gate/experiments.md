# Experiments

An experiment gives people different values of a feature, and compares what they do afterwards. The [JoinBud Gate server](self-hosting.md#the-joinbud-gate-server) plans it, collects the numbers and calculates the result. Your application still decides by itself who gets which value.

```steps From a question to an answer
# Metric | Say what to count, such as purchases
# Plan | Choose the feature, the values, the people and the main metric
# Start | A change request adds a rule to the feature
# Measure | Your application sends who saw a value and what they did
# End | Another change request removes the rule, or gives everybody the winner
```

## Define a metric

A metric counts one event. The page **Metrics** of an environment has them, and all environments of a project share them.

| What to compare | What it means                              | Needs a value |
| --------------- | ------------------------------------------ | ------------- |
| Share of people | Who did it at least once, such as a signup | No            |
| How often       | Events of one person                       | No            |
| Total           | Sum of the values of one person            | Yes           |
| Average         | Mean of the values of one person           | Yes           |

Also say whether more or less is better. An average only compares people who sent a value.

## Plan and start

The first value is control, which the others are compared with. Take the value that people get today. The plan also has:

- **Main metric.** It decides. Others are there to notice harm. If you look at many metrics, one of them will look good by chance.
- **People in it.** A share of 100% gives the answer soonest. People outside get what the other rules say.
- **Split by.** The id that keeps a person at one value. Events have to name the same id.
- **Planned days.** Take whole weeks, because people behave differently on weekends.

**Start** writes a change request with a rule at the top of the feature, behind the [overrides](identities.md#give-somebody-a-value). A value for everyone would come before every rule, so it moves behind the experiment, and comes back at the end. The experiment runs once the change request is published. From then on its split and its metrics cannot change, because numbers from before and after would not fit together.

## Send what happens

The server needs two things: who saw a value, which is an exposure, and what they did. `@joinbud/gate/measure` collects both and sends them in groups:

::example gate-measure#send

Report an exposure [where the feature takes effect](orchestration.md#report-exposure), and not where it is read. Otherwise people count who never saw it, and the difference looks smaller than it is.

- Recording never throws, and never waits.
- A group that fails is sent again, up to five times. The server counts it once.
- Call `flush` before a page or a process ends. In a browser that is when `visibilitychange` says `hidden`.

If you need consent, start with `enabled: false`:

::example gate-measure#consent

Without the package, send the same with `POST events`, see [HTTP interface](http.md#experiments-on-the-joinbud-gate-server). A [client that got decisions from a server](server.md) does not know the rule, so report exposures on your server there.

## Read the result

For each value the page shows the metric, the difference to control and two numbers about chance:

- **95% interval.** The real difference is probably between its ends. If it includes zero, there may be none.
- **Chance to beat control.** How likely the value is better than control, given these numbers. Better and worse are only said from 97.5% on.

The server says "Collecting data" until each group has 50 people, and for shares of people also 5 who did it and 5 who did not. These numbers are a lower limit, and not a sign that there is enough.

Decide when the planned days are over. Every look at the numbers is another chance to be fooled, and who stops at the first good one often finds a winner that is none.

Two warnings mean that something is wrong with the measuring:

- **The groups do not have the planned sizes.** People of one group get lost, for example because a slow variant is left before it reports. Do not trust the result.
- **People saw more than one value.** They are left out. Their id changed, or something about them that a rule uses.

Keys for browsers are public, so anybody can send false events with them. The server keeps the two apart, and what a server says about a person comes first. The page can also count only what servers sent, which false events do not change. For decisions about money, send from your server.

## What is stored

- The server stores a hash instead of the id. It is different in every experiment, so nobody can follow a person from one to another. With the database and a list of ids, one could still find out who took part.
- For each person it keeps the first value, the day, and totals for each metric. It stores no single events.
- An event counts from the first exposure until the end. It is dropped if no running experiment uses it.
- An experiment has up to 1,000,000 people from applications of users, and as many from servers. Later ones are not counted, and the page says so.
- What is stored about people is deleted 30 days after the end. The result stays until you delete the experiment.

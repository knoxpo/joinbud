# Schedules

[The JoinBud Gate server](self-hosting.md#the-joinbud-gate-server) can do things at a time that you choose. This page says which way fits, and what happens when the server is not there at that time.

| You want                                     | Use                                                                       | Who decides at that moment |
| -------------------------------------------- | ------------------------------------------------------------------------- | -------------------------- |
| A change that goes live on Monday at 9       | [Publish later](#publish-a-change-later)                                  | The server                 |
| A feature for the time of a campaign         | [Start and end](#start-and-end)                                           | Each application           |
| A feature every Friday evening               | [Repeating times](#repeating-times)                                       | Each application           |
| More and more people, day by day             | [A release pipeline](releases.md)                                         | The server                 |
| A feature that is off until trouble is fixed | [A kill switch with an end](self-hosting.md#how-long-a-kill-switch-takes) | Each application           |

## Publish a change later

Choose **Publish later** in a change request that has its approvals. Where nobody has to approve, you can choose the time in the form of the feature. The page **Scheduled** lists what is planned.

The server publishes it within some seconds of that time. If other content was published in the meantime, the change request stays open instead, and the audit log says so. If the server is off at that time, it publishes when it is back.

## Start and end

The page of a feature has the section **Schedule**. **Set start and end** limits the whole feature to one time. Outside of it, everybody gets the value for when it is unavailable, whatever the rules say.

A rule can have a time of its own, under **Time and assignment** in the rule. Outside of it, the next rule decides. Use that to give another value for a while, and not to take the feature away.

Applications get the times with the configuration and decide by themselves. So the time is right also while the server is off or cannot be reached.

## Repeating times

**Set repeating times** makes a feature available on some days of the week, from one time to another. Add several times if days differ.

```steps Every Friday from 18:00 to 22:00
# You choose the times | They are part of a change request, and need its approvals
# The server writes the next time | As start and end in the configuration
# Applications switch it on and off | Each by its own clock
# The server writes the one after it | As soon as the time is over
```

- **An end that is not after the start** is on the next day. `22:00` to `02:00` goes over midnight, and `00:00` to `00:00` is the whole day.
- **Times that touch are one.** For a weekend from Friday evening, choose Friday from `18:00` to `00:00`, and Saturday and Sunday from `00:00` to `00:00`.
- **The time zone** is that of a place, such as `Europe/Berlin`. `18:00` stays `18:00` there when the clocks change. A time that the clocks leave out in spring moves by an hour.
- **Start and end still count.** Repeating times occur only between them.
- **A free time between two** should be longer than your applications need to load a new configuration. After each time they need the next one. If the server is off when a time is over, the feature stays off until it is back.
- **Each time that is over makes a revision** in the history, under the name of whoever published last. It changes no content, so open change requests stay up to date.

The server reads time zones from `/usr/share/zoneinfo`. Small Linux images may need the package `tzdata`. On Windows there are no such files, and only `UTC` works.

Repeating times belong to an environment. A tenant cannot have its own, and only this server has them, not the [control plane](control-plane.md) that you embed.

## See what is planned

**Calendar** shows a month with everything that changes by itself: change requests, starts and ends of features and rules, repeating times, and kill switches that end. An environment has one, and the project has one for all environments that you may read. The times are in the time zone of your browser. Repeating times that are over are not shown; look at the history for what happened.

The section **Schedule** of a feature has its next times. Pipelines and experiments are not in the calendar, because they depend on more than the time.

## Over HTTP

A change request takes `repeats` next to `features`. Without it, the times stay as they are, and `{}` removes them. If somebody published other times since you wrote a change request, an update without `repeats` is refused with `conflict`.

```json
{
  "features": { "banner": { "assign": true } },
  "repeats": {
    "banner": {
      "zone": "Europe/Berlin",
      "times": [{ "days": [5, 6], "from": "18:00", "to": "22:00" }]
    }
  }
}
```

Monday is 1, and Sunday is 7. See [the routes](http.md#the-calendar-on-the-joinbud-gate-server).

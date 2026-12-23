# Integrations

[The JoinBud Gate server](self-hosting.md#the-joinbud-gate-server) tells other systems what happens to your features, and your monitoring can tell it when a feature causes trouble. Both are on the page **Integrations** of a project.

```layers Who tells whom
# Your monitoring | Grafana, Alertmanager or a script
- Alerts: Name a feature in the label `feature`
# * JoinBud Gate server | Keeps what it was told
- Health: Shown on the feature, on Lifecycle and on the overview
- [Releases](releases.md): Stop when their feature is unhealthy
- Kill switch: Used by itself for features that you choose
# Others | Slack or any address
- Webhooks: Reviews that wait, publications, kill switches, health and releases
```

Members of a list can come from other tools too, see [Segments](segments.md#members-from-another-tool).

## Webhooks

A webhook sends a message to an address when something happens. Only administrators of the server can add one, because the server opens a connection to whatever address it has, also inside of your network.

| Event                     | When                                              |
| ------------------------- | ------------------------------------------------- |
| `change-request.waiting`  | A change request needs a review                   |
| `change-request.approved` | Somebody approved one                             |
| `change-request.planned`  | One was planned for a time                        |
| `published`               | A new revision is live, also after a rollback     |
| `publish.failed`          | A planned change was not published                |
| `kill-switch`             | Somebody used or lifted one                       |
| `members.failed`          | Members from another tool were not applied        |
| `health`                  | A feature became unhealthy or healthy again       |
| `release`                 | A release waits for a person, finished or stopped |

Choose the events, and the environments if you do not want all of them. **Send a test** checks the connection. The page shows the last messages of each webhook and what the other side answered.

### Slack

Add an incoming webhook in Slack, and paste its address with the format **Text for Slack**. The address is a secret: whoever knows it can write to the channel. The server never shows it again, only its host.

### Any other address

The format **JSON, signed** sends this:

```json
{
  "type": "kill-switch",
  "atMs": 1798000000000,
  "data": {
    "project": "shop",
    "environment": "production",
    "action": "emergency.kill",
    "by": "ann",
    "feature": "checkout.express",
    "reason": "Payments fail",
    "text": "…",
    "url": "https://gate.example.com/p/shop/e/production/features/checkout.express"
  }
}
```

`text` says it in one sentence, and `url` leads to the console. Other fields depend on the event.

**Check the signature,** or anybody who knows the address can send you messages. It follows [Standard Webhooks](https://www.standardwebhooks.com), which has libraries for many languages. The secret starts with `whsec_` and is shown once, when you create the webhook. The headers are `webhook-id`, `webhook-timestamp` and `webhook-signature`.

- Answer with a status from 200 to 299 within 10 seconds. The server does not follow redirects.
- After a failure it tries again: after 10 seconds, 1 minute, 10 minutes, 1 hour, 4 hours and 12 hours. Then it gives up.
- A message can arrive twice, or after a later one. Its `webhook-id` stays the same, so keep the ids you had.
- A message is written together with the change. Nothing is sent about something that did not happen.
- The server keeps the last 1,000 messages of each webhook.

Messages contain names of staff and the reasons they gave. Send them only where people may read that.

## Alerts of your monitoring

The server reads no metrics. Your monitoring already does, so let it say when a feature causes trouble.

1. Create an API key with the role `monitor`. It can report the health of features in one environment, and can read nothing.
2. Add the address from the page **Integrations** to your monitoring, with the key as bearer token.
3. Give each alert the label `feature`, with the name of the feature.

Grafana and Alertmanager send a format that the server understands. Alerts without a known feature are left out, so you can send all of them. For anything else, send JSON:

```sh
curl https://gate.example.com/api/projects/shop/environments/production/health \
  -H "Authorization: Bearer $GATE_MONITOR_KEY" \
  -H "Content-Type: application/json" \
  -d '{ "feature": "checkout.express", "healthy": false, "reason": "5% of payments fail" }'
```

The feature is unhealthy until every alert about it is over, or until somebody chooses **Mark as healthy** on its page. If several scripts report the same feature, let each send its own `source`.

### Switch off by itself

On the page of a feature, **Switch it off when it becomes unhealthy** lets the server use the kill switch without asking anybody. It is off by default, and needs the permission for kill switches.

- It acts when the feature becomes unhealthy, and not again for more alerts about the same trouble.
- It never lifts the kill switch. A person looks at the cause first.
- [An application learns of it](self-hosting.md#how-long-a-kill-switch-takes) with its next successful load.
- A wrong alert switches off a feature that works. Choose alerts that you would also wake somebody for.

## What was tested

Messages for Slack, and alerts of Grafana and Alertmanager, were tested against a local receiver with the formats from their documentation. We did not connect real accounts. Send a test before you rely on it.

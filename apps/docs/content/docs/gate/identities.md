# Identities

An identity is one user or visitor, by the id that your application uses. In the console of the [JoinBud Gate server](self-hosting.md#the-joinbud-gate-server), the page **Identities** of an environment shows what one person gets, and why. You can also give them a value of their own.

```steps From an id to a value
# Look up | Enter an id, and what you know about the person. The console decides in your browser
# Override | Choose a value for one feature. This becomes a change request
# Publish | The rule reaches your applications with the next configuration
# The decision | Your application finds the id in the rule. It asks nobody
```

## Look up somebody

Enter the id of a user or a visitor. The server knows no attributes of your users, so add the ones that your rules need, such as `plan`. The page then shows the [segments](segments.md) they are in, and every feature with its value and the reason.

What you enter is not stored. Choices that people made in [Labs](labs.md) are missing, because they stay in your application.

## Give somebody a value

**Override** gives a person a value for one feature. It is a rule at the top of the feature that names the id, so it works in every application without an update. It goes through a change request, with the approvals of the environment.

An override is still a rule. These come before it:

- a kill switch, a time window, and the conditions for who can have the feature at all
- a value that is enforced or set for everyone, or for the tenant
- the choice of the person in Labs

The console tries the result first. If the override would have no effect, it says what stands in the way and saves nothing.

**Overrides** lists everybody who has one. You can remove it there, which is a change request too.

For more than a few people, use a [segment](segments.md) with a list. The rules of a feature that clients decide by themselves are public, so an id in an override is public too. The console warns you.

## Seen users

An environment can keep the users that your applications see, so that you can find them by a part of their id. This is off, because it stores who uses your application. An administrator switches it on for each environment, and chooses two things:

| Setting            | What it means                                                                            |
| ------------------ | ---------------------------------------------------------------------------------------- |
| Days               | How long somebody stays after they were last seen, from 1 to 365. The default is 30      |
| Attributes to keep | None by default. The server drops all others, and values that do not have the right type |

Send them from your server, with a key of the role `app-server`:

```sh
curl https://gate.example.com/api/projects/shop/environments/production/identities \
  -H "Authorization: Bearer $GATE_KEY" -H "Content-Type: application/json" \
  -d '{ "identities": [{ "id": "user-7", "tenantId": "acme", "attributes": { "plan": "pro" } }] }'
```

- One request has up to 1,000 people. Collect them, and send each person once a day or once per session.
- The answer says how many the server kept. That is 0 while the setting is off, so you can send always.
- A key for browsers cannot send, because everybody can read it.
- An environment keeps up to 100,000 people. After that, those seen longest ago go first.

People with the roles `developer`, `release-operator` and `organization-admin` can search and delete them. Users of a tenant are only shown to people whose role reaches that tenant. The audit log says how many were deleted and by whom, and not who they were. **Stop keeping** deletes the whole list. Copies stay in your backups.

Deleting somebody here does not remove their id from an override or a segment.

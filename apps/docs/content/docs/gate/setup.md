# Set up the admin server

This guide sets up [the JoinBud Gate server](self-hosting.md#the-joinbud-gate-server) for a project: from an empty directory to an application that follows the rules you change in the web console. It is for the person who runs the server and for the one who connects the application. The code is the checked example [Connecting to the Gate server](/docs/examples/gate-setup).

```steps What you do, in this order
# Start the server | One program. It prints a link for the first administrator
# Create the project | Its name and the identifier of its definitions must match your code
# Bring in the features | Your code defines them. The server gets a copy
# Configure the project | Environments, reviews, people and roles
# Create keys | One for each application and environment
# Connect the application | Three environment variables and one function
# Publish the first change | Until then, applications have their defaults
```

## Start the server

::pm add -g @joinbud/cli

```sh
joinbud gate serve --data gate.db
```

Open the printed link within 72 hours, and choose a name and a password of at least 12 characters. This account is the first administrator. If the link expires, start the server again to get a new one.

The server listens on `http://localhost:4680`, for this machine only. That is enough to try everything on this page. [Run it for your team](#run-it-for-your-team) shows the rest.

> The database contains your rules and accounts. If it is inside a repository, add `gate.db*` to `.gitignore`.

## Create the project

Choose **New project** on the page **Projects**. Two fields connect it to your code:

| Field                         | Must be the same as                                                                 |
| ----------------------------- | ----------------------------------------------------------------------------------- |
| Name                          | The text in `configured('shop')`, and the project in the address of a configuration |
| Identifier of the definitions | The `id` in [`defineFeatures`](definitions.md). Without one in your code, `default` |

The name cannot be changed later, and a project cannot be deleted. The project starts with two environments: `development`, where authors publish alone, and `production`, where one other person approves.

## Bring in the features

Your code defines which features exist. The server needs a copy to check rules and to show forms. If you have no definitions yet, `joinbud gate init` writes a first file, `gate/features.ts`:

::example gate-setup#definitions

**Set `visibility` for every feature that a browser or an app decides.** The default is `server-only`, and clients never learn about such a feature. [Security](security.md#what-reaches-the-browser) explains the choices.

Print the definitions as JSON. This needs `@joinbud/gate` in the project:

```sh
joinbud gate generate gate/features.ts > gate/features.json
```

In the console, open **Settings** of the project, choose the file under **Import and compare**, press **Compare**, and then **Replace features and attributes**. Repeat this when the definitions in your code change.

You can also create features in the console, but the code needs the same definition before it can use one.

## Configure the project

Check these before others start to work with the project:

| Setting               | Where                           | What to decide                                                                                                     |
| --------------------- | ------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| Environments          | **Environments** of the project | Add others, such as `staging`. The names are part of addresses                                                     |
| Reviews               | **Settings**, **Reviews**       | How many others approve a change. Nobody approves their own, so set 0 if you work alone                            |
| Who can see it        | **Settings**, **Project**       | Only people with a role, or everybody who can sign in                                                              |
| Where segments belong | **Settings**, **Segments**      | Each environment or the project. It cannot be changed after the first [segment](segments.md#where-segments-belong) |
| People                | **People**                      | Add them, send each their link, and give them a [role](self-hosting.md#people-and-roles)                           |
| Tenants               | **Tenants** of the project      | Only for [products with tenants](tenants.md). The name is the `tenantId` of your application                       |
| Messages              | **Integrations** of the project | [Webhooks](integrations.md#webhooks), also to Slack, when a change waits for a review                              |

An administrator manages people, keys and projects. **To change rules, an administrator needs a role as well.** Whoever creates a project gets `organization-admin` in it.

A small team can start with these roles:

| Who                 | Role in the project                  |
| ------------------- | ------------------------------------ |
| Developers          | `developer`, and `reviewer` for some |
| Whoever releases    | `release-operator`                   |
| People on call      | `emergency-operator`                 |
| Support and product | `viewer`                             |

## Create keys

Applications do not sign in. Each one sends a key, which an administrator creates under **API keys**. The console shows a key only once.

| Role         | For               | Loads           | Is it a secret?                                   |
| ------------ | ----------------- | --------------- | ------------------------------------------------- |
| `app-server` | Your own servers  | `config`        | Yes. It reads all rules                           |
| `app-client` | Browsers and apps | `client-config` | No. Everybody who has the application can read it |

A key works in one environment of one project. Create a separate key for each application and environment, so that you can delete one without stopping the others. To replace a key, create the new one, deploy it, and then delete the old one.

## Connect the application

Keep the address, the environment and the key out of your code. The server does not read these variables. The names are only an example:

```ini
GATE_URL=https://gate.example.com
GATE_ENVIRONMENT=production
GATE_KEY=<key with the role app-server>
```

Store the key of a server where you keep other secrets, and not in the repository. This function works on servers and in browsers:

::example gate-setup#connect

It asks for changes every 30 seconds, and gives up on a request after 5 seconds.

### In your server

Connect once, when the process starts:

::example gate-setup#server

Then create a scope for each request:

::example gate-setup#read

### In a browser

Call `connectGate` with `document: 'client-config'` and a key of the role `app-client`. Build tools put only marked variables into the code for browsers. With Vite, their names start with `VITE_`:

```ts
const { features } = connectGate({
  url: import.meta.env.VITE_GATE_URL,
  environment: import.meta.env.VITE_GATE_ENVIRONMENT,
  key: import.meta.env.VITE_GATE_KEY,
  document: 'client-config',
});
```

> Never give the key of a server such a name. It would be in the files that every visitor downloads.

The Gate server accepts `client-config` requests from pages of other origins, so you need no proxy for them and no CORS settings. It does not allow this for `config`.

The bindings for [React](react.md), [Vue](vue.md), [Svelte](svelte.md) and [Angular](angular.md) read from a scope of this engine. If your server renders the page, it can [send its decisions](server.md) with it instead.

## Publish the first change

**Until something is published in an environment, the server answers 404** and applications use the defaults of their definitions. So publish once in every environment that you connect:

1. Open the environment and choose a feature.
2. Under **Who gets what**, choose "Everyone gets the same value", or add a rule. Then press **Save as a change request**.
3. Let somebody else approve the [change request](console.md#change-review-and-plan) if the environment needs a review. Then publish it.

The application has the change after the next poll. Then try the kill switch of the feature once, in `development`, so that you know how it works before you need it.

## Run it for your team

Put the server behind a proxy with TLS, and let the system start it again after a crash. This is a service for systemd. Create the user `gate` first, and enter the path that `command -v joinbud` prints:

```ini
[Unit]
Description=JoinBud Gate
After=network-online.target
Wants=network-online.target

[Service]
User=gate
StateDirectory=gate
ExecStart=/usr/local/bin/joinbud gate serve --data /var/lib/gate/gate.db --public-url https://gate.example.com --trust-proxy
Restart=on-failure

[Install]
WantedBy=multi-user.target
```

With Caddy as the proxy, this is the whole configuration:

```text
gate.example.com {
  reverse_proxy 127.0.0.1:4680
}
```

On the first start, the link for the administrator is in the log of the service: `journalctl -u gate`. Anybody who can read the log can use the link until you have used it.

The server takes all its settings as options. It has no configuration file and reads no environment variables:

| Option          | Default          | Change it when                                                                  |
| --------------- | ---------------- | ------------------------------------------------------------------------------- |
| `--data`        | `gate.db`        | Always for a service, so that the file does not depend on the current directory |
| `--public-url`  | None             | People open the console at another address. It must be exactly that address     |
| `--trust-proxy` | Off              | A proxy is in front, and the server can only be reached through it              |
| `--listen`      | `127.0.0.1:4680` | The proxy runs on another machine, or the port is taken                         |

Before others depend on it:

- Copy the database regularly with [`joinbud gate backup`](self-hosting.md#operate-it), to another machine. The command refuses to overwrite a file, so put the date into the name. Try [a restore](self-hosting.md#back-up-and-restore) once.
- Create a second administrator. Otherwise only somebody with access to the machine can reset the password of the first.
- Read the [limits of the server](self-hosting.md#limits-of-the-server). It has no single sign-on and no second factor, so do not open the console to the internet without a further barrier. Browsers of your users must still reach `client-config`.

## When it does not work

Look at the status of the connection and at the answer of the server in the network tools of the browser:

| What you see                                      | Cause and what to do                                                                                                         |
| ------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| 401 `unauthenticated`                             | The key is missing, mistyped or deleted. The header is `Authorization: Bearer <key>`                                         |
| 403 `denied`                                      | The key is for another project or environment, or a key of the role `app-client` asked for `config`                          |
| 404 `not-found`                                   | Nothing is published in this environment yet, or the address is wrong                                                        |
| Problem `invalid` with the code `unknown-feature` | The server has rules for a feature that this build does not define. Deploy the definition first. The old configuration stays |
| Problem `scope-mismatch`                          | The project, the environment or the `id` of the definitions differs between the code and the server                          |
| A browser never sees a feature                    | Its `visibility` is `server-only`. Change it in the code, and import the definitions again                                   |
| 403 `wrong-origin` when somebody signs in         | The console is open at another address than `--public-url`                                                                   |
| 403 `own-draft` or 409 `approval-required`        | Somebody else must approve. If you work alone, set the reviews of the environment to 0                                       |
| Nobody can sign in                                | `joinbud gate reset-password <name> --data <file>` prints a new link. It needs access to the machine                         |

## Next

- [The console](console.md): what you do in it from day to day.
- [Self-hosting](self-hosting.md): roles, operation, restore and limits in detail, and how to embed the control plane in your own server instead.
- [Security](security.md): what reaches a browser, and what is stored about people.

/** Register values, factories, aliases and services with an injector, and replace a provider deliberately with override. */
import assert from 'node:assert/strict';
import { createInjector, inject, injectable, onDispose, override, serviceOf, token } from '@joinbud/di';

// #region kinds
interface Logger {
  log(message: string): void;
}
const AppLogger = token<Logger>('AppLogger');
const AuditLogger = token<Logger>('AuditLogger');
const RetryLimit = token<number>('RetryLimit');
@injectable()
function createSession() {
  return { userId: 'u-42' };
}
const Session = serviceOf(createSession);

const app = createInjector({
  providers: [
    { provide: RetryLimit, useValue: 3 }, // a value you own: never disposed by the injector
    { provide: AppLogger, useFactory: () => ({ log: console.log }) }, // built once, cached
    { provide: AuditLogger, useExisting: AppLogger }, // an alias: the same instance
    Session, // an @injectable service, built by its own function
  ],
});
app.get(AuditLogger) === app.get(AppLogger); // true
// #endregion

// #region factory
// A `useFactory` provider can inject and register cleanup, just like a service factory.
const BaseUrl = token<string>('BaseUrl');
const Socket = token<{ url: string; close(): void }>('Socket');

const realtime = createInjector({
  providers: [
    { provide: BaseUrl, useValue: 'wss://live.example.com' },
    {
      provide: Socket,
      useFactory: () => {
        const socket = { url: `${inject(BaseUrl)}/feed`, close: () => {} };
        onDispose(() => socket.close()); // the injector built it, so the injector cleans it up
        return socket;
      },
    },
  ],
});
realtime.get(Socket).url; // 'wss://live.example.com/feed'
// #endregion

// #region override
const Timeout = token<number>('Timeout');
// `as const` keeps the array a tuple, so the providers below type-check.
const defaults = [{ provide: Timeout, useValue: 10_000 }] as const;

// Listing the same single token twice throws 'Duplicate provider: Timeout'.
// Wrap the second one in override(...) to replace it on purpose.
const impatient = createInjector({
  providers: [...defaults, override({ provide: Timeout, useValue: 500 })],
});
impatient.get(Timeout); // 500
// #endregion

// Verification: CI runs this file, so the snippets above cannot drift from the API.
assert.equal(app.get(RetryLimit), 3);
assert.equal(app.get(AuditLogger), app.get(AppLogger));
assert.equal(app.get(Session).userId, 'u-42');
assert.equal(realtime.get(Socket).url, 'wss://live.example.com/feed');
assert.equal(impatient.get(Timeout), 500);
assert.throws(
  () => createInjector({ providers: [...defaults, { provide: Timeout, useValue: 1 }] }),
  /Duplicate provider: Timeout/,
);
const Plugins = token<string>('Plugins', { multi: true });
assert.throws(
  () =>
    createInjector({
      providers: [
        { provide: Plugins, useValue: 'a', multi: true },
        override({ provide: Plugins, useValue: 'b', multi: true }),
      ],
    }),
  /Cannot override a multi contribution/,
);
assert.throws(
  // @ts-expect-error A multi token takes only multi contributions.
  () => createInjector({ providers: [{ provide: Plugins, useValue: 'a' }] }),
  /Cannot mix single and multi/,
);
// Borrowed values are never disposed; factory values are.
const closed: string[] = [];
const borrowed = { close: () => closed.push('borrowed') };
const owned = createInjector({
  providers: [
    { provide: Socket, useValue: { url: 'x', close: () => closed.push('never') } },
    override({
      provide: Socket,
      useFactory: () => {
        onDispose(() => closed.push('factory'));
        return { url: 'y', close: borrowed.close };
      },
    }),
  ],
});
owned.get(Socket);
owned.dispose();
assert.deepEqual(closed, ['factory']);
for (const injector of [app, realtime, impatient]) injector.dispose();

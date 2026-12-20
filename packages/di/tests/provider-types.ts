// Compile-time consumer fixtures. The root typecheck fails on both rejected
// valid registrations and unused @ts-expect-error assertions.
import { createInjector, override, token } from '@joinbud/di';

interface Account {
  id: number;
}
type Alias = Pick<Account, 'id'>;
const byInterface = token<Account>('interface');
const byAlias = token<Alias>('alias');
const text = token<string>('text');
const many = token<Account>('accounts', { multi: true });

const root = createInjector({
  providers: [
    { provide: byInterface, useFactory: (): Alias => ({ id: 1 }) },
    { provide: byAlias, useExisting: byInterface },
    { provide: many, multi: true, useValue: { id: 2 } },
  ],
});
const result: Account = root.get(byAlias);
const optional: Alias | undefined = root.get(byInterface, { optional: true });
void [result, optional];

// @ts-expect-error Account requires a numeric id.
createInjector({ providers: [{ provide: byInterface, useValue: { id: 'wrong' } }] });
// @ts-expect-error The child's factory must produce a compatible result.
root.createChild({ providers: [{ provide: byAlias, useFactory: () => false }] });
// @ts-expect-error An alias of Account cannot resolve a string token.
createInjector({ providers: [{ provide: byInterface, useExisting: text }] });
// @ts-expect-error Multi contributions must match the element type.
createInjector({ providers: [{ provide: many, multi: true, useValue: { id: null } }] });
// @ts-expect-error Explicit replacements are also checked against their keys.
override({ provide: byAlias, useValue: 18 });

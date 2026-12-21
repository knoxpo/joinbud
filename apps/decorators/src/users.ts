// Decorated functions. `@` on a function needs the compiler: `joinbud({ decorators: true })`
// builds this file, `joinbud-decorators typecheck` checks it, and Biome skips it.
import { inject, injectable, token } from '@joinbud/di';
import { cache } from '@joinbud/resource';
import { path } from '@joinbud/router';

export interface User {
  id: string;
  name: string;
}

export const Database = token<{ find(id: string): Promise<User>; reads: number }>('Database');

@injectable({ providedIn: 'root' })
export function createClock() {
  return { now: () => 1_700_000_000_000 };
}

@injectable()
export function createUserApi() {
  const db = inject(Database);
  return { find: (id: string) => db.find(id), reads: () => db.reads };
}

@path('/users/:id')
@cache({ ttl: 60_000 })
export async function loadUser(id: string): Promise<User> {
  await Promise.resolve();
  return { id, name: `User ${id}` };
}

import { decoratorsOf } from '@joinbud/decorators';
import { createInjector, serviceOf } from '@joinbud/di';
import { pathOf } from '@joinbud/router';
import { createClock, createUserApi, Database, loadUser } from './users.ts';

const db = {
  reads: 0,
  async find(id: string) {
    db.reads++;
    return { id, name: `Row ${id}` };
  },
};
const injector = createInjector({
  providers: [{ provide: Database, useValue: db }, serviceOf(createUserApi)],
});
const api = injector.get(serviceOf(createUserApi));
const clock = injector.get(serviceOf(createClock));

const [a, b] = await Promise.all([loadUser('7'), loadUser('7')]);
console.log(
  JSON.stringify({
    user: (await api.find('1')).name,
    reads: api.reads(),
    now: clock.now(),
    cachedSame: a === b,
    path: pathOf(loadUser),
    decorators: decoratorsOf(loadUser)?.decorators,
  }),
);

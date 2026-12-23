/** GrowthBook in a browser: loads the rules and decides itself. */
import { GrowthBook } from '@growthbook/growthbook';

const client = new GrowthBook({ apiHost: '/api', clientKey: 'sdk', attributes: { id: 'user-1' } });
await client.init();
console.log(client.isOn('app.export'));

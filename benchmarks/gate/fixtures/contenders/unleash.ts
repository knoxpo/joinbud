/** Unleash in a browser: the server or Unleash Edge decides. */
import { UnleashClient } from 'unleash-proxy-client';

const client = new UnleashClient({ url: '/api/frontend', clientKey: 'key', appName: 'shop' });
await client.start();
console.log(client.isEnabled('app.export'));

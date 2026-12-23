/** LaunchDarkly in a browser: the service decides. */
import { createClient } from '@launchdarkly/js-client-sdk';

const client = createClient('key', { kind: 'user', key: 'user-1' });
await client.start();
console.log(client.boolVariation('app.export', false));

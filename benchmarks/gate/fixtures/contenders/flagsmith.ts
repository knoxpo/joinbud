/** Flagsmith in a browser: the server decides. */
import flagsmith from '@flagsmith/flagsmith';

await flagsmith.init({ environmentID: 'key', identity: 'user-1' });
console.log(flagsmith.hasFeature('app.export'));

// A lazy route: reachable by a static dynamic import nobody has triggered yet.
globalThis.openReport = () => import('./lazy-part.js');

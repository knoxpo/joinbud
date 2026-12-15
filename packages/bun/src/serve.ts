/**
 * The Joinbud plugin for Bun's development server, with routes and transforms enabled. List it in
 * `bunfig.toml` under `[serve.static] plugins`; it uses the compiler the `joinbud` CLI selects.
 */

import { joinbud } from './index.ts';

export default joinbud({
  routes: true,
  transforms: true,
  compiler: { binary: process.env.JOINBUD_COMPILER },
});

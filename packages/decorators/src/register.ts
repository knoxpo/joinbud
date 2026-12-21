/** Preload entry: registers the decorators plugin for `bun run` and `bun test`. */
import { plugin } from 'bun';
import { decorators } from './bun.ts';

plugin(decorators());

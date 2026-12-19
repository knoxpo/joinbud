import { serverOnlyMarker } from './reports.server.ts';

export default function ServerLeak() {
  return <p>{serverOnlyMarker}</p>;
}

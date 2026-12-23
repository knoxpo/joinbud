/** Timers and clock of the host. */
export interface ConnectionHost {
  /** Current time in Unix milliseconds. */
  now(): number;
  /**
   * Run something later.
   * @param run - What to run.
   * @param delayMs - Delay.
   * @returns Cancels it.
   */
  schedule(run: () => void, delayMs: number): () => void;
  /** Number from 0 up to 1, to spread clients out. */
  random(): number;
}

interface Timers {
  setTimeout(run: () => void, delayMs: number): unknown;
  clearTimeout(timer: unknown): void;
}
/** The clock, timers and random numbers of common hosts. Everything here can use others. */
export const defaultHost: ConnectionHost = {
  now: Date.now,
  random: Math.random,
  schedule(run, delayMs) {
    const timers = globalThis as unknown as Timers;
    const timer = timers.setTimeout(run, delayMs);
    return () => timers.clearTimeout(timer);
  },
};

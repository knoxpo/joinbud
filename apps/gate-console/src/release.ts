// What a release pipeline is, and how to say where a release is.
import type { Json } from './policy.ts';

export interface PipelineStep {
  readonly environment: string;
  readonly to: 'everyone' | { readonly shareBps: number } | { readonly segment: string };
  /** Hours until the next step. */
  readonly hours: number;
  /** Whether a person has to let it go on after that. */
  readonly person: boolean;
}
export interface Pipeline {
  readonly name: string;
  readonly identity: string;
  readonly steps: readonly PipelineStep[];
}
export interface Release {
  readonly id: string;
  readonly pipeline: string;
  readonly feature: string;
  readonly value: Json;
  readonly by: string;
  readonly status: 'running' | 'done' | 'stopped';
  readonly steps: readonly PipelineStep[];
  /** Place of the current step. */
  readonly step: number;
  readonly stage: 'review' | 'wait' | 'person';
  readonly draftId?: string;
  /** Since when the current step waits. */
  readonly sinceMs?: number;
  readonly startedMs: number;
  readonly endedMs?: number;
  /** Why it stopped. */
  readonly why?: string;
  /** What the person said who stopped it. */
  readonly reason?: string;
}

export const sayTo = ({ to }: Pick<PipelineStep, 'to'>) =>
  to === 'everyone'
    ? 'everyone'
    : 'segment' in to
      ? `the segment ${to.segment}`
      : `${to.shareBps / 100}% of people`;

/** What has to happen after a step, or nothing. */
export const sayGate = ({ hours, person }: Pick<PipelineStep, 'hours' | 'person'>) =>
  [hours > 0 && `wait ${hours === 1 ? '1 hour' : `${hours} hours`}`, person && 'somebody continues']
    .filter(Boolean)
    .join(', then ');

const whys: Readonly<Record<string, string>> = {
  changed: 'somebody changed the feature in the meantime',
  unhealthy: 'the feature became unhealthy',
  killed: 'the kill switch was used',
  closed: 'its change request was closed',
  denied: 'whoever started it may not propose changes any more',
  invalid: 'the new rules are not valid, or the feature has an experiment or an enforced value',
  limit: 'there are too many open change requests',
  person: 'somebody stopped it',
};
export const sayWhy = ({ why = '', reason }: Pick<Release, 'why' | 'reason'>) =>
  `Stopped, because ${whys[why] ?? `the server refused a step (${why})`}${reason ? `: ${reason}` : ''}`;

/** When a step that waits for some time is over. */
export const overAt = ({ steps, step, sinceMs = 0 }: Pick<Release, 'steps' | 'step' | 'sinceMs'>) =>
  sinceMs + (steps[step]?.hours ?? 0) * 3_600_000;

/** Whether a step is behind a release, is where it is, or is still to come. */
export function stateOf({ status, step }: Pick<Release, 'status' | 'step'>, place: number) {
  if (status === 'done' || place < step) return 'done';
  return place === step ? (status === 'running' ? 'now' : 'stopped') : 'later';
}

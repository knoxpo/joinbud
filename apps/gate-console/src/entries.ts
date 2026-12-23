// Entries of the audit log, in words.
import type { AuditEntry } from '@joinbud/gate-server/control';
import { sayAction } from './words.ts';

/** What only this server records. */
interface More {
  readonly segment?: string;
  readonly experiment?: string;
  readonly pipeline?: string;
  readonly healthy?: boolean;
  readonly guarded?: boolean;
  readonly count?: number;
  readonly added?: number;
  readonly removed?: number;
  /** Everybody whose changes were applied together. */
  readonly senders?: readonly string[];
}
export type Entry = AuditEntry & More & { readonly id: number };
export interface EntryPage {
  readonly entries: readonly Entry[];
  /** Where the next page starts. The server also stops after looking at many entries. */
  readonly next: number | null;
}

/** What follows the names in the sentence about an entry. */
export const sayRest = (entry: Entry) =>
  [
    entry.rollbackOf && `to revision ${entry.rollbackOf}`,
    entry.pipeline && `with ${entry.pipeline}`,
    entry.healthy !== undefined && (entry.healthy ? 'as healthy' : 'as unhealthy'),
    entry.guarded !== undefined && (entry.guarded ? 'to yes' : 'to no'),
  ]
    .filter(Boolean)
    .join(' ');

export const sayEntry = (entry: Entry) =>
  [
    sayAction(entry.action),
    entry.feature,
    entry.segment,
    entry.experiment,
    entry.draftId?.slice(0, 8),
    sayRest(entry),
  ]
    .filter(Boolean)
    .join(' ');

export const featuresOf = (entry: AuditEntry) =>
  entry.feature ? [entry.feature] : (entry.changes ?? []).map(({ feature }) => feature);

export const auditPath = (project: string, query: [string, string][] = []) =>
  `/admin/projects/${encodeURIComponent(project)}/audit?${new URLSearchParams(query)}`;

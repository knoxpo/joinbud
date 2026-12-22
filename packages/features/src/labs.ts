import {
  accepts,
  type FeatureDefinition,
  type FeatureManifest,
  type FeatureMap,
} from './definitions.js';
import type { FeatureScope, PreferenceResult } from './engine.js';
import { type Decision, mayPrefer, preferable } from './evaluator.js';
import { FeaturesError, type JsonValue, own } from './json.js';

/** A feature a user may try, as a Labs page shows it. */
export interface LabsFeature {
  /** Feature key. */
  readonly key: string;
  /** Name to show. */
  readonly label: string;
  /** Explanation to show. */
  readonly description?: string;
  /** Link to release notes. */
  readonly releaseNotesUrl?: string;
  /** Link for feedback. */
  readonly feedbackUrl?: string;
  /** Value that opts in. */
  readonly optIn: JsonValue;
  /** Value that opts out. */
  readonly optOut: JsonValue;
  /** The user's stored choice, or undefined. It may differ from what is in effect. */
  readonly preference: JsonValue | undefined;
  /** What is in effect. Show the feature as unavailable when `available` is false. */
  readonly decision: Decision;
  /** Whether the opted-in value is available and in effect. */
  readonly active: boolean;
  /** Whether the user may change the choice now. */
  readonly editable: boolean;
}

const choice = (definition: FeatureDefinition, name: 'optInVariant' | 'optOutVariant') =>
  definition.kind === 'boolean' ? name === 'optInVariant' : (definition.labs?.[name] as string);

/**
 * List the features the scope's user may try, plus those with a stored choice that no longer
 * applies, so that a page can say so. Graduated and server-only features are never listed.
 * @typeParam D - Feature definitions.
 * @param scope - Scope of the user.
 * @returns Entries in definition order.
 */
export function listLabs<D extends FeatureMap>(scope: FeatureScope<D>): readonly LabsFeature[] {
  const list: LabsFeature[] = [];
  for (const [key, definition] of Object.entries<FeatureDefinition>(scope.manifest.features)) {
    const { labs, visibility } = definition;
    if (!labs || labs.graduated || !visibility || visibility === 'server-only') continue;
    const preference = own(scope.preferences, key);
    const editable = mayPrefer(definition, scope.context);
    if (!editable && preference === undefined) continue;
    const decision = scope.lookup(key);
    const optIn = choice(definition, 'optInVariant');
    const { label, description, releaseNotesUrl, feedbackUrl } = labs;
    list.push({
      key,
      label,
      description,
      releaseNotesUrl,
      feedbackUrl,
      optIn,
      optOut: choice(definition, 'optOutVariant'),
      preference,
      decision,
      active: decision.available && decision.value === optIn,
      editable,
    });
  }
  return list;
}

/** Stored preferences by feature key. */
export interface Preferences {
  readonly [key: string]: JsonValue;
}

/**
 * Drop stored choices that can never apply again: features that were removed or graduated, and
 * values that are no longer offered. Choices a policy suppresses for now are kept.
 * @param manifest - Current definitions.
 * @param preferences - Stored preferences.
 * @returns The preferences worth keeping.
 */
export function prunePreferences(manifest: FeatureManifest, preferences: Preferences): Preferences {
  return Object.fromEntries(
    Object.entries(preferences).filter(([key, value]) => {
      const definition = own(manifest.features, key);
      return (
        definition?.authority?.user &&
        !definition.labs?.graduated &&
        accepts(definition, value) &&
        preferable(definition, value)
      );
    }),
  );
}

/**
 * Combine the choices of an anonymous visitor with the account they signed in to. The account
 * wins. Call it only when the same person signed in, never for two accounts or tenants.
 * @param manifest - Current definitions.
 * @param anonymous - Choices made before signing in.
 * @param account - Choices stored with the account.
 * @returns Pruned preferences for the account.
 */
export function mergePreferences(
  manifest: FeatureManifest,
  anonymous: Preferences,
  account: Preferences,
): Preferences {
  return {
    ...prunePreferences(manifest, anonymous),
    ...prunePreferences(manifest, account),
  };
}

interface Saves {
  /** Whose preferences these are, and since which replacement by the host. */
  owner: string;
  /** Settles when the saves requested so far have ended. */
  last: Promise<unknown>;
  pending: number;
  /** Preferences as last stored. */
  stored: Preferences;
  /** Latest call for each feature. */
  readonly latest: Map<string, object>;
}
const saving = new WeakMap<object, Saves>();

type ChoiceScope = Pick<
  FeatureScope,
  'context' | 'preferences' | 'replacements' | 'setPreference' | 'replacePreferences'
>;
const ownerOf = (scope: ChoiceScope, replacements = scope.replacements) => {
  const { subjectId, anonymousId, tenantId } = scope.context;
  return JSON.stringify([replacements, subjectId, anonymousId, tenantId]);
};
const replace = (preferences: Preferences, key: string, value: JsonValue | undefined) => {
  const { [key]: _old, ...rest } = preferences;
  return value === undefined ? rest : { ...rest, [key]: value };
};

/**
 * Apply a choice at once and store it. If storing fails, the scope returns to the choice that
 * was last stored, and the failure is thrown. Saves of one scope never overlap, and each
 * contains only its own choice and those already stored.
 *
 * When the host replaces the preferences or the user of the scope, choices still waiting for
 * their save are not stored, and their calls throw `superseded`. A save that has started cannot
 * be recalled: `save` must store for the user it was created for, not for the current one.
 * @param scope - Scope of the user.
 * @param key - Feature key.
 * @param value - Chosen value, or undefined to clear the choice.
 * @param save - Stores all preferences. The server must authenticate the user itself.
 * @returns Whether the choice was accepted, and why not.
 * @throws {@link FeaturesError} with code `superseded`, or whatever `save` threw.
 */
export async function choosePreference(
  scope: ChoiceScope,
  key: string,
  value: JsonValue | undefined,
  save: (preferences: Preferences) => Promise<void>,
): Promise<PreferenceResult> {
  const known = saving.get(scope);
  const owner = ownerOf(scope);
  const saves: Saves =
    known?.pending && known.owner === owner
      ? known
      : {
          owner,
          last: known?.last ?? Promise.resolve(),
          pending: 0,
          stored: scope.preferences,
          latest: new Map(),
        };
  // Before the choice takes effect, because listeners may make further choices at once.
  saving.set(scope, saves);
  saves.pending++;
  try {
    const result = scope.setPreference(key, value);
    if (!result.ok) return result;
    const call = {};
    saves.latest.set(key, call);
    const current = () => ownerOf(scope) === saves.owner;
    const turn = saves.last.then(async () => {
      if (!current())
        throw new FeaturesError('superseded', 'The preferences were replaced before the save');
      const next = replace(saves.stored, key, value);
      await save(next);
      saves.stored = next;
    });
    saves.last = turn.catch(() => {});
    try {
      await turn;
    } catch (error) {
      // Neither a later choice for the same feature nor new preferences are this call's to undo.
      if (current() && saves.latest.get(key) === call) {
        const { owner } = saves;
        try {
          const before = replace(scope.preferences, key, own(saves.stored, key));
          saves.owner = ownerOf(scope, scope.replacements + 1);
          // Not setPreference, which refuses a choice that is suppressed at the moment.
          scope.replacePreferences(before);
        } catch {
          // The scope is gone. What the caller has to know is that saving failed.
          saves.owner = owner;
        }
      }
      throw error;
    }
    return result;
  } finally {
    saves.pending--;
  }
}

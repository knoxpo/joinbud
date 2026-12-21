/**
 * Ahead-of-time (AOT) compilation settings and the receipt entries a build records for them.
 * See ADR-23: JIT is the run-time path every package already has; AOT replaces part of it with
 * precompiled definitions, and anything the compiler cannot prove stays on JIT per unit.
 */

/** A part of the framework that can be compiled ahead of time. */
export type AotArea = 'router' | 'di' | 'components' | 'forms';

/** Every AOT area, in the order ADR-23 rolls them out. */
export const aotAreaNames: readonly AotArea[] = ['router', 'di', 'components', 'forms'];

/**
 * Which areas a production build compiles ahead of time: `true` (the default) for all of them,
 * `false` for none, or an object that turns single areas off or on. An area left out of the
 * object keeps the default, so `{ forms: false }` compiles everything except forms.
 */
export type AotOption = boolean | Partial<Record<AotArea, boolean>>;

/**
 * Version of the precompiled definitions a compiler emits. A runtime that does not recognize
 * the version uses its JIT path instead, so a mismatched compiler and runtime still work.
 */
export const aotFormat = 1;

/** How one unit, such as a route tree or a provider list, was built. */
export interface AotUnit {
  /** The area the unit belongs to. */
  area: AotArea;
  /** Package-relative module and local declaration, for example `src/routes.ts#appRoutes`. */
  unit: string;
  /** `aot` when the build ships a precompiled definition, `jit` when the runtime builds it. */
  mode: 'aot' | 'jit';
  /** {@link aotFormat} of the precompiled definition. */
  format: number;
  /** Why the unit stayed on JIT; `null` for an AOT unit. */
  reason: string | null;
}

/** The `aot` entry of `joinbud/compiler-report.json`. */
export interface AotReport {
  /** {@link aotFormat} of this compiler. */
  format: number;
  /** Which areas this build compiled ahead of time. */
  areas: Record<AotArea, boolean>;
  /** Every unit an enabled area found, sorted by area and then unit. */
  units: AotUnit[];
}

/**
 * Resolve the `aot` plugin option into one switch per area.
 *
 * @param option - The option as the application wrote it.
 * @throws When the option names an unknown area or a value that is not a boolean.
 */
export function aotAreas(option: AotOption = true): Record<AotArea, boolean> {
  if (typeof option === 'boolean')
    return Object.fromEntries(aotAreaNames.map((area) => [area, option])) as Record<
      AotArea,
      boolean
    >;
  if (option === null || typeof option !== 'object')
    throw new TypeError('The aot option must be a boolean or an object of areas');
  for (const [area, value] of Object.entries(option)) {
    if (!aotAreaNames.includes(area as AotArea))
      throw new TypeError(`Unknown aot area "${area}"; expected ${aotAreaNames.join(', ')}`);
    if (value !== undefined && typeof value !== 'boolean')
      throw new TypeError(`The aot area "${area}" must be true or false`);
  }
  return Object.fromEntries(aotAreaNames.map((area) => [area, option[area] ?? true])) as Record<
    AotArea,
    boolean
  >;
}

/**
 * Build the `aot` entry of the compiler report. Units of a disabled area are dropped.
 *
 * @param option - The `aot` plugin option.
 * @param units - The units the enabled areas found.
 */
export function aotReport(
  option: AotOption | undefined,
  units: readonly AotUnit[] = [],
): AotReport {
  const areas = aotAreas(option);
  return {
    format: aotFormat,
    areas,
    units: units
      .filter((unit) => areas[unit.area])
      .sort(
        (a, b) =>
          aotAreaNames.indexOf(a.area) - aotAreaNames.indexOf(b.area) ||
          a.unit.localeCompare(b.unit, 'en'),
      ),
  };
}

const routeTableLine = /^export const routeTable = .*$/m;

/**
 * Replace the `routeTable` export of a generated `.joinbud/routes.ts` with `undefined`, so the
 * router validates every route at run time (JIT). Used when the router area is off and in dev.
 *
 * @param code - The text of `.joinbud/routes.ts`.
 * @returns The span to replace and its JIT text, or `undefined` when the module has no table.
 */
export function routeTableJit(
  code: string,
): { start: number; end: number; text: string } | undefined {
  const found = routeTableLine.exec(code);
  if (!found) return undefined;
  return {
    start: found.index,
    end: found.index + found[0].length,
    text: 'export const routeTable = undefined;',
  };
}

/**
 * Report units for the routes the compiler emitted in `routeTable`.
 *
 * @param ids - Route IDs from the route generation.
 */
export function routeUnits(ids: readonly string[]): AotUnit[] {
  return ids.map((id) => ({
    area: 'router',
    unit: id,
    mode: 'aot',
    format: aotFormat,
    reason: null,
  }));
}

/**
 * Report units for the form shapes a transform found (`CompilerTransform.forms`).
 *
 * @param units - The units of every transformed module.
 */
export function formUnits(
  units: Iterable<readonly { unit: string; mode: 'aot' | 'jit'; reason: string | null }[]>,
): AotUnit[] {
  return [...units].flat().map(({ unit, mode, reason }) => ({
    area: 'forms',
    unit,
    mode,
    format: aotFormat,
    reason,
  }));
}

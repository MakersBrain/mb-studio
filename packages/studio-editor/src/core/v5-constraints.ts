// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Element constraints between v5 and the model (story E3-15). A v5 file's editor state lists constraints of four kinds
 * (`inside-media`, `aspect`, `min-size` and `zone`), which the SDK's element repeats as `preserveAspect` and `zone`;
 * v6 keeps the two with behaviour (decision W8): `preserveAspect`, and `zone`, which names a zone of the element's page.
 *
 * - **Reading** (`readConstraints`) gives `preserveAspect: true` for an `aspect` entry and the first `zone` entry's
 *   value as the zone, as the editor has read them (`elementZone`, `core/geometry/zones.ts`), left out when the page
 *   has no such zone, where the editor placed the element relative to the page. An element whose file held a list,
 *   empty or not, keeps `constraints`, possibly empty, so that the SDK's element is written as before.
 * - **The carry.** The list as the file held it is the exact form of the editor state's `constraints`
 *   (`V5ElementCarry.exact`), with the model's constraints as read: `inside-media` and `min-size` ride there, and the
 *   writer writes the list while the element holds the constraints it was read as.
 * - **Writing** (`v4Constraints`) gives that list, and once the constraints change, the list with only what changed
 *   changed: the `aspect` entries go when `preserveAspect` is cleared and one is appended when it is set, and the zone
 *   entries are replaced by one for the new zone, as the inspector changed them before E3-15. The other kinds stay.
 */
import type { Constraint, ElementConstraints } from '../model/model.js';
import type { ExactForm } from './v5-carry.js';
import { sameValue } from './same-value.js';

/** The exact form of the editor state's `constraints`: the list as the file held it, with the model's as read. */
export type ConstraintsForm = ExactForm<ElementConstraints | undefined, Constraint[]>;

/** The zone the editor read from a v4 list: the first zone entry's value as text, undefined when empty. */
export function v4Zone(list: readonly Constraint[] | undefined): string | undefined {
  const zone = String(list?.find((item) => item.kind === 'zone')?.value ?? '');
  return zone || undefined;
}

/**
 * The model's constraints of a v4 list, with the zones of the element's page, and the exact form that keeps the list:
 * undefined for an element without a list.
 */
export function readConstraints(
  list: readonly Constraint[] | undefined,
  zones: ReadonlySet<string>,
): { constraints?: ElementConstraints; form?: ConstraintsForm } {
  if (!list) return {};
  const zone = v4Zone(list);
  const constraints: ElementConstraints = {
    ...(list.some((item) => item.kind === 'aspect') ? { preserveAspect: true } : {}),
    ...(zone !== undefined && zones.has(zone) ? { zone } : {}),
  };
  const written = v4Constraints(constraints, undefined);
  return {
    constraints,
    ...(sameValue(written, list)
      ? {}
      : { form: { value: structuredClone(constraints), exact: structuredClone([...list]) } }),
  };
}

/** The v4 list of the model's `constraints`, from the list the file held (`form`) while it has one. */
export function v4Constraints(
  constraints: ElementConstraints | undefined,
  form: ConstraintsForm | undefined,
): Constraint[] | undefined {
  if (form && sameValue(form.value, constraints)) return structuredClone(form.exact);
  if (!constraints) return undefined;
  const read = form?.value ?? {};
  let list: Constraint[] = form ? structuredClone(form.exact) : [];
  const aspect = constraints.preserveAspect === true;
  if (!form || aspect !== (read.preserveAspect === true)) {
    list = list.filter((item) => item.kind !== 'aspect');
    if (aspect) list.push({ kind: 'aspect' });
  }
  if (!form || constraints.zone !== read.zone) {
    list = list.filter((item) => item.kind !== 'zone');
    if (constraints.zone !== undefined) list.push({ kind: 'zone', value: constraints.zone });
  }
  return list;
}

/** The SDK element's `constraints` of a v4 list, as the v5 writer has written it; null without a list. */
export function sdkConstraints(
  list: readonly Constraint[] | undefined,
  contained: boolean,
): { preserveAspect: boolean; zone: string | null } | null {
  return list || contained
    ? {
        preserveAspect: contained || (list?.some((item) => item.kind === 'aspect') ?? false),
        zone: v4Zone(list) ?? null,
      }
    : null;
}

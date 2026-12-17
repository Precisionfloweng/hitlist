// Equipment on/off for one project (Rules → Equipment on/off). A parent unit is the first part of a unit's
// BuildingStart Full Path (a top-level unit is its own parent); turning it OFF leaves it and everything under it out of
// the checklist, % complete, AI Tools and emails. Deficiencies stay. Same sum as worker hitlist/engine.active_only.
// Client-safe: the on/off page uses it for its preview.

type UnitLike = { name: string; path: string; required: number; required_filled: number; optional: number;
  optional_filled: number; weighted_pct?: number; area?: string | null };
type TypeLike<U> = { key: string; name: string; units: U[]; summary: Record<string, unknown> };

export const topOf = (u: { path?: string | null; name?: string | null }) =>
  String(u.path || u.name || "").trim().split("/")[0].trim();

export function summarize(units: UnitLike[]) {
  const req = units.reduce((n, u) => n + u.required, 0);
  const filled = units.reduce((n, u) => n + u.required_filled, 0);
  const complete = units.filter((u) => u.required === u.required_filled).length;
  return {
    units: units.length, units_complete: complete, required_fields: req, required_filled: filled,
    missing_required: req - filled,
    missing_optional: units.reduce((n, u) => n + (u.optional - u.optional_filled), 0),
    fields_pct: req ? Math.round((1000 * filled) / req) / 10 : 100,
    units_pct: units.length ? Math.round((1000 * complete) / units.length) / 10 : 100,
  };
}

/** The results without the OFF parents and everything under them, every summary counted again. */
export function activeOnly<U extends UnitLike, T extends TypeLike<U>, R extends { types: T[]; summary: unknown }>(
  results: R, off: Set<string>): R {
  if (!off.size) return results;
  const types: T[] = [];
  for (const t of results.types) {
    const units = t.units.filter((u) => !off.has(topOf(u)));
    if (!units.length) continue;
    const summary: Record<string, unknown> = { ...summarize(units) };
    if (units.some((u) => u.weighted_pct !== undefined && u.weighted_pct !== null)) {
      summary.weighted_pct = Math.round(10 * units.reduce((n, u) => n + (u.weighted_pct ?? 100), 0) / units.length) / 10;
    }
    types.push({ ...t, units, summary });
  }
  return { ...results, types, summary: summarize(types.flatMap((t) => t.units)) };
}

export type ParentRow = { path: string; type: string; typeKey: string; area: string; under: number;
  underText: string; pct: number; done: boolean };

/** A unit's % (its weighted % when its type has item weights, else required fields filled); null = nothing required. */
export const unitPctOf = (u: { required: number; required_filled: number; weighted_pct?: number | null }): number | null =>
  u.weighted_pct !== undefined && u.weighted_pct !== null ? u.weighted_pct : u.required ? (100 * u.required_filled) / u.required : null;
const unitPct = (u: UnitLike) => unitPctOf(u) ?? 100;

/** One row per parent unit: its type and area, what sits under it, and how far along the whole group is. */
export function parentRows(types: TypeLike<UnitLike>[]): ParentRow[] {
  const groups = new Map<string, { own?: { type: TypeLike<UnitLike>; unit: UnitLike }; kids: { type: string; unit: UnitLike }[] }>();
  for (const t of types) for (const u of t.units) {
    const top = topOf(u);
    if (!top) continue;
    const g = groups.get(top) ?? { kids: [] };
    const isTop = !String(u.path || "").includes("/");
    if (isTop && !g.own) g.own = { type: t, unit: u };
    else g.kids.push({ type: t.name, unit: u });
    groups.set(top, g);
  }
  return [...groups.entries()].map(([path, g]) => {
    const all = [...(g.own ? [g.own.unit] : []), ...g.kids.map((k) => k.unit)];
    const byType = new Map<string, number>();
    for (const k of g.kids) byType.set(k.type, (byType.get(k.type) ?? 0) + 1);
    const pct = all.length ? all.reduce((n, u) => n + unitPct(u), 0) / all.length : 100;
    return {
      path, type: g.own?.type.name ?? "Other equipment", typeKey: g.own?.type.key ?? "other",
      area: String(g.own?.unit.area ?? g.kids[0]?.unit.area ?? "") || "",
      under: g.kids.length,
      underText: [...byType.entries()].map(([t, n]) => { const name = t.replace(/\s*\(sub-item\)/i, "");
        return `${n} ${n === 1 ? name.replace(/(?<!s)s$/, "") : name}`; }).join(", "),
      pct, done: all.every((u) => u.required === u.required_filled) && pct >= 99.95,
    };
  });
}

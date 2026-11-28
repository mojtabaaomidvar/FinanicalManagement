/** Display-only abbreviation. Never changes the stored member name. */
export function memberFirstName(name: string): string {
  return name.trim().split(/\s+/u)[0] ?? "";
}

/** Stable ID colours; resolve collisions within the visible family. */
export function memberHues(ids: string[], minimumSeparation = 0): Map<string, number> {
  const hues = new Map<string, number>(), used = new Set<number>();
  const unique = [...new Set(ids)].sort();
  const separation = Math.min(minimumSeparation, Math.floor(180 / unique.length));
  for (const id of unique) {
    let hash = 2166136261;
    for (const letter of id) hash = Math.imul(hash ^ letter.charCodeAt(0), 16777619);
    let hue = (hash >>> 0) % 360;
    while (used.size < 360 && (used.has(hue) || [...used].some(value => {
      const distance = Math.abs(value - hue);
      return Math.min(distance, 360 - distance) < separation;
    }))) hue = (hue + 137) % 360;
    hues.set(id, hue); used.add(hue);
  }
  return hues;
}

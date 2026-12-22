import { ICON_ROWS } from "./icons-data";

/** Studio's line icons (date, time, place, dress code…): drawn in any colour or foil, at any size. */

export type IconKey = (typeof ICON_ROWS)[number]["key"];

export interface Icon {
  key: IconKey;
  name: { en: string; ar: string };
  /** Outlines on a 24 × 24 grid, without paint. */
  markup: string;
}

interface Row {
  key: IconKey;
  en: string;
  ar: string;
  words: string;
  d: string;
}

const ROWS: readonly Row[] = ICON_ROWS;

export const ICON_GRID = 24;
export const ICON_KEYS = ROWS.map((r) => r.key) as [IconKey, ...IconKey[]];

export const ICONS: ReadonlyMap<IconKey, Icon> = new Map(ROWS.map((r) => [r.key, { key: r.key, name: { en: r.en, ar: r.ar }, markup: r.d }]));

/** Find icons by name or a related word, in either language ("date", "الموقع", "no children"…). */
export function searchIcons(query: string): Icon[] {
  const q = query.trim().toLowerCase();
  return ROWS.filter((r) => !q || `${r.en} ${r.key} ${r.words}`.toLowerCase().includes(q) || r.ar.includes(q)).map((r) => ICONS.get(r.key)!);
}

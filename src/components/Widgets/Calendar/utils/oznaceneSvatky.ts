// Klíče označených svátků v namedayPreferences.markedDates. Označení platí každý rok.
// Nový klíč je '0000-MM-DD'. Starší verze ukládaly 'YYYY-MM-DD' o den dřív (místní
// půlnoc převedená na UTC), proto se k nim při čtení den přičte. Stejné pravidlo má
// denSvatku ve functions/src/daySummary.ts.

/** Den svátku MM-DD, ať je klíč starý, nebo nový. */
export function denSvatku(klic: string): string {
  if (klic.startsWith('0000-')) return klic.slice(5);
  const d = new Date(`${klic}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return '';
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(5, 10);
}

/** Klíč k uložení z místního data. */
export function klicSvatku(datum: Date): string {
  const mesic = String(datum.getMonth() + 1).padStart(2, '0');
  const den = String(datum.getDate()).padStart(2, '0');
  return `0000-${mesic}-${den}`;
}

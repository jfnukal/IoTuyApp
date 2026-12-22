// src/components/Widgets/SchoolSchedule/holidayMode.ts
// Prázdninový režim rozvrhu — přes rozvrh se zobrazí sváteční nápis.
// Zobrazuje se, DOKUD je aktuální datum PŘED tímto dnem.
// Nastaveno ~týden před začátkem školy, ať zbyde čas načíst nové rozvrhy.
//
// RUČNĚ VYPNUTO 11. 8. 2026 (datum posunuto do minulosti) → rozvrh se zobrazuje.
// Pro PŘÍŠTÍ prázdniny nastav datum na den, kdy zase začíná škola (např. '2027-08-25').

// Kratší prázdniny a státní svátky řeší `volnoVeSkole` níž samy.

import { DateTime } from 'luxon';
import { getPublicHoliday, isPublicHoliday } from 'holidays-cs';

export const SUMMER_BREAK_UNTIL = new Date('2026-08-11T00:00:00');

export const isSummerBreak = (): boolean => new Date() < SUMMER_BREAK_UNTIL;

// Prázdniny podle MŠMT (organizace školního roku 2026/2027), `od` i `do` včetně.
// Každý rok doplnit další řádky. Chybějí JARNÍ prázdniny — ty má každý okres
// jindy, stačí přidat řádek { od, do, nazev: 'Jarní prázdniny' }.
const PRAZDNINY: { od: string; do: string; nazev: string }[] = [
  { od: '2026-10-29', do: '2026-10-30', nazev: 'Podzimní prázdniny' },
  { od: '2026-12-23', do: '2027-01-03', nazev: 'Vánoční prázdniny' },
  { od: '2027-01-29', do: '2027-01-29', nazev: 'Pololetní prázdniny' },
  { od: '2027-03-25', do: '2027-03-25', nazev: 'Velikonoční prázdniny' },
  { od: '2027-07-01', do: '2027-08-31', nazev: 'Letní prázdniny' },
];

/** Proč se ten den (RRRR-MM-DD) neučí — text k zobrazení, nebo null, když se učí. */
export const volnoVeSkole = (datum: string): string | null => {
  const prazdniny = PRAZDNINY.find((p) => datum >= p.od && datum <= p.do);
  if (prazdniny) {
    if (prazdniny.od === prazdniny.do) return prazdniny.nazev;
    const [, mesic, den] = prazdniny.do.split('-').map(Number);
    return `${prazdniny.nazev} do ${den}. ${mesic}.`;
  }
  const den = DateTime.fromISO(datum);
  return isPublicHoliday(den) ? `Státní svátek: ${getPublicHoliday(den)}` : null;
};

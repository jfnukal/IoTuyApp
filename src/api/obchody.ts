// src/api/obchody.ts
//
// KTERÝ OBCHOD SE UKÁŽE U POLOŽKY                              (21. 12. 2026)
//
// Čistá logika bez Firebase, zkouší se nasucho (`npm run test:hlidane`).
// `priceMatching.ts` (1:1 s Family-Dashboard) řadí jen podle ceny a při stejné
// ceně nechá náhodné pořadí z databáze — Okurky Znojmia za 27,90 měl Albert
// i Billa a na seznamu svítila Billa, kam rodina nechodí. Tady se výsledek
// hledání dorovná podle toho, kam se chodí a co si člověk u položky vybral.
//
// ⚠️ Soubor se kopíruje i do Cloud Functions (`functions/kopiruj-sdilene.mjs`)
// → smí importovat jen další čisté soubory z `src/api`.
import type { PriceResult } from './priceMatching';

/** `rad` = při stejné ceně vyhraje, `ne` = tam nechodíme. Chybí = běžně. */
export type StavObchodu = 'rad' | 'ne';
export type StavyObchodu = Partial<Record<string, StavObchodu>>;

const stejna = (a: number, b: number) => Math.abs(a - b) < 0.006;

/**
 * Pořadí nabídek pro obrazovku (první = cenovka):
 *   1) obchod ručně vybraný u položky, má-li ji teď v akci
 *   2) obchody, kam se chodí; „nechodíme" až úplně nakonec (vidět zůstanou)
 *   3) platné teď před těmi, co teprve začnou
 *   4) cena, při shodě „raději", pak abeceda — nikdy náhoda
 */
export const seradObchody = (
  nabidky: PriceResult[],
  stavy: StavyObchodu,
  vybrany?: string | null
): PriceResult[] =>
  [...nabidky].sort((a, b) => {
    const podle = (f: (r: PriceResult) => boolean) => Number(f(b)) - Number(f(a));
    return (
      podle((r) => r.store === vybrany) ||
      podle((r) => stavy[r.store] !== 'ne') ||
      podle((r) => !r.isFuture) ||
      (stejna(a.priceNum, b.priceNum) ? 0 : a.priceNum - b.priceNum) ||
      podle((r) => stavy[r.store] === 'rad') ||
      a.store.localeCompare(b.store)
    );
  });

/** Nabídky, se kterými má smysl počítat (doporučení obchodu, hlídané věci):
 *  vybraný obchod, když ho položka má, jinak všechny, kam se chodí. */
export const jenKamChodime = (
  nabidky: PriceResult[],
  stavy: StavyObchodu,
  vybrany?: string | null,
  /** Koupí se tam, i když to v akci není → jinde se s položkou nepočítá. */
  iBezAkce = false
): PriceResult[] => {
  const zVybraneho = vybrany ? nabidky.filter((r) => r.store === vybrany) : [];
  if (vybrany && iBezAkce) return zVybraneho;
  return zVybraneho.length > 0 ? zVybraneho : nabidky.filter((r) => stavy[r.store] !== 'ne');
};

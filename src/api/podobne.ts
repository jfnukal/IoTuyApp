// src/api/podobne.ts
//
// CO JEŠTĚ ŘÍCT V DETAILU CENY                                 (21. 12. 2026)
// Čistá logika bez Firebase (`npm run test:hlidane`):
//   • `obchodyBezLetaku` — kterému obchodu teď v appce chybí platný leták
//     (starý skončil, nový ještě nepřišel). Bez toho „jinde to není" lže.
//   • `podobneJinde` — něco podobného v obchodech, které hledanou věc nemají
//     („okurky efko" má jen Billa → Okurky Machland v Penny).
import { detectCategory, tokenize } from './productDictionary';
import { jeJinyVyrobek, jeProslaAkce, type PriceDeal, type PriceResult } from './priceMatching';
import { naVysledek, OBCHODY_S_CENAMI } from './letakMatching';

/* Leták má 170–460 nabídek. Pár kusů, co z něj zbylo (opravená platnost,
   druhá půlka dávky), ještě není leták. */
const NEJMIN_NABIDEK = 20;

export const obchodyBezLetaku = (nabidky: PriceDeal[], dnes: string): string[] => {
  const pocty = new Map<string, number>();
  for (const d of nabidky) {
    if (jeProslaAkce(d, dnes) || (d.validFrom && d.validFrom > dnes)) continue;
    pocty.set(d.store, (pocty.get(d.store) ?? 0) + 1);
  }
  return OBCHODY_S_CENAMI.filter((o) => (pocty.get(o) ?? 0) < NEJMIN_NABIDEK);
};

const kmen = (w: string): string => {
  const k = w.replace(/[aeiouy]+$/, '');
  return k.length >= 3 ? k : w;
};
/** 1 = totéž slovo, 0,9 = jen jinak ohnuté („okurky" × „okurka"). */
const shoda = (w: string, kde: string[]): number =>
  kde.includes(w) ? 1 : w.length >= 4 && kde.some((x) => x.length >= 4 && kmen(x) === kmen(w)) ? 0.9 : 0;

const NEJVIC_PODOBNYCH = 4;

/**
 * @param nalezene  co už hledání našlo — ty obchody se vynechají
 * @param vynechat  obchody, kam se nechodí
 */
export const podobneJinde = (
  text: string,
  nalezene: PriceResult[],
  nabidky: PriceDeal[],
  vynechat: string[],
  dnes: string
): PriceResult[] => {
  const dotaz = tokenize(text);
  const nazevNalezu = tokenize(nalezene[0]?.productName ?? '');
  // O čem to je: první slovo nalezeného výrobku, jinak co člověk napsal první.
  const hlava = nazevNalezu[0] ?? dotaz[0];
  if (!hlava) return [];
  const druh = detectCategory(text) ?? detectCategory(nalezene[0]?.productName ?? '');
  const vzor = [...new Set([...dotaz, ...nazevNalezu])];
  const pryc = new Set([...vynechat, ...nalezene.map((r) => r.store)]);

  const kandidati = nabidky.flatMap((d) => {
    if (pryc.has(d.store) || jeProslaAkce(d, dnes)) return [];
    // „Anglický rohlík" a „Anglická slanina" začínají stejně, ale jsou o něčem jiném.
    if (druh && d.category && d.category !== druh) return [];
    const nazev = tokenize(d.productName);
    /* Totéž MUSÍ být na začátku názvu: „Okurky Machland" ano, „Cibulky Efko"
       (sedí jen značka) ani „Salát s okurkou" ne. */
    if (shoda(hlava, nazev.slice(0, 1)) === 0) return [];
    if (jeJinyVyrobek([text, nalezene[0]?.productName ?? ''], d.productName)) return [];
    const body = vzor.reduce((s, w) => s + shoda(w, nazev), 0);
    return [{ d, body, teprve: !!d.validFrom && d.validFrom > dnes }];
  });
  kandidati.sort(
    (a, b) => Number(a.teprve) - Number(b.teprve) || b.body - a.body || a.d.price - b.d.price
  );

  const obchody = new Set<string>();
  return kandidati
    .filter(({ d }) => !obchody.has(d.store) && obchody.add(d.store))
    .slice(0, NEJVIC_PODOBNYCH)
    .map(({ d }) => naVysledek(d, dnes));
};

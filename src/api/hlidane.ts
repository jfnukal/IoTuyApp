// src/api/hlidane.ts
//
// HLÍDANÉ POLOŽKY — „řekni mi, až to bude v letáku"            (21. 12. 2026)
//
// Čistá logika bez Firebase (`npm run test:hlidane`). Běží na dvou místech:
//   • v appce  — pruh a okno s hvězdičkou u nákupního seznamu,
//   • na serveru — upozornění na telefon po nové dávce letáků
//     (`functions/src/hlidaneLetaky.ts`, kopie přes `kopiruj-sdilene.mjs`).
// Smí proto importovat jen další čisté soubory z `src/api`.
import { normalizeText, relatedTerms, tokenize } from './productDictionary';
import { hledejVNabidkach, type PriceDeal, type PriceResult } from './priceMatching';
import { jenKamChodime, seradObchody, type StavyObchodu } from './obchody';

export interface HlidanaPolozka {
  id: string;
  text: string;
  /** ID člena rodiny — tomu chodí upozornění na telefon. */
  pridal: string;
  pridalEmoji: string;
  pridano: number;
  /** Nabídky, u kterých už člověk řekl „přidat" nebo „teď ne". Tytéž se
   *  podruhé nenabízejí; nový leták má nový klíč, a ozve se tedy znovu. */
  odbyto?: string[];
}

export interface NaucenyNazev {
  alias: string;
  canonical: string;
}

export interface StavHlidane {
  polozka: HlidanaPolozka;
  /** Všechno, co teď v letácích je (nejvýhodnější první). */
  nabidky: PriceResult[];
  /** Z toho to, na co se ještě neodpovědělo. */
  nove: PriceResult[];
}

export const klicNabidky = (r: PriceResult): string =>
  `${r.store}|${r.productName ?? ''}|${r.validFrom ?? ''}`;

/* „máslo 250g", „2x máslo", „olej 1l" — množství v letácích není, jako povinné
   slovo by tedy nesedělo nikdy. Procenta zůstávají: „mléko 1,5%" popisují. */
const MNOZSTVI =
  /(^|\s)(\d+\s*x\s*)?\d+([.,]\d+)?\s*(x|ks|kus[yů]?|kg|dkg|g|ml|cl|dl|l)(?=$|[\s,;])/gi;
const bezGramaze = (text: string): string => {
  const cisty = text.replace(MNOZSTVI, ' ').replace(/\s+/g, ' ').trim();
  return cisty.length >= 3 && tokenize(cisty).length > 0 ? cisty : text;
};

/** Naučené názvy pro položku: nejdřív pro celý název, pak pro jednotlivá slova.
 *  Ve víceslovné položce název jednoho slova NEPLATÍ SÁM: „káva jihlavanka" by
 *  s naučeným „káva → mletá káva" sedla na kteroukoli mletou. Když slovo jen
 *  upřesňuje, vynechá se (člověk už upřesnil sám); jiný název se do textu dosadí. */
export const kanonickeNazvy = (text: string, naucene: NaucenyNazev[]): string[] => {
  const nauceny = (h: string): string[] => {
    const a = naucene.find((x) => normalizeText(x.alias) === h);
    return a ? [normalizeText(a.canonical)] : [];
  };
  const cela = normalizeText(text);
  const slova = tokenize(bezGramaze(text));
  return [
    ...(cela.includes(' ') ? nauceny(cela) : []),
    ...slova.flatMap((h) =>
      nauceny(h).flatMap((nazev) => {
        if (slova.length === 1) return [nazev];
        if (tokenize(nazev).some((w) => stejneSlovo(w, h))) return [];
        return [slova.map((s) => (s === h ? nazev : s)).join(' ')];
      })
    ),
  ];
};

const kmen = (w: string): string => {
  const k = w.replace(/[aeiouy]+$/, '');
  return k.length >= 3 ? k : w;
};
const stejneSlovo = (a: string, b: string): boolean =>
  a === b || (a.length >= 4 && b.length >= 4 && kmen(a) === kmen(b));

/* PŘÍSNĚJI NEŽ CENOVKA. Cenovka smí ukázat „nejbližší, co máme" — člověk se na
   ni dívá a opraví ji. Tady ale appka sama volá „je to v letáku!", takže musí
   v názvu být VŠECHNA napsaná slova (nebo jejich naučený název). Bez toho by
   se na „okurky efko" ozvaly kterékoli okurky. První slovo navíc nesmí být
   jen přívlastek za předložkou: „sušenky BEZ cukru" nejsou cukr, „smetana DO
   kávy" není káva, „tuňák V oleji" není olej. */
const PREDLOZKY = new Set(['bez', 'do', 'na', 'pro', 's', 'se', 'v', 've', 'z', 'ze']);

const sediCele = (vyrazy: string[], nazev: string): boolean => {
  const slova = tokenize(`${nazev} ${nazev.replace(/-/g, ' ')}`); // „Coca-Cola" i „coca cola"
  const vsechna = normalizeText(nazev).split(/[^a-z0-9]+/);
  const zaPredlozkou = new Set(vsechna.filter((_, i) => PREDLOZKY.has(vsechna[i - 1])));
  const hlavni = slova.filter((s) => !zaPredlozkou.has(s));
  return vyrazy.some((v) => {
    const hledana = tokenize(v);
    return (
      hledana.length > 0 &&
      hledana.every((h, i) =>
        [h, ...relatedTerms(h)].some((x) =>
          (i === 0 ? hlavni : slova).some((s) => stejneSlovo(x, s))
        )
      )
    );
  });
};

export const nabidkyHlidane = (
  text: string,
  nabidky: PriceDeal[],
  naucene: NaucenyNazev[],
  stavy: StavyObchodu,
  dnes: string
): PriceResult[] => {
  const hledane = bezGramaze(text);
  const bezPomlcek = hledane.replace(/-/g, ' ');
  const nazvy = [
    ...(bezPomlcek !== hledane ? [bezPomlcek] : []),
    ...kanonickeNazvy(text, naucene),
  ];
  /* Dnešní letáky a příští letáky ZVLÁŠŤ. Hledání dává jednu nabídku na obchod
     a dnešní má přednost — příští leták Alberta by se tak ukázal, až začne
     platit, a upozornění po úterní dávce by ho nevidělo. */
  const teprve = (d: PriceDeal) => !!d.validFrom && d.validFrom > dnes;
  const najdi = (kde: PriceDeal[]) => hledejVNabidkach(hledane, kde, nazvy, dnes);
  const nalezene = [
    ...najdi(nabidky.filter((d) => !teprve(d))),
    ...najdi(nabidky.filter(teprve)),
  ].filter((r) => !r.jinyVyrobek && sediCele([hledane, ...nazvy], r.productName ?? ''));
  return seradObchody(jenKamChodime(nalezene, stavy), stavy);
};

export const stavHlidanych = (
  polozky: HlidanaPolozka[],
  nabidky: PriceDeal[],
  naucene: NaucenyNazev[],
  stavy: StavyObchodu,
  dnes: string
): StavHlidane[] =>
  polozky.map((polozka) => {
    const vse = nabidkyHlidane(polozka.text, nabidky, naucene, stavy, dnes);
    const odbyto = new Set(polozka.odbyto ?? []);
    return { polozka, nabidky: vse, nove: vse.filter((r) => !odbyto.has(klicNabidky(r))) };
  });

/** Napsaný text → jednotlivé věci. Jde vložit víc najednou, po řádcích nebo
 *  s čárkami; co už se hlídá, se podruhé nepřidá. */
export const rozeberHlidane = (napsano: string, uzJsou: string[]): string[] => {
  const mam = new Set(uzJsou.map(normalizeText));
  return napsano
    .split(/[\n;]+|,(?!\d)/)
    .map((t) => t.replace(/^[\s•*–-]+/, '').replace(/\s+/g, ' ').trim().slice(0, 100))
    .filter((t) => {
      const n = normalizeText(t);
      if (n.length < 3 || mam.has(n)) return false;
      mam.add(n);
      return true;
    });
};

const den = (d: string): string => {
  const [, m, dd] = d.split('-');
  return `${Number(dd)}. ${Number(m)}.`;
};
/** „do 24. 12." u běžící akce, „od 23. 12." u té, která teprve začne. */
export const kdyPlatiText = (r: PriceResult): string =>
  r.isFuture && r.validFrom ? `od ${den(r.validFrom)}` : r.validUntil ? `do ${den(r.validUntil)}` : '';

// src/api/letakMatching.ts
//
// FOTKA Z LETÁKU → POLOŽKA NÁKUPNÍHO SEZNAMU               (30. 11. 2026)
//
// Čistá logika bez Firebase, bez Gemini a bez obrazovky — jde proto zkoušet
// nasucho (`npm run test:letak`). Čtení fotky sedí v `AI/services/cteniLetaku.ts`,
// okno v `Widgets/ShoppingList/FotoLetaku.tsx`.
//
// Co tu je:
//   1) `normalizujOdpoved`  — odpověď Gemini je cizí text, ničemu se nevěří,
//   2) `poznejObchod`       — který obchod to je (podle cen v letácích + fotky),
//   3) `porovnejLetak`      — je tentýž výrobek někde v akci levněji?
//
// ⚠️ SCHVÁLNĚ NE v `priceMatching.ts`: ten je 1:1 s Family-Dashboard. Navíc se
// tu hledá PŘÍSNĚJI. Běžná cenovka smí k „jogurt" nabídnout kterýkoli jogurt;
// tady ale appka tvrdí „jinde je TOHLE levnější" — a to musí být tentýž výrobek.

import { normalizeText, tokenize } from './productDictionary';
import {
  cenaCesky,
  jeJinyVyrobek,
  jeProslaAkce,
  type PriceDeal,
  type PriceResult,
} from './priceMatching';

/** Obchody, ze kterých máme ceny (kupi.cz přes scraper). */
export const OBCHODY_S_CENAMI = ['Albert', 'Billa', 'Kaufland', 'Lidl', 'Penny'] as const;
/** Další, ze kterých může být leták na papíře — ceny k nim ale nemáme. */
export const OBCHODY_DALSI = ['Tesco', 'Globus', 'COOP', 'Makro', 'Rossmann', 'dm', 'Teta'] as const;
export const VSECHNY_OBCHODY: string[] = [...OBCHODY_S_CENAMI, ...OBCHODY_DALSI];

export type Jistota = 'vysoka' | 'stredni' | 'nizka';

export interface VyrobekZFotky {
  nazev: string;
  znacka: string | null;
  baleni: string | null;
  cena: number | null;
  puvodniCena: number | null;
  /** „s kartou", „při koupi 2 ks"… */
  podminka: string | null;
  /** Ten, na který se fotilo (uprostřed). Vždycky právě jeden a první. */
  hlavni: boolean;
  /** Cena nesedí s původní cenou a procentem slevy — nejspíš přečtená špatně. */
  cenaNejista: boolean;
}

export interface PrectenaFotka {
  obchodNaFotce: { obchod: string; jistota: Jistota } | null;
  od: string | null;
  do: string | null;
  vyrobky: VyrobekZFotky[];
}

/** Levnější nabídka jinde, na kterou si člověk položku přepnul. */
export interface VybranaNabidka {
  obchod: string;
  nazev: string;
  cena: number;
  od: string | null;
  do: string | null;
}

/** Co se uloží k položce seznamu (Firestore — proto null, nikdy undefined). */
export interface LetakInfo {
  obchod: string | null;
  nazev: string;
  znacka: string | null;
  baleni: string | null;
  cena: number | null;
  puvodniCena: number | null;
  podminka: string | null;
  od: string | null;
  do: string | null;
  /** Den, kdy se leták vyfotil — když na fotce není vidět platnost. */
  precteno?: string | null;
  /** Přepnuto na levnější obchod. Údaje z letáku zůstávají — jde to vrátit
   *  a po konci té akce se položka vrátí na leták sama (`platnaVolba`). */
  vybrano?: VybranaNabidka | null;
}

/* ══ 1) ODPOVĚĎ GEMINI ═══════════════════════════════════════════════════ */

const jeObjekt = (x: unknown): x is Record<string, unknown> =>
  typeof x === 'object' && x !== null && !Array.isArray(x);

const text = (x: unknown, max: number): string | null => {
  if (typeof x !== 'string') return null;
  const t = x.replace(/\s+/g, ' ').trim().slice(0, max).trim();
  return t.length > 0 && !/^(null|undefined|-|–|neuvedeno)$/i.test(t) ? t : null;
};

/** 12.9 / "12,90" / "12,90 Kč" / "12,-" → číslo; nesmysl → null. */
export const cislo = (x: unknown): number | null => {
  const n =
    typeof x === 'number'
      ? x
      : typeof x === 'string'
        ? Number(x.replace(/\s/g, '').replace(/kč$/i, '').replace(',', '.').replace(/\.?[-–]+$/, '') || NaN)
        : NaN;
  return Number.isFinite(n) && n > 0 && n < 100000 ? Math.round(n * 100) / 100 : null;
};

const OBCHOD_VZORY: ReadonlyArray<readonly [RegExp, string]> = [
  [/kaufland/, 'Kaufland'],
  [/lidl/, 'Lidl'],
  [/albert/, 'Albert'],
  [/penny/, 'Penny'],
  [/billa/, 'Billa'],
  [/tesco/, 'Tesco'],
  [/globus/, 'Globus'],
  [/\bcoop\b|jednota/, 'COOP'],
  [/makro/, 'Makro'],
  [/rossmann/, 'Rossmann'],
  [/^dm\b/, 'dm'],
  [/\bteta\b/, 'Teta'],
];

export const obchodZTextu = (x: unknown): string | null => {
  const t = text(x, 60);
  if (!t) return null;
  const n = normalizeText(t);
  return OBCHOD_VZORY.find(([vzor]) => vzor.test(n))?.[1] ?? null;
};

const dva = (n: number): string => String(n).padStart(2, '0');

/**
 * „2. 12." / „8. 12. 2026" → „2026-12-08". Letáky rok často neuvádějí; bere se
 * ten, ve kterém je den k dnešku NEJBLÍŽ (stejně jako scraper, FD 0f85c9dc),
 * jinak by leták „30. 12. – 5. 1." po Novém roce skočil o rok vedle.
 */
export const denZTextu = (x: unknown, dnes: string): string | null => {
  const t = text(x, 40);
  if (!t) return null;
  const iso = t.match(/(\d{4})-(\d{2})-(\d{2})/);
  const cz = t.match(/(\d{1,2})\.\s*(\d{1,2})\.?\s*(\d{4})?/);
  const den = iso ? Number(iso[3]) : cz ? Number(cz[1]) : 0;
  const mesic = iso ? Number(iso[2]) : cz ? Number(cz[2]) : 0;
  const rokNaFotce = iso ? Number(iso[1]) : cz?.[3] ? Number(cz[3]) : null;
  if (mesic < 1 || mesic > 12 || den < 1 || den > 31) return null;

  const ted = Date.parse(`${dnes}T00:00:00Z`);
  const letos = Number(dnes.slice(0, 4));
  const roky = rokNaFotce ? [rokNaFotce] : [letos - 1, letos, letos + 1];
  let nej: { d: string; vzd: number } | null = null;
  for (const rok of roky) {
    const ms = Date.UTC(rok, mesic - 1, den);
    if (new Date(ms).getUTCDate() !== den) continue; // 31. 2. apod.
    const vzd = Math.abs(ms - ted);
    if (!nej || vzd < nej.vzd) nej = { d: `${rok}-${dva(mesic)}-${dva(den)}`, vzd };
  }
  // Leták nikdy není o víc než pár měsíců jinde — to je špatně přečtené datum.
  return nej && nej.vzd < 120 * 24 * 3600 * 1000 ? nej.d : null;
};

/** Sedí cena s původní cenou a procentem slevy? Bez obojího se nic netvrdí. */
const cenaNesedi = (cena: number | null, puvodni: number | null, sleva: number | null): boolean => {
  if (cena === null || puvodni === null) return false;
  if (puvodni <= cena) return true;
  if (sleva === null) return false;
  return Math.abs((1 - cena / puvodni) * 100 - sleva) > 2;
};

const MAX_VYROBKU = 20;

/** Přečte odpověď Gemini. Nic použitelného → null. */
export const normalizujOdpoved = (surova: unknown, dnes: string): PrectenaFotka | null => {
  if (!jeObjekt(surova)) return null;

  const vyrobky: VyrobekZFotky[] = [];
  for (const v of Array.isArray(surova.vyrobky) ? surova.vyrobky.slice(0, MAX_VYROBKU) : []) {
    if (!jeObjekt(v)) continue;
    const nazev = text(v.nazev, 80);
    if (!nazev || nazev.length < 3) continue;
    const cena = cislo(v.cena);
    if (vyrobky.some((x) => normalizeText(x.nazev) === normalizeText(nazev) && x.cena === cena)) continue;
    const puvodniCena = cislo(v.puvodniCena);
    vyrobky.push({
      nazev,
      znacka: text(v.znacka, 40),
      baleni: text(v.baleni, 30),
      cena,
      puvodniCena,
      podminka: text(v.podminka, 60),
      hlavni: v.hlavni === true,
      cenaNejista: cenaNesedi(cena, puvodniCena, cislo(v.slevaProcent)),
    });
  }
  if (vyrobky.length === 0) return null;

  // Právě jeden hlavní: první označený, jinak první s cenou, jinak první.
  let hlavni = vyrobky.findIndex((v) => v.hlavni);
  if (hlavni < 0) hlavni = vyrobky.findIndex((v) => v.cena !== null);
  if (hlavni < 0) hlavni = 0;
  vyrobky.forEach((v, i) => { v.hlavni = i === hlavni; });
  vyrobky.unshift(...vyrobky.splice(hlavni, 1));

  const platnost = jeObjekt(surova.platnost) ? surova.platnost : {};
  let od = denZTextu(platnost.od, dnes);
  const konec = denZTextu(platnost.do, dnes);
  if (od && konec && od > konec) od = null; // radši nic než nesmysl

  const o = jeObjekt(surova.obchod) ? surova.obchod : {};
  const obchod = obchodZTextu(o.nazev);
  const jistota: Jistota =
    o.jistota === 'vysoka' || o.jistota === 'stredni' ? o.jistota : 'nizka';

  return { obchodNaFotce: obchod ? { obchod, jistota } : null, od, do: konec, vyrobky };
};

/* ══ 2) POROVNÁNÍ NÁZVŮ ══════════════════════════════════════════════════ */

const VYPLN = new Set(['ruzne', 'druhy', 'druh', 'prichute', 'vybrane', 'vice', 'variant', 'varianty']);
const MNOZSTVI = /^\d+([.,]\d+)?(g|kg|ml|cl|dl|l|ks|%)$/;

/** Slova, která popisují výrobek (bez gramáže a výplně, bez opakování). */
export const slovaVyrobku = (nazev: string): string[] => [
  ...new Set(
    tokenize(nazev.replace(/k-classic/gi, 'kclassic').replace(/[&+–-]/g, ' ')).filter((w) => !VYPLN.has(w) && !MNOZSTVI.test(w))
  ),
];

/* Totéž pro nabídku, zapamatované: porovnává se vždy celá databáze (přes tři
   tisíce názvů) a rozebírat je znovu při každém ťuknutí na tabletu je znát. */
const slovaNabidek = new WeakMap<PriceDeal, string[]>();
const slovaNabidky = (d: PriceDeal): string[] => {
  let s = slovaNabidek.get(d);
  if (!s) slovaNabidek.set(d, (s = slovaVyrobku(d.productName)));
  return s;
};

const kmen = (w: string): string => {
  const k = w.replace(/[aeiouy]+$/, '');
  return k.length >= 3 ? k : w;
};
/** Totéž slovo, jen jinak ohnuté („mletá/mleté"). Bez synonym — „hladká"
 *  a „polohrubá" mouka jsou v synonymech sourozenci, ale nejsou totéž. */
const stejneSlovo = (a: string, b: string): boolean =>
  a === b || (a.length >= 4 && b.length >= 4 && kmen(a) === kmen(b));
const je = (w: string, kde: string[]): boolean => kde.some((x) => stejneSlovo(w, x));

const slovaFotky = (nazev: string, znacka: string | null): string[] => {
  const s = slovaVyrobku(nazev);
  for (const z of znacka ? slovaVyrobku(znacka) : []) if (!je(z, s)) s.push(z);
  return s;
};

/** 0–1, jak moc se názvy kryjí (společná slova / všechna slova). */
const prekryv = (a: string[], b: string[]): number => {
  const spolecna = a.filter((w) => je(w, b)).length;
  const vsech = a.length + b.length - spolecna;
  return vsech === 0 ? 0 : spolecna / vsech;
};

const maZnacku = (znacka: string | null, slova: string[]): boolean =>
  !znacka || slovaVyrobku(znacka).every((z) => je(z, slova));

/* Značky obchodů. U zboží BEZ značky na letáku („Anglická slanina") smí mít
   nabídka jen tohle navíc. Cokoli jiného je už jiný výrobek — změřeno na 3 435
   živých nabídkách: s jediným povoleným slovem navíc byla „levnější" Becherovka
   Lemond, Fernet Citrus, whisky Honey i croissant s náplní. */
const ZNACKY_OBCHODU = new Set([
  'albert', 'excellent', 'nature', 's', "nature's", 'promise', 'menu', 'inspirace',
  'billa', 'bonvia', 'clever', 'kaufland', 'kclassic', 'favourites', 'purland',
  'karlova', 'koruna', 'reznikuv', 'talir', 'naturalia', 'boni', 'penny', 'clina',
  'lidl', 'tastino', 'maribel', 'pilos', 'pikok', 'milbona', 'alesto', 'dulano',
]);

/**
 * Je nabídka TENTÝŽ výrobek? Slova se musí krýt úplně (na pořadí nezáleží);
 * navíc smí být jen značka obchodu u zboží, které na letáku značku nemá.
 */
export const jeTotez = (
  nazev: string, znacka: string | null, nabidka: string,
  a: string[] = slovaFotky(nazev, znacka), b: string[] = slovaVyrobku(nabidka)
): boolean => {
  if (a.length === 0 || b.length === 0) return false;
  if (!a.every((w) => je(w, b))) return false;
  if (!b.every((w) => je(w, a) || (!znacka && ZNACKY_OBCHODU.has(w)))) return false;
  return !jeJinyVyrobek([nazev], nabidka);
};

const prekryvajiSe = (
  aOd: string | null, aDo: string | null, bOd: string | null, bDo: string | null
): boolean => !(aDo && bOd && bOd > aDo) && !(bDo && aOd && aOd > bDo);

const stejnaCena = (a: number, b: number): boolean => Math.abs(a - b) < 0.006;

/**
 * PROTĚJŠEK = tatáž nabídka z téhož letáku v naší databázi: stejný obchod, cena
 * na haléř, překrývající se platnost, dost podobný název. kupi.cz totiž výrobek
 * pojmenovává po svém („High protein pudding Olma" × „Dezert pudink High protein
 * Olma") — a podle jejich názvu se pak najde i u ostatních obchodů.
 */
export const najdiProtejsek = (
  l: Pick<LetakInfo, 'nazev' | 'znacka' | 'cena' | 'od' | 'do' | 'obchod'>,
  nabidky: PriceDeal[]
): PriceDeal | null => {
  if (!l.obchod || l.cena === null) return null;
  const a = slovaFotky(l.nazev, l.znacka);
  let nej: { d: PriceDeal; p: number } | null = null;
  for (const d of nabidky) {
    if (d.store !== l.obchod || !stejnaCena(d.price, l.cena)) continue;
    if (!prekryvajiSe(l.od, l.do, d.validFrom, d.validUntil)) continue;
    const b = slovaNabidky(d);
    if (!maZnacku(l.znacka, b)) continue;
    const p = prekryv(a, b);
    if (p >= 0.4 && (!nej || p > nej.p)) nej = { d, p };
  }
  return nej?.d ?? null;
};

/* ══ 3) KTERÝ JE TO OBCHOD ═══════════════════════════════════════════════
   Na výřezu z letáku logo většinou není (Jarkova fotka 30. 11.: jen červený
   pruh). Známe ale ceny z letáků — a na fotce bývá víc výrobků najednou.
   Jogurt Müller Mix měly 2.–8. 12. za 12,90 Albert I Penny; teprve pudink Olma
   vedle (Penny 16,90 × Albert 19,90) řekl, že je to Penny. Hlasují proto
   VŠECHNY výrobky na fotce a logo/vzhled od Gemini jen přidá hlas. */

export interface TipObchodu {
  obchod: string | null;
  /** true = jasné; false = jen nejpravděpodobnější, má se zkontrolovat. */
  jiste: boolean;
  duvod: string;
}

const HLAS_FOTKY: Record<Jistota, number> = { vysoka: 2, stredni: 1, nizka: 0.4 };

export const poznejObchod = (
  f: PrectenaFotka,
  nabidky: PriceDeal[],
  /** Obchod z předchozí fotky téhož prohlížení (bez platnosti nebo se stejnou). */
  minule: string | null = null
): TipObchodu => {
  const body = new Map<string, number>();
  const sedi = new Map<string, number>();
  const pricti = (o: string, b: number) => body.set(o, (body.get(o) ?? 0) + b);

  const vTermin = nabidky.filter((d) => prekryvajiSe(f.od, f.do, d.validFrom, d.validUntil));
  for (const v of f.vyrobky) {
    const a = slovaFotky(v.nazev, v.znacka);
    const poObchodech = new Map<string, { cenaSedi: boolean; presnyTermin: boolean; jinaCena: boolean }>();
    for (const d of vTermin) {
      const b = slovaNabidky(d);
      if (!maZnacku(v.znacka, b) || prekryv(a, b) < 0.5) continue;
      const presny = f.od !== null && f.do !== null && d.validFrom === f.od && d.validUntil === f.do;
      const s = poObchodech.get(d.store) ?? { cenaSedi: false, presnyTermin: false, jinaCena: false };
      if (v.cena !== null && stejnaCena(d.price, v.cena)) {
        s.cenaSedi = true;
        s.presnyTermin = s.presnyTermin || presny;
      } else if (v.cena !== null && presny && jeTotez(v.nazev, v.znacka, d.productName, a, b)) {
        s.jinaCena = true;
      } else if (v.cena === null) {
        s.presnyTermin = s.presnyTermin || presny;
      }
      poObchodech.set(d.store, s);
    }
    for (const [o, s] of poObchodech) {
      if (s.cenaSedi) {
        pricti(o, s.presnyTermin ? 1 : 0.5);
        sedi.set(o, (sedi.get(o) ?? 0) + 1);
      } else if (s.jinaCena) pricti(o, -0.5);
      else if (v.cena === null && s.presnyTermin) pricti(o, 0.3);
    }
  }

  const n = f.obchodNaFotce;
  if (n) pricti(n.obchod, HLAS_FOTKY[n.jistota]);
  if (minule) pricti(minule, 0.8);

  const poradi = [...body].sort((x, y) => y[1] - x[1]);
  const [prvni, druhy] = poradi;
  const nahrava = prvni ? prvni[1] - Math.max(0, druhy?.[1] ?? 0) : 0;
  // Nula bodů nebo přesná remíza = radši se zeptat než hádat.
  if (!prvni || prvni[1] < 0.4 || nahrava < 0.25) {
    return { obchod: null, jiste: false, duvod: 'Obchod jsem nepoznal — ťukni, odkud leták je.' };
  }
  const kolik = sedi.get(prvni[0]) ?? 0;
  const jiste = prvni[1] >= 1 && nahrava >= 0.8;
  const duvody: string[] = [];
  if (kolik > 0) duvody.push(`podle cen z letáků (sedí ${kolik} ${kolik === 1 ? 'výrobek' : kolik < 5 ? 'výrobky' : 'výrobků'})`);
  if (n?.obchod === prvni[0]) duvody.push(n.jistota === 'vysoka' ? 'podle loga' : 'podle vzhledu');
  if (duvody.length === 0 && minule === prvni[0]) duvody.push('podle předchozí fotky');
  return {
    obchod: prvni[0],
    jiste,
    duvod: `${jiste ? 'Poznal jsem:' : 'Tipuji:'} ${prvni[0]}, ${duvody.join(' a ') || 'podle letáků'}. Není to ono? Ťukni na správný.`,
  };
};

/* ══ 4) JE TO NĚKDE LEVNĚJŠÍ? ════════════════════════════════════════════ */

const denMesic = (d: string): string => `${Number(d.slice(8, 10))}. ${Number(d.slice(5, 7))}.`;
export const platnostTextem = (od: string | null, konec: string | null): string | null => {
  if (od && konec) return `${denMesic(od)} – ${denMesic(konec)}`;
  if (konec) return `do ${denMesic(konec)}`;
  if (od) return `od ${denMesic(od)}`;
  return null;
};

/** Leták platí zpravidla týden. Bez data konce by cena z fotky na seznamu
 *  visela napořád, proto se bere týden od začátku nebo od vyfocení. */
export const konecLetaku = (l: Pick<LetakInfo, 'od' | 'do' | 'precteno'>): string | null => {
  if (l.do !== null) return l.do;
  const zacatek = l.od ?? l.precteno;
  if (!zacatek) return null;
  const d = new Date(`${zacatek}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 6);
  return d.toISOString().slice(0, 10);
};

/** Leták z fotky už skončil (a ani přepnutá nabídka neběží) → položka se chová
 *  jako ručně napsaná. */
export const jeProslyLetak = (
  l: Pick<LetakInfo, 'od' | 'do' | 'precteno' | 'vybrano'>,
  dnes: string
): boolean => {
  const konec = konecLetaku(l);
  return konec !== null && konec < dnes && !platnaVolba(l, dnes);
};

/** Obchod, na který je položka přepnutá — dokud jeho akce neskončí. */
export const platnaVolba = (
  l: Pick<LetakInfo, 'vybrano'>,
  dnes: string
): VybranaNabidka | null =>
  l.vybrano && !(l.vybrano.do !== null && l.vybrano.do < dnes) ? l.vybrano : null;

export const volbaZNabidky = (r: PriceResult): VybranaNabidka => ({
  obchod: r.store,
  nazev: r.productName ?? '',
  cena: r.priceNum,
  od: r.validFrom ?? null,
  do: r.validUntil ?? null,
});

export const jeVybrana = (v: VybranaNabidka | null | undefined, r: PriceResult): boolean =>
  !!v && v.obchod === r.store && stejnaCena(v.cena, r.priceNum) && v.do === (r.validUntil ?? null);

export type PodobnaNabidka = PriceResult & {
  /** Název sedí, ale cena je moc nízká — nejspíš menší balení. */
  asiJineBaleni?: boolean;
};

export interface Porovnani {
  /** Tentýž výrobek v akci za míň než na letáku, od nejlevnějšího. */
  levnejsi: PriceResult[];
  /** Tentýž výrobek jinde, ale stejně drahý nebo dražší. */
  ostatni: PriceResult[];
  /** Něco podobného — NENÍ to tvrzení, jen k nahlédnutí. */
  podobne: PodobnaNabidka[];
  /** Jak téhle nabídce říká kupi.cz (pro naučení názvu). */
  nazevVLetacich: string | null;
  /** Platnost téže nabídky na kupi.cz — když datum na fotce není vidět. */
  platnostVLetacich: { od: string | null; do: string | null } | null;
}

export const naVysledek = (d: PriceDeal, dnes: string): PriceResult => ({
  store: d.store,
  price: cenaCesky(d.price),
  priceNum: d.price,
  productName: d.productName,
  productUrl: d.productUrl || undefined,
  unit: d.unit || undefined,
  pricePerUnit: d.pricePerUnit || undefined,
  validFrom: d.validFrom || undefined,
  validUntil: d.validUntil || undefined,
  validityText: d.validityText || undefined,
  isFuture: d.validFrom ? d.validFrom > dnes : false,
});

const MAX_PODOBNYCH = 4;

/* kupi.cz (scraper) NEUVÁDÍ velikost balení — u všech 3 435 nabídek chybí.
   „Vejce M" za 74,90 a za 24,90 jsou 30 a 10 kusů, ne sleva. Když je cena pod
   polovinou letákové, appka proto netvrdí „levněji", jen to ukáže. */
const PODEZRELE_LEVNE = 0.55;

/**
 * @param dalsiNazvy  naučené názvy rodiny pro CELOU položku (ne po slovech)
 */
export const porovnejLetak = (
  l: LetakInfo,
  vsechnyNabidky: PriceDeal[],
  dalsiNazvy: string[],
  dnes: string
): Porovnani => {
  const nabidky = vsechnyNabidky.filter((d) => !jeProslaAkce(d, dnes));
  const protejsek = najdiProtejsek(l, nabidky);

  /* Pod čím se hledá: název z letáku, název téže nabídky na kupi.cz a naučené
     názvy. Druhé dva jsou celé názvy výrobků (značka je uvnitř), a tak nesmí
     mít nabídka navíc nic — proto se sám název předá i jako značka. */
  const nazvy: Array<[string, string | null]> = [[l.nazev, l.znacka]];
  if (protejsek) nazvy.push([protejsek.productName, protejsek.productName]);
  for (const n of dalsiNazvy) if (slovaVyrobku(n).length >= 2) nazvy.push([n, n]);
  const rozebrane = nazvy.map(([n, z]) => ({ n, z, slova: slovaFotky(n, z) }));
  const totez = (d: PriceDeal) =>
    rozebrane.some((x) => jeTotez(x.n, x.z, d.productName, x.slova, slovaNabidky(d)));

  const a = slovaFotky(l.nazev, l.znacka);
  const stejne: PriceDeal[] = [];
  const skoro: Array<{ d: PriceDeal; p: number; baleni?: boolean }> = [];
  for (const d of nabidky) {
    const jeTo = d === protejsek || totez(d);
    if (jeTo) {
      // Táž nabídka, kterou má člověk v ruce — ta není „jinde".
      if (d.store === l.obchod && prekryvajiSe(l.od, l.do, d.validFrom, d.validUntil)) continue;
      if (l.cena !== null && d.price < l.cena * PODEZRELE_LEVNE) skoro.push({ d, p: 1, baleni: true });
      else stejne.push(d);
      continue;
    }
    const b = slovaNabidky(d);
    const p = prekryv(a, b);
    if (p >= 0.4 && je(b[0] ?? '', a) && !jeJinyVyrobek([l.nazev], d.productName)) skoro.push({ d, p });
  }

  // Na obchod a termín jedna nabídka, ta nejlevnější.
  const nejPodleTerminu = new Map<string, PriceDeal>();
  for (const d of stejne) {
    const k = `${d.store}|${d.validFrom}|${d.validUntil}`;
    const ma = nejPodleTerminu.get(k);
    if (!ma || d.price < ma.price) nejPodleTerminu.set(k, d);
  }
  const serazene = [...nejPodleTerminu.values()]
    .sort((x, y) => x.price - y.price || (x.validFrom ?? '').localeCompare(y.validFrom ?? ''))
    .map((d) => naVysledek(d, dnes));
  const jeLevnejsi = (r: PriceResult) => l.cena !== null && r.priceNum < l.cena - 0.006;

  const videne = new Set<string>();
  const podobne = skoro
    .sort((x, y) => y.p - x.p || x.d.price - y.d.price)
    .filter(({ d }) => {
      const k = `${d.store}|${normalizeText(d.productName)}`;
      if (videne.has(k)) return false;
      videne.add(k);
      return true;
    })
    .slice(0, MAX_PODOBNYCH)
    .map(({ d, baleni }) => ({ ...naVysledek(d, dnes), ...(baleni ? { asiJineBaleni: true } : {}) }));

  return {
    levnejsi: serazene.filter(jeLevnejsi),
    ostatni: serazene.filter((r) => !jeLevnejsi(r)),
    podobne,
    nazevVLetacich: protejsek?.productName ?? null,
    platnostVLetacich: protejsek ? { od: protejsek.validFrom, do: protejsek.validUntil } : null,
  };
};

/** Nabídka z fotky ve tvaru běžné nabídky (cenovka, doporučení obchodu). */
export const letakJakoNabidka = (l: LetakInfo, dnes: string): PriceResult | null =>
  l.obchod && l.cena !== null && !jeProslyLetak({ ...l, vybrano: null }, dnes)
    ? {
        store: l.obchod,
        price: cenaCesky(l.cena),
        priceNum: l.cena,
        productName: l.nazev,
        validFrom: l.od ?? undefined,
        validUntil: l.do ?? undefined,
        validityText: platnostTextem(l.od, l.do) ?? undefined,
        isFuture: l.od !== null && l.od > dnes,
      }
    : null;

/**
 * Má se název naučit? Jen víceslovný a jen když opravdu říká něco jiného.
 * Jednoslovný alias platí pro KAŽDOU položku s tím slovem („jogurt" by navždy
 * znamenal jogurt Müller) — přesně takhle vznikal odpad typu „bez → maso".
 */
export const stojiZaNauceni = (napsano: string, vLetacich: string): boolean => {
  const a = slovaVyrobku(napsano);
  const b = slovaVyrobku(vLetacich);
  if (a.length < 2 || b.length < 2) return false;
  return !(a.length === b.length && a.every((w) => je(w, b)));
};

/** Přepsaný název: oprava přečteného („Miller" → „Müller"), nebo úplně jiné
 *  pojmenování („jogurt pro Johanku")? */
export const jeOprava = (napsano: string, precteno: string): boolean =>
  prekryv(slovaVyrobku(napsano), slovaVyrobku(precteno)) >= 0.5;

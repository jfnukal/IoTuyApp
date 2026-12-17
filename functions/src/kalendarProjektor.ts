// /functions/src/kalendarProjektor.ts
// Dnešek a dva další dny z rodinného kalendáře pro aplikaci Fuki Kino v projektoru.
//
// Projektor nemá Google přihlášení, proto se prokazuje vlastním klíčem v hlavičce
// Authorization (stejně jako netlify/functions/teplota.js). Repo je veřejné, je tu jen
// otisk klíče SHA-256. Nový klíč = nový otisk.
//
// Funkce jen čte. Ven jde den, svátek, čas a název. Nikdy osobní události (type
// 'personal'), popisy, přílohy, ID ani kdo událost založil: na plátno vidí i návštěva.
import { onRequest } from 'firebase-functions/v2/https';
import * as admin from 'firebase-admin';
import { createHash, timingSafeEqual } from 'crypto';
import { getNameDay } from 'namedays-cs';

const OTISK_KLICE = '843b914cef8f7813a272e88085b4e919364145e874f6b50bc2bb8c941c3665f2';
const DNU = 3;
const PAMET_MS = 10 * 60 * 1000;
const DEN_MS = 86_400_000;

interface Opakovani {
  frequency?: string;
  interval?: number;
  daysOfWeek?: number[]; // 0 = neděle
  dayOfMonth?: number;
  endType?: string;
  endDate?: string;
  endCount?: number;
  exceptions?: string[];
}
export interface Udalost {
  title?: unknown;
  date?: unknown;
  endDate?: unknown;
  time?: unknown;
  isAllDay?: boolean;
  type?: string;
  recurring?: Opakovani | null;
}
export interface Den {
  datum: string;
  svatek: string[];
  udalosti: Array<{ cas: string; nazev: string }>;
}

// Dny se počítají jako čísla, takže do nich nemluví pásmo ani změna času.
const cislo = (d: string): number => Math.round(Date.parse(`${d}T00:00:00Z`) / DEN_MS);
const text = (n: number): string => new Date(n * DEN_MS).toISOString().slice(0, 10);
const denTydne = (n: number): number => (n + 4) % 7; // 1. 1. 1970 byl čtvrtek
const delkaMesice = (r: number, m: number): number => new Date(Date.UTC(r, m, 0)).getUTCDate();
const datum = (v: unknown): string | null => {
  const m = typeof v === 'string' ? /^\d{4}-\d{2}-\d{2}/.exec(v) : null;
  return m && !Number.isNaN(Date.parse(m[0])) ? m[0] : null;
};

/** Začíná událost v tenhle den? Výjimky i konec opakování se vztahují ke dni začátku. */
function zacina(e: Udalost, den: string): boolean {
  const od = datum(e.date);
  if (!od || den < od) return false;
  const r = e.recurring;
  if (!r || !r.frequency) return den === od;
  if (Array.isArray(r.exceptions) && r.exceptions.some((x) => datum(x) === den)) return false;
  const konec = r.endType === 'date' ? datum(r.endDate) : null;
  if (konec && den > konec) return false;

  const krok = Math.max(1, Math.floor(Number(r.interval)) || 1);
  const a = cislo(od);
  const b = cislo(den);
  let poradi: number; // kolikátý výskyt to je, od nuly

  if (r.frequency === 'daily') {
    if ((b - a) % krok) return false;
    poradi = (b - a) / krok;
  } else if (r.frequency === 'monthly' || r.frequency === 'yearly') {
    const [r1, m1, d1] = od.split('-').map(Number);
    const [r2, m2, d2] = den.split('-').map(Number);
    const rocne = r.frequency === 'yearly';
    if (rocne && m1 !== m2) return false;
    const rozdil = rocne ? r2 - r1 : (r2 - r1) * 12 + m2 - m1;
    // Den, který v měsíci není (31., 29. 2.), připadne na poslední.
    const cil = (rocne ? 0 : Number(r.dayOfMonth)) || d1;
    if (rozdil % krok || d2 !== Math.min(cil, delkaMesice(r2, m2))) return false;
    poradi = rozdil / krok;
  } else {
    const tydnu = r.frequency === 'biweekly' ? Math.max(2, krok) : krok;
    const dny = Array.isArray(r.daysOfWeek) && r.daysOfWeek.length ? r.daysOfWeek : [denTydne(a)];
    const pondeli = (n: number): number => n - ((denTydne(n) + 6) % 7);
    const tyden = (pondeli(b) - pondeli(a)) / 7;
    if (tyden % tydnu || !dny.includes(denTydne(b))) return false;
    poradi = 0;
    if (r.endType === 'count') {
      for (let n = a; n < b; n++) {
        if (((pondeli(n) - pondeli(a)) / 7) % tydnu === 0 && dny.includes(denTydne(n))) poradi++;
      }
    }
  }
  return !(r.endType === 'count' && Number(r.endCount) > 0 && poradi >= Number(r.endCount));
}

/** Den, kdy začal výskyt, který v tenhle den trvá. Při překryvu ten nejnovější. */
export function zacatek(e: Udalost, den: string): string | null {
  const od = datum(e.date);
  if (!od || den < od) return null;
  const delka = Math.max(0, cislo(datum(e.endDate) ?? od) - cislo(od));
  if (!e.recurring?.frequency) return cislo(den) <= cislo(od) + delka ? od : null;
  // Zpátky po dnech, nejdál k začátku řady. Dlouhý výskyt se nezkracuje.
  for (let n = cislo(den); n >= Math.max(cislo(od), cislo(den) - delka); n--) {
    const zkus = text(n);
    if (zacina(e, zkus)) return zkus;
  }
  return null;
}

export const konaSe = (e: Udalost, den: string): boolean => zacatek(e, den) !== null;

export function sestavDny(udalosti: Udalost[], clenove: Array<{ name?: unknown; birthday?: unknown }>, dnes: string): Den[] {
  return Array.from({ length: DNU }, (_, i) => text(cislo(dnes) + i)).map((den) => {
    const dnesni = udalosti.filter((e) => e.type !== 'personal' && typeof e.title === 'string' && e.title.trim() && konaSe(e, den));
    const vysledek = dnesni.map((e) => {
      const m = !e.isAllDay && typeof e.time === 'string' ? /^(\d{1,2}):(\d{2})/.exec(e.time) : null;
      // Vícedenní má čas jen první den.
      const cas = m && zacatek(e, den) === den ? `${Number(m[1])}:${m[2]}` : '';
      return { cas, nazev: String(e.title).trim().slice(0, 120) };
    });
    for (const c of clenove) {
      const narozen = datum(c.birthday);
      const jmeno = typeof c.name === 'string' ? c.name.trim() : '';
      if (!narozen || !jmeno || narozen.slice(5) !== den.slice(5)) continue;
      // Rodina si narozeniny často zapíše i jako událost.
      if (dnesni.some((e) => e.type === 'birthday')) continue;
      vysledek.push({ cas: '', nazev: `Narozeniny: ${jmeno}` });
    }
    const minuty = (c: string): number => (c ? Number(c.split(':')[0]) * 60 + Number(c.split(':')[1]) : -1);
    vysledek.sort((x, y) => minuty(x.cas) - minuty(y.cas));
    return { datum: den, svatek: getNameDay(new Date(`${den}T12:00:00Z`)) || [], udalosti: vysledek.slice(0, 20) };
  });
}

export const spravnyKlic = (hlavicka: string, otisk = OTISK_KLICE): boolean => {
  const klic = /^Bearer\s+(\S+)$/i.exec(hlavicka)?.[1] || '';
  return timingSafeEqual(createHash('sha256').update(klic).digest(), Buffer.from(otisk, 'hex'));
};

const dnesVPraze = (ted: number): string => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Prague' }).format(ted);

let pamet: { den: string; do: number; dny: Den[] } | null = null;

export const kalendarProjektor = onRequest(
  // Adresa je veřejná, strop instancí je brzda proti zahlcení.
  { region: 'europe-west1', timeoutSeconds: 30, memory: '256MiB', maxInstances: 2 },
  async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (req.method !== 'GET') { res.status(405).json({ chyba: 'Jen GET' }); return; }
    if (!spravnyKlic(req.get('authorization') || '')) { res.status(401).json({ chyba: 'Neplatný klíč' }); return; }
    try {
      const ted = Date.now();
      const dnes = dnesVPraze(ted);
      if (!pamet || pamet.den !== dnes || pamet.do < ted) {
        const sbirka = admin.firestore().collection('calendarEvents');
        const [vOkne, opakovane, trvajici, clenove] = await Promise.all([
          sbirka.where('date', '>=', dnes).where('date', '<=', text(cislo(dnes) + DNU - 1)).get(),
          sbirka.where('recurring.frequency', '!=', null).get(),
          sbirka.where('endDate', '>=', dnes).get(),
          admin.firestore().collection('familyMembers').get(),
        ]);
        const podleId = new Map([...vOkne.docs, ...opakovane.docs, ...trvajici.docs].map((d) => [d.id, d.data() as Udalost]));
        pamet = { den: dnes, do: ted + PAMET_MS, dny: sestavDny([...podleId.values()], clenove.docs.map((d) => d.data()), dnes) };
      }
      res.status(200).json({ dny: pamet.dny });
    } catch (error) {
      console.error('Kalendář pro projektor:', error);
      res.status(503).json({ chyba: 'Kalendář teď není k dispozici' });
    }
  }
);

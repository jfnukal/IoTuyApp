// /functions/src/domaProjektor.ts
// Co je doma nového, pro obrazovku „Doma“ v aplikaci Fuki Kino v projektoru:
// poslední vzkazy, nákupní seznam a kdo je na řadě s myčkou.
//
// Stejný klíč a stejná pravidla jako kalendarProjektor: projektor nemá Google přihlášení,
// prokazuje se klíčem v hlavičce Authorization, v repu je jen jeho otisk. Funkce jen čte.
// Ven jdou jen texty, které rodina vidí na nástěnce, zkrácené. Žádná ID, e-maily ani
// kdo co koupil: na plátno vidí i návštěva.
import { onRequest } from 'firebase-functions/v2/https';
import * as admin from 'firebase-admin';
import { spravnyKlic } from './kalendarProjektor';

const PAMET_MS = 2 * 60 * 1000;
const VZKAZU = 5;
const POLOZEK = 12;

export interface Doma {
  vzkazy: Array<{ kdo: string; text: string; kdy: number }>;
  nakup: { zbyva: number; polozky: string[] };
  mycka: { naRade: string; naposledy: string; kdy: number } | null;
}

const kratky = (v: unknown, nejvys: number): string => {
  const t = typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '';
  return t.length > nejvys ? `${t.slice(0, nejvys - 1).trimEnd()}…` : t;
};
const cas = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.round(v) : 0);

/** Čistá funkce: z dokumentů databáze to, co smí na plátno. Nesmyslný záznam se přeskočí. */
export function sestavDoma(vzkazy: unknown[], nakup: unknown, mycka: unknown): Doma {
  const objekt = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {});
  // Stejně jako appka (platnePolozky ve firestoreService.ts): smazané ven, u dvojí podoby platí poslední.
  const smazane = objekt(objekt(nakup).smazane);
  const vsechny = (Array.isArray(objekt(nakup).items) ? (objekt(nakup).items as unknown[]) : []).map(objekt);
  const posledni = new Map(vsechny.map((p) => [p.id, p]));
  const polozky = vsechny
    .filter((p) => typeof p.id !== 'string' || (!(p.id in smazane) && posledni.get(p.id) === p))
    .filter((p) => p.completed !== true && kratky(p.text, 60))
    .sort((a, b) => cas(a.addedAt) - cas(b.addedAt));
  const m = objekt(mycka);
  return {
    vzkazy: vzkazy
      .map(objekt)
      .filter((v) => kratky(v.content, 200))
      .sort((a, b) => cas(b.timestamp) - cas(a.timestamp))
      .slice(0, VZKAZU)
      .map((v) => ({ kdo: kratky(v.author, 24), text: kratky(v.content, 200), kdy: cas(v.timestamp) })),
    nakup: { zbyva: polozky.length, polozky: polozky.slice(0, POLOZEK).map((p) => kratky(p.text, 60)) },
    mycka: kratky(m.nextPersonName, 24)
      ? { naRade: kratky(m.nextPersonName, 24), naposledy: kratky(m.lastCompletedByName, 24), kdy: cas(m.lastCompletedAt) }
      : null,
  };
}

let pamet: { do: number; doma: Doma } | null = null;

export const domaProjektor = onRequest(
  // Adresa je veřejná, strop instancí je brzda proti zahlcení.
  { region: 'europe-west1', timeoutSeconds: 30, memory: '256MiB', maxInstances: 2 },
  async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (req.method !== 'GET') { res.status(405).json({ chyba: 'Jen GET' }); return; }
    if (!spravnyKlic(req.get('authorization') || '')) { res.status(401).json({ chyba: 'Neplatný klíč' }); return; }
    try {
      const ted = Date.now();
      if (!pamet || pamet.do < ted) {
        const db = admin.firestore();
        const [vzkazy, nakup, mycka] = await Promise.all([
          db.collection('stickyNotes').orderBy('timestamp', 'desc').limit(20).get(),
          db.doc('allFamily/shoppingList').get(),
          db.doc('allFamily/dishwasher').get(),
        ]);
        pamet = { do: ted + PAMET_MS, doma: sestavDoma(vzkazy.docs.map((d) => d.data()), nakup.data(), mycka.data()) };
      }
      res.status(200).json(pamet.doma);
    } catch (error) {
      console.error('Doma pro projektor:', error);
      res.status(503).json({ chyba: 'Nástěnka teď není k dispozici' });
    }
  }
);

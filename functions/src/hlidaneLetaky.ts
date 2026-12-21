// functions/src/hlidaneLetaky.ts
//
// UPOZORNĚNÍ „HLÍDANÁ VĚC JE V LETÁKU"                         (21. 12. 2026)
//
// Po každé nové dávce letáků (změní se razítko `priceIndex/aktualni`) projde
// hlídané položky rodiny a tomu, kdo je přidal, pošle na telefon JEDNU zprávu
// se vším novým. Přidání na seznam potvrzuje člověk v appce (pruh u nákupního
// seznamu). Hledání je totéž jako v appce — `sdilene/` je kopie `src/api/`.

// firebase-functions v6+ má v kořeni API v2; staré `functions.region(...)` žije pod /v1.
import * as functions from 'firebase-functions/v1';
import * as admin from 'firebase-admin';
import {
  kdyPlatiText,
  klicNabidky,
  stavHlidanych,
  type HlidanaPolozka,
  type NaucenyNazev,
  type StavHlidane,
} from './sdilene/hlidane';
import { normalizeText } from './sdilene/productDictionary';
import type { PriceDeal } from './sdilene/priceMatching';
import type { StavyObchodu } from './sdilene/obchody';

/** Scraper posílá dávku na dvakrát — ozve se až ten zápis, po kterém je klid. */
const KLID_MS = 90 * 1000;
const MAX_V_TEXTU = 4;

export type Oznameno = Record<string, string[]>;

/** Co je nové a ještě se to neposlalo. Věci, které už na seznamu jsou, ne. */
export function vyberKOznameni(
  stavy: StavHlidane[],
  oznameno: Oznameno,
  naSeznamu: string[]
): StavHlidane[] {
  const jsou = new Set(naSeznamu.map(normalizeText));
  return stavy
    .filter((s) => !jsou.has(normalizeText(s.polozka.text)))
    .map((s) => {
      const uz = new Set(oznameno[s.polozka.id] ?? []);
      return { ...s, nove: s.nove.filter((r) => !uz.has(klicNabidky(r))) };
    })
    .filter((s) => s.nove.length > 0);
}

export function textZpravy(stavy: StavHlidane[]): { title: string; body: string } {
  const veta = (s: StavHlidane) => {
    const r = s.nove[0];
    return `${s.polozka.text} ${r.price} (${[r.store, kdyPlatiText(r)].filter(Boolean).join(', ')})`;
  };
  const zbyva = stavy.length - MAX_V_TEXTU;
  return {
    title: stavy.length === 1 ? '⭐ Hlídaná věc je v letáku' : '⭐ Hlídané věci jsou v letáku',
    body:
      stavy.slice(0, MAX_V_TEXTU).map(veta).join(' · ') +
      (zbyva > 0 ? ` · a další (${zbyva})` : '') +
      '. Přidat na seznam?',
  };
}

const dnesVPraze = (): string =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Prague' }).format(new Date());

export const hlidaneLetaky = functions
  .region('europe-west1')
  .runWith({ memory: '512MB', timeoutSeconds: 240 })
  .firestore.document('priceIndex/aktualni')
  .onWrite(async (zmena) => {
    const cas = zmena.after.updateTime;
    if (!zmena.after.exists || !cas) return null;

    const db = admin.firestore();
    const hlidane = ((await db.doc('allFamily/nakupHlidane').get()).data()?.polozky ??
      []) as HlidanaPolozka[];
    if (hlidane.length === 0) return null;

    await new Promise((ok) => setTimeout(ok, KLID_MS));
    const ted = await zmena.after.ref.get();
    if (!ted.updateTime?.isEqual(cas)) return null; // přišla další část, ozve se ona

    const dnes = dnesVPraze();
    const oznamenoRef = db.doc('priceIndex/hlidaneOznameno');
    const [platne, bezKonce, slovnik, obchody, seznam, oznamenoDoc] = await Promise.all([
      db.collection('priceDeals').where('validUntil', '>=', dnes).get(),
      db.collection('priceDeals').where('validUntil', '==', null).get(),
      db.collection('productAliases').get(),
      db.doc('allFamily/nakupObchody').get(),
      db.doc('allFamily/shoppingList').get(),
      oznamenoRef.get(),
    ]);
    const nabidky = [...platne.docs, ...bezKonce.docs].map((d) => d.data() as PriceDeal);
    const stavy = stavHlidanych(
      hlidane,
      nabidky,
      slovnik.docs.map((d) => d.data() as NaucenyNazev),
      (obchody.data()?.stavy ?? {}) as StavyObchodu,
      dnes
    );
    const naSeznamu = ((seznam.data()?.items ?? []) as Array<{ text: string; completed: boolean }>)
      .filter((i) => !i.completed)
      .map((i) => i.text);
    const nove = vyberKOznameni(
      stavy,
      (oznamenoDoc.data()?.polozky ?? {}) as Oznameno,
      naSeznamu
    );

    const podleClena = new Map<string, StavHlidane[]>();
    for (const s of nove) {
      podleClena.set(s.polozka.pridal, [...(podleClena.get(s.polozka.pridal) ?? []), s]);
    }
    let poslano = 0;
    for (const [clen, jeho] of podleClena) {
      try {
        const authUid = (await db.collection('familyMembers').doc(clen).get()).data()?.authUid;
        if (!authUid) continue;
        const nastaveni = await db.collection('userSettings').doc(authUid).get();
        const tokeny: string[] = nastaveni.data()?.fcmTokens ?? [];
        if (tokeny.length === 0) continue;
        // DATA-ONLY zpráva jako ostatní; stabilní messageId brání duplikátům
        const data = {
          type: 'hlidane_letaky',
          ...textZpravy(jeho),
          messageId: `hlidane-${clen}-${dnes}`,
          timestamp: Date.now().toString(),
        };
        const vysledek = await admin
          .messaging()
          .sendEach(tokeny.map((token) => ({ data, token })));
        poslano += vysledek.successCount;
      } catch (e) {
        console.error(`❌ Hlídané letáky pro ${clen}:`, e);
      }
    }

    // Jen dnešní nabídky — staré letáky se tím samy zapomenou.
    await oznamenoRef.set({
      polozky: Object.fromEntries(stavy.map((s) => [s.polozka.id, s.nabidky.map(klicNabidky)])),
      updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    });
    console.log(`⭐ Hlídané: ${hlidane.length}, nově v letáku ${nove.length}, posláno ${poslano}`);
    return null;
  });

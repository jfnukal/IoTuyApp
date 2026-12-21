// tests/letak/spustit.mjs
//
// ZKOUŠKA: FOTKA Z LETÁKU — poznání obchodu a „je to jinde levnější?"
//   npm run test:letak
//
// Pouští SKUTEČNÝ `src/api/letakMatching.ts` nad výřezem živých nabídek z 30. 11.
// 2026. Samotné čtení fotky (Gemini) se tu nezkouší — jen to, co se s přečteným
// textem stane. Základní případ je Jarkova fotka: výřez z letáku Penny bez loga,
// jogurt Müller Mix 12,90, který měl ve stejném týdnu za stejnou cenu i Albert.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { build } from 'esbuild';

const KDE = dirname(fileURLToPath(import.meta.url));
const prelozeno = await build({
  entryPoints: [join(KDE, '..', '..', 'src', 'api', 'letakMatching.ts')],
  bundle: true,
  format: 'esm',
  platform: 'neutral',
  write: false,
  logLevel: 'silent',
});
const L = await import(
  'data:text/javascript;base64,' + Buffer.from(prelozeno.outputFiles[0].text).toString('base64')
);

const DNES = '2026-11-30';
const NABIDKY = JSON.parse(readFileSync(join(KDE, 'vzorek.json'), 'utf8'));
let ok = 0;
let padlo = 0;
const zkus = (popis, dostal, cekal) => {
  const a = JSON.stringify(dostal);
  const b = JSON.stringify(cekal);
  if (a === b) ok++;
  else {
    padlo++;
    console.log(`  ✖ ${popis}\n      dostal ${a}\n      čekal  ${b}`);
  }
};

const FOTKA = {
  obchod: { nazev: null, jistota: 'nizka' },
  platnost: { od: 'středy 2. 12.', do: 'úterý 8. 12. 2026' },
  vyrobky: [
    { nazev: 'High protein pudding Olma', znacka: 'Olma', baleni: '200 g', cena: 16.9, hlavni: false },
    { nazev: 'Jogurt Müller Mix', znacka: 'Müller', baleni: '130 g', cena: 12.9, puvodniCena: 22.9, slevaProcent: 43, hlavni: true },
    { nazev: 'Olmíci jogurtoví Olma', znacka: 'Olma', baleni: '1 ks', cena: null, hlavni: false },
  ],
};
const kopie = (zmena) => ({ ...structuredClone(FOTKA), ...zmena });
const letak = (z = {}) => ({
  obchod: 'Penny', nazev: 'Jogurt Müller Mix', znacka: 'Müller', baleni: '130 g', cena: 12.9,
  puvodniCena: 22.9, podminka: null, od: '2026-12-02', do: '2026-12-08', ...z,
});
const strucne = (pole) => pole.map((r) => `${r.store} ${r.priceNum} ${r.productName}`);

// 1) odpověď Gemini
const f = L.normalizujOdpoved(FOTKA, DNES);
zkus('platnost z fotky', [f.od, f.do], ['2026-12-02', '2026-12-08']);
zkus('hlavní výrobek je první', f.vyrobky.map((v) => [v.nazev, v.hlavni]), [
  ['Jogurt Müller Mix', true], ['High protein pudding Olma', false], ['Olmíci jogurtoví Olma', false],
]);
zkus('cena sedí se slevou', f.vyrobky[0].cenaNejista, false);
for (const [cena, puvodni, sleva, nejista] of [[19.9, 22.9, 43, true], [12.9, null, 43, false], [22.9, 12.9, null, true], [12.9, 22.9, null, false]]) {
  const x = L.normalizujOdpoved({ vyrobky: [{ nazev: 'Jogurt', cena, puvodniCena: puvodni, slevaProcent: sleva }] }, DNES);
  zkus(`nejistá cena ${cena}/${puvodni}/${sleva}`, x.vyrobky[0].cenaNejista, nejista);
}
for (const smeti of [null, 'text', 5, [], {}, { vyrobky: 'x' }, { vyrobky: [null, 3, {}, { nazev: 7 }, { nazev: 'x' }] }]) {
  zkus(`nesmysl ${JSON.stringify(smeti)}`, L.normalizujOdpoved(smeti, DNES), null);
}
zkus('nejvýš 20 výrobků', L.normalizujOdpoved({ vyrobky: Array.from({ length: 80 }, (_, i) => ({ nazev: `Výrobek ${i}` })) }, DNES).vyrobky.length, 20);
zkus('dva hlavní → jen jeden', L.normalizujOdpoved({ vyrobky: [{ nazev: 'Aaa', hlavni: true }, { nazev: 'Bbb', hlavni: true }] }, DNES).vyrobky.map((v) => v.hlavni), [true, false]);
for (const [text, cekal] of [['12,90 Kč', 12.9], ['12.9', 12.9], ['25,-', 25], ['1 299 Kč', 1299], ['zdarma', null], ['', null], [-5, null], [0, null], ['12,90', 12.9]]) {
  zkus(`cena ${JSON.stringify(text)}`, L.cislo(text), cekal);
}
for (const [text, dnes, cekal] of [
  ['2. 12.', DNES, '2026-12-02'], ['8.12.2026', DNES, '2026-12-08'], ['2026-12-08', DNES, '2026-12-08'],
  ['30. 12.', '2027-01-02', '2026-12-30'], ['5. 1.', '2026-12-29', '2027-01-05'],
  ['31. 2.', DNES, null], ['2. 13.', DNES, null], ['2. 6.', DNES, null], ['středa', DNES, null], [null, DNES, null],
]) zkus(`den ${text} k ${dnes}`, L.denZTextu(text, dnes), cekal);
zkus('obchody', ['PENNY Market', 'Albert hypermarket', 'Lidl', 'dm drogerie', 'COOP Jednota', 'Hruška', null].map(L.obchodZTextu), ['Penny', 'Albert', 'Lidl', 'dm', 'COOP', null, null]);

// 2) poznání obchodu
const tip = (x, minule) => { const t = L.poznejObchod(L.normalizujOdpoved(x, DNES), NABIDKY, minule); return [t.obchod, t.jiste]; };
zkus('Jarkova fotka → Penny, jistě', tip(FOTKA), ['Penny', true]);
zkus('ceny vedle nečitelné → Penny, jen tip', tip(kopie({ vyrobky: FOTKA.vyrobky.map((v) => (v.hlavni ? v : { ...v, cena: null })) })), ['Penny', false]);
const samotny = kopie({ vyrobky: [FOTKA.vyrobky[1]] });
zkus('jen Müller (Albert i Penny 12,90) → nehádat', tip(samotny), [null, false]);
zkus('jen Müller + minulá fotka Penny', tip(samotny, 'Penny'), ['Penny', true]);
zkus('jen Müller + logo Albert', tip({ ...samotny, obchod: { nazev: 'Albert', jistota: 'vysoka' } }), ['Albert', true]);
zkus('jen Müller + vzhled Penny', tip({ ...samotny, obchod: { nazev: 'Penny', jistota: 'stredni' } }), ['Penny', true]);
zkus('slabý dojem Lidl nepřebije ceny', tip(kopie({ obchod: { nazev: 'Lidl', jistota: 'nizka' } })), ['Penny', true]);
zkus('obchod, ze kterého ceny nemáme', tip(kopie({ obchod: { nazev: 'Tesco', jistota: 'vysoka' }, platnost: { od: null, do: null }, vyrobky: [{ nazev: 'Rohlík tukový', cena: 2.5 }] })), ['Tesco', true]);
zkus('bez cen v databázi se nehádá', L.poznejObchod(f, []).obchod, null);

// 3) levněji jinde
const por = (z, nazvy = []) => L.porovnejLetak(letak(z), NABIDKY, nazvy, DNES);
zkus('Müller Mix z Penny', [strucne(por().levnejsi), strucne(por().ostatni), por().nazevVLetacich], [
  ['Kaufland 11.9 Jogurt Müller Mix'], ['Albert 12.9 Jogurt Müller Mix'], 'Jogurt Müller Mix',
]);
zkus('Müller Mix z Alberta → Penny je jinde', strucne(por({ obchod: 'Albert' }).ostatni), ['Penny 12.9 Jogurt Müller Mix']);
zkus('k 2. 12. už Kaufland neplatí', strucne(L.porovnejLetak(letak(), NABIDKY, [], '2026-12-02').levnejsi), []);
const pudink = { nazev: 'High protein pudding Olma', znacka: 'Olma', cena: 16.9 };
zkus('pudding = pudink přes tutéž nabídku', [por(pudink).nazevVLetacich, strucne(por(pudink).ostatni)], [
  'Dezert pudink High protein Olma', ['Albert 19.9 Dezert pudink High protein Olma'],
]);
zkus('pudding s jinou cenou se nespáruje', por({ ...pudink, cena: 15 }).nazevVLetacich, null);
zkus('naučený název najde i bez ceny', strucne(por({ ...pudink, cena: null }, ['dezert pudink high protein olma']).ostatni).length > 0, true);
zkus('bez ceny se netvrdí levněji', strucne(por({ cena: null }).levnejsi), []);
zkus('prázdná databáze', [L.porovnejLetak(letak(), [], [], DNES).levnejsi, L.porovnejLetak(letak(), [], [], DNES).nazevVLetacich], [[], null]);

// 4) tentýž × jiný výrobek
for (const [nazev, znacka, nabidka, cekal] of [
  ['Jogurt Müller Mix', 'Müller', 'Jogurt Müller Mix', true],
  ['Jogurt Mix', 'Müller', 'Jogurt Müller Mix', true],
  ['Jogurt Müller Mix', 'Müller', 'Nápoj mléčný Müllermilch Müller', false],
  ['Jogurt Müller', 'Müller', 'Jogurt Müller Mix', false],
  ['Becherovka', 'Becherovka', 'Becherovka Lemond', false],
  ['Fernet Stock', 'Stock', 'Fernet Stock Citrus', false],
  ["Whisky Grant's", "Grant's", "Whisky Grant's Triple Wood", false],
  ['Anglická slanina', null, 'Anglická slanina Řezníkův talíř', true],
  ['Salám Herkules', null, 'Salám Herkules Pikok', true],
  ['Banány', null, 'Tyčinka Banány v čokoládě', false],
  ['Croissant', null, 'Croissant s náplní', false],
  ['Vejce z podestýlky', null, 'Vejce z podestýlky K-Classic', true],
  ['Mletá káva', null, 'Káva mletá', true],
  ['Pivo světlé 10°', null, 'Pivo světlé 12°', false],
]) zkus(`totéž? ${nazev} × ${nabidka}`, L.jeTotez(nazev, znacka, nabidka), cekal);
const vejce = { productName: 'Vejce z podestýlky M', store: 'Kaufland', price: 24.9, validFrom: null, validUntil: null };
const pv = L.porovnejLetak(letak({ nazev: 'Vejce z podestýlky M', znacka: null, cena: 74.9 }), [vejce], [], DNES);
zkus('vejce 74,90 × 24,90 = asi jiné balení', [pv.levnejsi.length, pv.podobne.map((p) => p.asiJineBaleni)], [0, [true]]);

// 5) učení a platnost
for (const [a, b, cekal] of [
  ['High protein pudding Olma', 'Dezert pudink High protein Olma', true],
  ['jogurt', 'Jogurt Müller Mix', false], ['Jogurt Müller Mix', 'jogurt müller mix', false],
  ['Müller Mix jogurt', 'Jogurt Müller Mix', false], ['Johančin dobrý jogurt', 'Jogurt Müller Mix', true],
]) zkus(`učit? ${a}`, L.stojiZaNauceni(a, b), cekal);
zkus('oprava × přezdívka', [L.jeOprava('Jogurt Müller Mix', 'Jogurt Miller Mix'), L.jeOprava('Johančin jogurt', 'Jogurt Müller Mix')], [true, false]);
zkus('prošlý leták', ['2026-12-07', '2026-12-08', '2026-12-09'].map((d) => L.jeProslyLetak(letak(), d)), [false, false, true]);
// 6) přepnutí na levnější obchod
const kl = por().levnejsi[0];
const prepnuty = letak({ vybrano: L.volbaZNabidky(kl) });
zkus('volba z nabídky', prepnuty.vybrano, { obchod: 'Kaufland', nazev: 'Jogurt Müller Mix', cena: 11.9, od: '2026-11-25', do: '2026-12-01' });
zkus('platí do konce akce, pak zpět leták', ['2026-11-30', '2026-12-01', '2026-12-02'].map((d) => L.platnaVolba(prepnuty, d)?.obchod ?? null), ['Kaufland', 'Kaufland', null]);
zkus('bez přepnutí (i stará položka)', [L.platnaVolba(letak(), DNES), L.platnaVolba(letak({ vybrano: null }), DNES)], [null, null]);
zkus('je to ta vybraná?', [L.jeVybrana(prepnuty.vybrano, kl), L.jeVybrana(prepnuty.vybrano, por().ostatni[0]), L.jeVybrana(null, kl)], [true, false, false]);
zkus('přepnutí porovnání nemění', strucne(por({ vybrano: prepnuty.vybrano }).levnejsi), ['Kaufland 11.9 Jogurt Müller Mix']);
const delsi = letak({ vybrano: { ...prepnuty.vybrano, do: '2026-12-20' } });
zkus('leták skončil, volba běží', ['2026-12-09', '2026-12-21'].map((d) => L.jeProslyLetak(delsi, d)), [false, true]);
zkus('skončený leták není nabídka', [L.letakJakoNabidka(delsi, '2026-12-09'), L.letakJakoNabidka(delsi, '2026-12-08')?.store], [null, 'Penny']);
// Od 21. 12. 2026: bez konce se počítá týden, dřív cena visela napořád
zkus('leták bez konce platí týden od začátku', ['2026-12-08', '2026-12-09'].map((d) => L.jeProslyLetak(letak({ do: null }), d)), [false, true]);

console.log(`\nCELKEM: ${ok} z ${ok + padlo} v pořádku, ${padlo} padlo\n`);
process.exit(padlo ? 1 : 0);

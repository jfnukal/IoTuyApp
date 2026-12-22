// ZKOUŠKA: hlídané položky, výběr obchodu a zpráva na telefon
//   npm run test:hlidane
// Pouští skutečné `src/api/hlidane.ts`, `obchody.ts`, konec fotky letáku
// z `letakMatching.ts` a texty z `functions/src/hlidaneLetaky.ts`.
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { join, dirname } from 'node:path';
import { build } from 'esbuild';

const KOREN = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const nacti = async (soubor) => {
  const v = await build({
    entryPoints: [join(KOREN, soubor)], bundle: true, format: 'esm', platform: 'neutral', write: false, logLevel: 'silent',
  });
  return import('data:text/javascript;base64,' + Buffer.from(v.outputFiles[0].text).toString('base64'));
};
const H = await nacti('src/api/hlidane.ts');
const O = await nacti('src/api/obchody.ts');
const L = await nacti('src/api/letakMatching.ts');
const P = await nacti('src/api/podobne.ts');
const S = await nacti('functions/src/normalizacePotravin.ts');
const F = createRequire(join(KOREN, 'functions', 'package.json'))('./lib/hlidaneLetaky.js');

let ok = 0;
let padlo = 0;
const zkus = (popis, dostal, cekal) => {
  const [a, b] = [JSON.stringify(dostal), JSON.stringify(cekal)];
  if (a === b) return void ok++;
  padlo++;
  console.log(`  ✖ ${popis}\n      dostal ${a}\n      čekal  ${b}`);
};

const DNES = '2026-12-19';
const nab = (store, productName, price, validFrom, validUntil) => ({
  store, productName, price, validFrom, validUntil, validityText: null, unit: null, pricePerUnit: null,
  currency: 'CZK', productUrl: null, keywords: S.buildKeywords(productName), category: S.detectCategory(productName),
});
// Skutečné nabídky z 19. 12. 2026 (Jarkovy okurky) + příští leták
const LETAKY = [
  nab('Billa', 'Okurky Znojmia', 27.9, '2026-12-16', '2026-12-24'),
  nab('Albert', 'Okurky Znojmia', 27.9, '2026-12-16', '2026-12-20'),
  nab('Billa', 'Okurky delikates Efko', 39.9, '2026-12-16', '2026-12-24'),
  nab('Lidl', 'Okurky Cocktail Znojmia', 29.9, '2026-12-21', '2026-12-27'),
  nab('Penny', 'Máslo Karlova Koruna', 24.9, '2026-12-21', '2026-12-23'),
  nab('Albert', 'Sušenky máslové', 19.9, '2026-12-16', '2026-12-20'),
  nab('Penny', 'Vejce v aspiku', 22.9, '2026-12-16', '2026-12-20'),
  nab('Penny', 'Ovesné sušenky bez cukru Emco', 29.9, '2026-12-16', '2026-12-20'),
  nab('Lidl', 'Smetana na vaření Pilos 12%', 10.9, '2026-12-16', '2026-12-20'),
  nab('Penny', 'Banány', 19.9, '2026-12-16', '2026-12-20'),
  nab('Penny', 'Banány', 17.9, '2026-12-21', '2026-12-23'),
];
const strucne = (r) => r.map((x) => `${x.store} ${x.priceNum}`);
const hledej = (t, stavy = {}, naucene = [], dnes = DNES) => H.nabidkyHlidane(t, LETAKY, naucene, stavy, dnes);

// 1) výběr obchodu
const cena = (store, priceNum, z = {}) => ({ store, priceNum, price: `${priceNum} Kč`, productName: 'x', isFuture: false, ...z });
const dve = [cena('Billa', 27.9), cena('Albert', 27.9)];
zkus('stejná cena: pořadí není náhodné', strucne(O.seradObchody(dve, {})), strucne(O.seradObchody([...dve].reverse(), {})));
zkus('stejná cena: „raději" vyhraje', strucne(O.seradObchody(dve, { Billa: 'rad' }))[0], 'Billa 27.9');
zkus('„nechodíme" je až poslední, i když je levnější', strucne(O.seradObchody([cena('Billa', 10), cena('Lidl', 20)], { Billa: 'ne' })), ['Lidl 20', 'Billa 10']);
zkus('„nechodíme" zůstane, když jinde není', strucne(O.seradObchody([cena('Billa', 10)], { Billa: 'ne' })), ['Billa 10']);
zkus('„raději" nepřebije nižší cenu', strucne(O.seradObchody([cena('Albert', 28), cena('Lidl', 27.9)], { Albert: 'rad' }))[0], 'Lidl 27.9');
zkus('vybraný obchod je první, i dražší a „nechodíme"', strucne(O.seradObchody([cena('Lidl', 20), cena('Billa', 30)], { Billa: 'ne' }, 'Billa'))[0], 'Billa 30');
zkus('vybraný obchod bez akce nic nemění', strucne(O.seradObchody(dve, {}, 'Penny'))[0], 'Albert 27.9');
zkus('platné teď před budoucím', strucne(O.seradObchody([cena('Lidl', 10, { isFuture: true }), cena('Penny', 20)], {}))[0], 'Penny 20');
zkus('doporučení: jen vybraný obchod', strucne(O.jenKamChodime([...dve, cena('Lidl', 20)], {}, 'Albert')), ['Albert 27.9']);
zkus('doporučení: bez „nechodíme"', strucne(O.jenKamChodime(dve, { Billa: 'ne' })), ['Albert 27.9']);

// 2) hledání hlídaných
zkus('okurky: Albert před Billou, příští leták Lidlu taky', strucne(hledej('okurky', { Billa: 'ne' })), ['Albert 27.9', 'Lidl 29.9']);
zkus('okurky efko: jen Efko, ne kterékoli okurky', strucne(hledej('okurky efko')), ['Billa 39.9']);
zkus('okurky efko u rodiny, co do Billy nechodí: nic', hledej('okurky efko', { Billa: 'ne' }), []);
zkus('máslo nejsou máslové sušenky; příští leták se najde', hledej('máslo').map((r) => [r.productName, r.isFuture]), [['Máslo Karlova Koruna', true]]);
zkus('cukr nejsou sušenky bez cukru', hledej('cukr'), []);
zkus('smetana na vaření se najde', strucne(hledej('smetana na vaření')), ['Lidl 10.9']);
zkus('vejce: aspik se nehlásí', hledej('vejce'), []);
zkus('stejný obchod, dnešní i příští leták', strucne(hledej('banány')), ['Penny 19.9', 'Penny 17.9']);
zkus('naučený název', strucne(hledej('kyseláče', {}, [{ alias: 'kyseláče', canonical: 'okurky efko' }])), ['Billa 39.9']);
for (const t of ['máslo 250g', '2x máslo']) zkus(`${t}: množství hledání nekazí`, strucne(hledej(t)), strucne(hledej('máslo')));
zkus('pomlčka v názvu', strucne(H.nabidkyHlidane('coca-cola', [nab('Penny', 'Coca Cola', 29.9, '2026-12-16', '2026-12-20')], [], {}, DNES)), ['Penny 29.9']);
zkus('naučený obecný název nepřebije konkrétní', strucne(hledej('okurky efko', {}, [{ alias: 'okurky', canonical: 'okurky znojmia' }])), ['Billa 39.9']);
zkus('prošlé se nehlásí', strucne(hledej('okurky', {}, [], '2026-12-25')), ['Lidl 29.9']);

// 3) odpověď platí jen pro tentýž leták
const pol = (z = {}) => ({ id: 'a', text: 'banány', pridal: 'dad', pridalEmoji: 'x', pridano: 1, ...z });
const stav = (p, dnes = DNES) => H.stavHlidanych([p], LETAKY, [], {}, dnes)[0];
zkus('nové = všechno neodbyté', stav(pol()).nove.length, 2);
const odbyto = stav(pol()).nabidky.slice(0, 1).map(H.klicNabidky);
zkus('po „teď ne" se ozve až jiný leták', strucne(stav(pol({ odbyto })).nove), ['Penny 17.9']);
zkus('odbyté obojí = ticho i po začátku platnosti', stav(pol({ odbyto: stav(pol()).nabidky.map(H.klicNabidky) }), '2026-12-21').nove, []);

// 4) psaní víc věcí najednou
zkus('řádky, čárky, odrážky, opakování', H.rozeberHlidane('máslo, Okurky Efko\n• káva;mléko 1,5%\nMASLO, ab', ['Káva']), ['máslo', 'Okurky Efko', 'mléko 1,5%']);

// 5) zpráva na telefon
const vse = ['banány', 'okurky', 'máslo'].map((text, i) => ({ ...pol(), id: `p${i}`, text }));
const stavy = H.stavHlidanych(vse, LETAKY, [], { Billa: 'ne' }, DNES);
zkus('na seznamu: smazané a mezitím koupené se nepočítá', F.textyNaSeznamu({ smazane: { a: 1 }, items: [
  { id: 'a', text: 'máslo', completed: false }, { id: 'b', text: 'káva', completed: false }, { id: 'b', text: 'káva', completed: true },
  { id: 'c', text: 'mléko', completed: false }] }), ['mléko']);
zkus('na seznamu: prázdná databáze nespadne', F.textyNaSeznamu(undefined), []);
zkus('co je na seznamu, se neposílá', F.vyberKOznameni(stavy, {}, ['Banany']).map((s) => s.polozka.text), ['okurky', 'máslo']);
zkus('co se už poslalo, se neposílá', F.vyberKOznameni(stavy, Object.fromEntries(stavy.map((s) => [s.polozka.id, s.nabidky.map(H.klicNabidky)])), []), []);
const zapis = F.kZapsani(stavy, { p1: ['stary leták'] }, new Set(['p1']));
zkus('co nikomu nedošlo, zůstává nové', F.vyberKOznameni(stavy, zapis, []).map((s) => s.polozka.id), ['p1']);
zkus('text zprávy', F.textZpravy(stavy.slice(1)), {
  title: '⭐ Hlídané věci jsou v letáku',
  body: 'okurky 27,90 Kč (Albert, do 20. 12.) · máslo 24,90 Kč (Penny, od 21. 12.). Přidat na seznam?',
});

// 6) podobné jinde, chybějící leták, koupit bez akce
const efko = [{ store: 'Billa', productName: 'Okurky delikates Efko' }];
const vic = [...LETAKY,
  nab('Penny', 'Okurky Machland', 29.9, '2026-12-16', '2026-12-20'),
  nab('Penny', 'Okurka salátová - hadovka', 16.9, '2026-12-16', '2026-12-20'),
  nab('Kaufland', 'Cibulky stříbřité Efko', 29.9, '2026-12-16', '2026-12-20'),
];
const podobne = (t, n, vynechat = []) => P.podobneJinde(t, n, vic, vynechat, DNES).map((r) => `${r.store} ${r.productName}`);
zkus('podobné okurky: ne Cibulky Efko ani salátovka, Billa už je nalezená', podobne('okurky efko', efko), ['Albert Okurky Znojmia', 'Penny Okurky Machland', 'Lidl Okurky Cocktail Znojmia']);
zkus('podobné: kam se nechodí, se nenabízí', podobne('okurky efko', efko, ['Albert']), ['Penny Okurky Machland', 'Lidl Okurky Cocktail Znojmia']);
zkus('anglický rohlík není anglická slanina', P.podobneJinde('rohlík', [{ store: 'Lidl', productName: 'Anglický rohlík' }], [nab('Penny', 'Anglická slanina', 19.9, '2026-12-16', '2026-12-20')], [], DNES), []);
const letak = (store, od, konec, n) => Array.from({ length: n }, (_, i) => nab(store, `Máslo ${i}`, 10, od, konec));
zkus('chybí leták: prošlý, jen budoucí a pár zbytků', P.obchodyBezLetaku([
  ...letak('Albert', '2026-12-10', '2026-12-18', 30), ...letak('Lidl', '2026-12-21', '2026-12-27', 30),
  ...letak('Kaufland', '2026-12-16', '2026-12-20', 3), ...letak('Billa', '2026-12-16', '2026-12-24', 30),
  ...letak('Penny', '2026-12-16', '2026-12-20', 30)], DNES), ['Albert', 'Kaufland', 'Lidl']);
zkus('koupit bez akce: jinde se nepočítá', O.jenKamChodime(dve, {}, 'Penny', true), []);
zkus('koupit bez akce: když tam akce přijde, platí', strucne(O.jenKamChodime(dve, {}, 'Albert', true)), ['Albert 27.9']);

// 7) fotka letáku bez data nesmí viset napořád
const fotka = (z) => ({ od: null, do: null, precteno: null, vybrano: null, ...z });
zkus('bez data: týden od vyfocení platí', L.jeProslyLetak(fotka({ precteno: '2026-12-01' }), '2026-12-07'), false);
zkus('bez data: pak už ne', L.jeProslyLetak(fotka({ precteno: '2026-12-01' }), '2026-12-08'), true);
zkus('s koncem platí konec', L.jeProslyLetak(fotka({ do: '2026-12-24', precteno: '2026-12-01' }), '2026-12-20'), false);
zkus('jen začátek: týden od něj', L.konecLetaku(fotka({ od: '2026-12-30', precteno: '2026-12-20' })), '2027-01-05');

console.log(`${ok} v pořádku, ${padlo} padlo`);
process.exit(padlo ? 1 : 0);

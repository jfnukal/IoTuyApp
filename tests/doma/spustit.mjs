// Zkouška functions/src/domaProjektor.ts bez internetu a bez databáze.
// Předem: cd functions && npm ci && npx tsc -p .
import { createRequire } from 'node:module';
const { sestavDoma } = createRequire(new URL('../../functions/package.json', import.meta.url))('./lib/domaProjektor.js');

let ok = 0, chyb = 0;
const over = (co, ma, je) => { if (JSON.stringify(ma) === JSON.stringify(je)) ok++; else { chyb++; console.log('✖', co, '\n  má být', JSON.stringify(ma), '\n  je    ', JSON.stringify(je)); } };

const vzkazy = [
  { id: 'TAJNE-ID-1', author: 'Máma', authorEmoji: '👩', content: '  Vynést\n koše  ', timestamp: 1000, color: '#fff' },
  { id: 'TAJNE-ID-2', author: 'Táta', content: 'x'.repeat(400), timestamp: 3000 },
  { author: 'Nikdo', content: '   ', timestamp: 5000 },
  null, 'nesmysl', { content: 42 },
  ...Array.from({ length: 6 }, (_, i) => ({ author: 'Dítě', content: `vzkaz ${i}`, timestamp: 2000 + i })),
];
const nakup = { id: 'TAJNE-ID-3', items: [
  { id: 'a', text: 'Mléko', addedBy: 'TAJNE-UID', addedByName: 'Máma', addedAt: 30, completed: false },
  { id: 'b', text: 'Chleba', addedAt: 10, completed: false },
  { id: 'c', text: 'Koupené máslo', addedAt: 5, completed: true, completedByName: 'Táta' },
  { id: 'd', text: '   ', addedAt: 1 }, null, 'x',
  ...Array.from({ length: 15 }, (_, i) => ({ text: `Položka ${i}`, addedAt: 100 + i })),
] };
const mycka = { nextPersonId: 'TAJNE-UID', nextPersonName: 'Táta', nextPersonEmoji: '👨', lastCompletedByName: 'Máma', lastCompletedAt: 1765999999000, history: [{ personId: 'TAJNE-UID' }] };

const d = sestavDoma(vzkazy, nakup, mycka);
over('vzkazů nejvýš pět, nejnovější první', [3000, 2005, 2004, 2003, 2002], d.vzkazy.map((v) => v.kdy));
over('dlouhý vzkaz se zkrátí', [200, true], [d.vzkazy[0].text.length, d.vzkazy[0].text.endsWith('…')]);
over('mezery a řádky se srovnají', 'Vynést koše', sestavDoma([vzkazy[0]], null, null).vzkazy[0].text);
over('nákup: jen nekoupené, od nejstarší, nejvýš dvanáct', [17, 12, 'Chleba', 'Mléko'], [d.nakup.zbyva, d.nakup.polozky.length, d.nakup.polozky[0], d.nakup.polozky[1]]);
over('myčka', { naRade: 'Táta', naposledy: 'Máma', kdy: 1765999999000 }, d.mycka);
over('nic navíc ven nejde', true, !/TAJNE|Emoji|👩|completedBy|addedBy/.test(JSON.stringify(d)) && Object.keys(d).join() === 'vzkazy,nakup,mycka' && Object.keys(d.vzkazy[0]).join() === 'kdo,text,kdy');
over('prázdná databáze', { vzkazy: [], nakup: { zbyva: 0, polozky: [] }, mycka: null }, sestavDoma([], undefined, undefined));
over('nesmysly nespadnou', { vzkazy: [], nakup: { zbyva: 0, polozky: [] }, mycka: null }, sestavDoma([1, 'a', null, {}], { items: 'x' }, { nextPersonName: 7 }));
const dvoji = { smazane: { s: 1 }, items: [
  { id: 's', text: 'Smazané, co se vrátilo', addedAt: 1 },
  { id: 'x', text: 'Stará podoba', addedAt: 2 }, { id: 'x', text: 'Nová podoba', addedAt: 2 },
  { id: 'y', text: 'Mezitím koupené', addedAt: 3 }, { id: 'y', text: 'Mezitím koupené', addedAt: 3, completed: true },
  { text: 'Bez ID', addedAt: 4 }, { text: 'Bez ID 2', addedAt: 5 },
] };
over('smazané se nevrací, u dvojí podoby platí poslední', { zbyva: 3, polozky: ['Nová podoba', 'Bez ID', 'Bez ID 2'] }, sestavDoma([], dvoji, null).nakup);
console.log(`${ok} v pořádku, ${chyb} chyb`);
process.exit(chyb ? 1 : 0);

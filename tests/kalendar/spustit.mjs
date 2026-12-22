// Zkouška functions/src/kalendarProjektor.ts bez internetu a bez databáze.
// Předem: cd functions && npm ci && npx tsc -p .
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
const { konaSe, sestavDny, spravnyKlic } = createRequire(new URL('../../functions/package.json', import.meta.url))('./lib/kalendarProjektor.js');

let ok = 0, chyb = 0;
const over = (co, ma, je) => { if (JSON.stringify(ma) === JSON.stringify(je)) ok++; else { chyb++; console.log('✖', co, '\n  má být', JSON.stringify(ma), '\n  je    ', JSON.stringify(je)); } };
const dny = (e, od, n) => Array.from({ length: n }, (_, i) => new Date(Date.parse(`${od}T00:00:00Z`) + i * 864e5).toISOString().slice(0, 10)).filter((d) => konaSe(e, d));
const r = (date, recurring) => ({ date, recurring: { endType: 'never', interval: 1, ...recurring } });

over('jednorázová', ['2026-12-17'], dny({ date: '2026-12-17' }, '2026-12-01', 40));
over('vícedenní přes rok', ['2026-12-30', '2026-12-31', '2027-01-01'], dny({ date: '2026-12-30', endDate: '2027-01-01' }, '2026-12-20', 30));
over('recurring null', ['2026-12-17'], dny({ date: '2026-12-17', recurring: null }, '2026-12-10', 20));
over('každé dva dny', ['2026-12-01', '2026-12-03', '2026-12-05'], dny(r('2026-12-01', { frequency: 'daily', interval: 2 }), '2026-11-25', 11));
over('týdně út a čt', ['2026-12-15', '2026-12-17', '2026-12-22'], dny(r('2026-12-15', { frequency: 'weekly', daysOfWeek: [2, 4] }), '2026-12-10', 14));
over('každý druhý týden', ['2026-12-03', '2026-12-17', '2026-12-31'], dny(r('2026-12-03', { frequency: 'biweekly', interval: 2, daysOfWeek: [4] }), '2026-12-01', 31));
over('výjimka', ['2026-12-15', '2026-12-29'], dny(r('2026-12-15', { frequency: 'weekly', exceptions: ['2026-12-22'] }), '2026-12-14', 20));
over('konec datem', ['2026-12-15', '2026-12-22'], dny(r('2026-12-15', { frequency: 'weekly', endType: 'date', endDate: '2026-12-28' }), '2026-12-14', 30));
over('konec počtem, výjimka se počítá', ['2026-12-15', '2026-12-29'], dny(r('2026-12-15', { frequency: 'weekly', endType: 'count', endCount: 3, exceptions: ['2026-12-22'] }), '2026-12-14', 40));
over('počet u více dnů', ['2026-12-15', '2026-12-17', '2026-12-22'], dny(r('2026-12-15', { frequency: 'custom', daysOfWeek: [2, 4], endType: 'count', endCount: 3 }), '2026-12-14', 40));
over('31. v měsíci', ['2027-01-31', '2027-02-28', '2027-03-31', '2027-04-30'], dny(r('2026-12-31', { frequency: 'monthly', dayOfMonth: 31 }), '2027-01-01', 125));
over('narozeniny po mnoha letech', ['2026-12-18'], dny(r('1980-12-18', { frequency: 'yearly' }), '2026-12-01', 60));
over('29. února', ['2027-02-28'], dny(r('2024-02-29', { frequency: 'yearly' }), '2027-02-20', 20));
over('přes změnu času', ['2026-10-18', '2026-10-25', '2026-11-01'], dny(r('2026-10-18', { frequency: 'weekly', daysOfWeek: [0] }), '2026-10-12', 25));
over('vícedenní každý týden', ['2026-12-17', '2026-12-18', '2026-12-24', '2026-12-25', '2026-12-31', '2027-01-01'], dny({ ...r('2026-12-17', { frequency: 'weekly' }), endDate: '2026-12-18' }, '2026-12-10', 25));
over('vícedenní přes změnu času', ['2026-10-17', '2026-10-18', '2026-10-19', '2026-10-24', '2026-10-25', '2026-10-26'], dny({ ...r('2026-10-17', { frequency: 'weekly' }), endDate: '2026-10-19' }, '2026-10-10', 18));
over('vícedenní přes jarní změnu času', ['2027-03-27', '2027-03-28', '2027-03-29'], dny({ ...r('2026-03-27', { frequency: 'yearly' }), endDate: '2026-03-29' }, '2027-03-20', 20));
over('výjimka ruší celý výskyt', ['2026-12-17', '2026-12-18', '2026-12-31', '2027-01-01'], dny({ ...r('2026-12-17', { frequency: 'weekly', exceptions: ['2026-12-24'] }), endDate: '2026-12-18' }, '2026-12-10', 25));
over('výjimka na druhý den nic neruší', ['2026-12-24', '2026-12-25'], dny({ ...r('2026-12-17', { frequency: 'weekly', exceptions: ['2026-12-25'] }), endDate: '2026-12-18' }, '2026-12-20', 7));
over('poslední výskyt doběhne za konec', ['2026-12-17', '2026-12-18', '2026-12-24', '2026-12-25'], dny({ ...r('2026-12-17', { frequency: 'weekly', endType: 'date', endDate: '2026-12-24' }), endDate: '2026-12-18' }, '2026-12-10', 30));
over('poslední výskyt podle počtu', ['2026-12-17', '2026-12-18', '2026-12-24', '2026-12-25'], dny({ ...r('2026-12-17', { frequency: 'weekly', endType: 'count', endCount: 2 }), endDate: '2026-12-18' }, '2026-12-10', 30));
const dlouha = { ...r('2025-01-01', { frequency: 'yearly', interval: 2 }), endDate: '2026-01-10' };
over('výskyt delší než rok', [true, true, false, true], ['2026-01-05', '2026-01-10', '2026-01-11', '2027-01-01'].map((d) => konaSe(dlouha, d)));
over('nesmyslně vzdálený konec nic nezasekne', true, konaSe({ ...r('2000-01-01', { frequency: 'yearly', interval: 50 }), endDate: '9999-12-31' }, '2026-12-17'));
over('čas jen první den opakovaného výskytu', ['18:00', '', undefined], sestavDny([{ title: 'Tábor', ...r('2026-12-10', { frequency: 'weekly' }), endDate: '2026-12-11', time: '18:00' }], [], '2026-12-17').map((d) => d.udalosti[0]?.cas));
for (const spatne of [{}, { date: 5 }, { date: 'nesmysl' }, { date: '2026-99-99' }]) over('nesmyslná událost', false, konaSe(spatne, '2026-12-17'));

const v = sestavDny([
  { title: 'Trénink', date: '2026-12-17', time: '17:30', type: 'family', description: 'TAJNE', userId: 'uid' },
  { title: 'Schůzka u doktora', date: '2026-12-17', time: '08:00', type: 'personal' },
  { title: ' Zubař ', date: '2026-12-17', time: '09:05', type: 'school' },
  { title: 'Prázdniny', date: '2026-12-16', endDate: '2026-12-18', time: '10:00', type: 'holiday' },
  { title: 'Babička má narozeniny', date: '2000-12-18', time: '12:00', isAllDay: true, type: 'birthday', recurring: { frequency: 'yearly' } },
  { title: '  ', date: '2026-12-17' }, { title: null, date: '2026-12-17' },
], [{ name: 'Adam', birthday: '1990-12-18' }, { name: 'Eva', birthday: '2015-12-19' }, { name: 'Ida' }], '2026-12-17');
over('tři dny', ['2026-12-17', '2026-12-18', '2026-12-19'], v.map((d) => d.datum));
over('pořadí, časy a bez osobní', [['', 'Prázdniny'], ['9:05', 'Zubař'], ['17:30', 'Trénink']], v[0].udalosti.map((u) => [u.cas, u.nazev]));
over('narozeniny jednou', ['Prázdniny', 'Babička má narozeniny'], v[1].udalosti.map((u) => u.nazev));
over('narozeniny z členů', ['Narozeniny: Eva'], v[2].udalosti.map((u) => u.nazev));
over('svátek je seznam jmen', true, v.every((d) => Array.isArray(d.svatek)) && v[0].svatek.length > 0);
over('nic navíc ven nejde', true, !/TAJNE|uid|doktor/.test(JSON.stringify(v)) && Object.keys(v[0]).join() === 'datum,svatek,udalosti' && Object.keys(v[0].udalosti[0]).join() === 'cas,nazev');
const otisk = createHash('sha256').update('zkusebni').digest('hex');
over('klíč', [true, false, false, false], ['Bearer zkusebni', 'Bearer jiny', '', `Bearer ${otisk}`].map((h) => spravnyKlic(h, otisk)));
console.log(`${ok} v pořádku, ${chyb} chyb`, '| svátek 17. 12.:', v[0].svatek.join(', '));
if (chyb) process.exit(1);
await import('./pripominky.mjs');

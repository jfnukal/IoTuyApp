// tests/opakovani/spustit.mjs
//
// ZKOUŠKA: OPAKOVANÉ A VÍCEDENNÍ UDÁLOSTI V KALENDÁŘI NA WEBU
//   node tests/opakovani/spustit.mjs
//
// Pouští SKUTEČNÝ `src/utils/recurrenceUtils.ts` a porovnává ho i se `zacatek()`
// z `functions/src/kalendarProjektor.ts` — tablet a projektor musí ukazovat totéž.
// Kalibrace: OPAKOVANI_SOUBOR=<stará verze recurrenceUtils.ts> musí propadnout.

import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { build } from 'esbuild';

const KOREN = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
// Projektor si bere i Firebase a svátky, tady je potřeba jen výpočet dnů
const bezBalicku = {
  name: 'bez-balicku',
  setup(b) {
    b.onResolve({ filter: /^(firebase-|namedays-cs)/ }, (a) => ({ path: a.path, namespace: 'nic' }));
    b.onLoad({ filter: /.*/, namespace: 'nic' }, () => ({
      contents: 'export const onRequest = () => null; export const getNameDay = () => [];',
    }));
  },
};
const nacti = async (soubor) => {
  const prelozeno = await build({
    entryPoints: [soubor],
    bundle: true,
    format: 'esm',
    platform: 'node',
    write: false,
    logLevel: 'silent',
    plugins: [bezBalicku],
  });
  return import(
    'data:text/javascript;base64,' + Buffer.from(prelozeno.outputFiles[0].text).toString('base64')
  );
};
const W = await nacti(process.env.OPAKOVANI_SOUBOR || join(KOREN, 'src', 'utils', 'recurrenceUtils.ts'));
const P = await nacti(join(KOREN, 'functions', 'src', 'kalendarProjektor.ts'));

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

const mistni = (d) => new Date(`${d}T00:00:00`);
const klic = (d) =>
  [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-');
const rada = (od, n) => Array.from({ length: n }, (_, i) => {
  const d = mistni(od);
  d.setDate(d.getDate() + i);
  return klic(d);
});
// Každá událost má vlastní id: stará verze měla paměť podle id a čísla by si pletla
let poradove = 0;
const ud = (date, zbytek = {}) => ({ id: `u${++poradove}`, title: 'U', type: 'family', updatedAt: 1, date, ...zbytek });
const op = (date, recurring, zbytek) =>
  ud(date, { recurring: { endType: 'never', interval: 1, ...recurring }, ...zbytek });
const vDen = (e, d) => W.getEventsForDate([e], mistni(d));
const dny = (e, od, n) => rada(od, n).filter((d) => vDen(e, d).length > 0);
const kona = (e, ...kdy) => kdy.map((d) => vDen(e, d).length);

// 1) opakování
const denne = op('2026-09-01', { frequency: 'daily' });
zkus('denní nekončí po 100 dnech', kona(denne, '2026-08-31', '2026-09-01', '2026-12-09', '2026-12-10', '2031-01-01'), [0, 1, 1, 1, 1]);
const rocne = op('1986-05-05', { frequency: 'yearly' });
zkus('roční nekončí po 4 letech', kona(rocne, '1989-05-05', '2026-05-05', '2026-05-06', '2060-05-05'), [1, 1, 0, 1]);
zkus('měsíční 31.', dny(op('2026-12-31', { frequency: 'monthly', dayOfMonth: 31 }), '2026-12-01', 160), ['2026-12-31', '2027-01-31', '2027-02-28', '2027-03-31', '2027-04-30']);
zkus('měsíční po 4 letech', kona(op('2022-09-10', { frequency: 'monthly', dayOfMonth: 10 }), '2026-08-10', '2026-12-10'), [1, 1]);
zkus('měsíční s jiným dayOfMonth začíná svým dnem', dny(op('2026-12-12', { frequency: 'monthly', dayOfMonth: 5 }), '2026-12-01', 70), ['2026-12-12', '2027-01-05', '2027-02-05']);
zkus('29. února', dny(op('2024-02-29', { frequency: 'yearly' }), '2027-02-20', 20), ['2027-02-28']);
const petkrat = op('2026-09-01', { frequency: 'weekly', daysOfWeek: [2], endType: 'count', endCount: 5 });
zkus('týdně 5×', dny(petkrat, '2026-08-01', 400), ['2026-09-01', '2026-09-08', '2026-09-15', '2026-09-22', '2026-09-29']);
zkus('vlastní dny 3×', dny(op('2026-12-15', { frequency: 'custom', daysOfWeek: [2, 4], endType: 'count', endCount: 3 }), '2026-12-10', 60), ['2026-12-15', '2026-12-17', '2026-12-22']);
zkus('denně 150×', kona(op('2026-09-01', { frequency: 'daily', endType: 'count', endCount: 150 }), '2027-01-28', '2027-01-29'), [1, 0]);
zkus('každé 2 týdny po letech', dny(op('2024-01-02', { frequency: 'biweekly', interval: 2 }), '2026-12-22', 30), ['2026-12-29', '2027-01-12']);
zkus('konec datem včetně', dny(op('2026-12-15', { frequency: 'weekly', daysOfWeek: [2], endType: 'date', endDate: '2026-12-29' }), '2026-12-10', 40), ['2026-12-15', '2026-12-22', '2026-12-29']);
zkus('výjimka', dny(op('2026-12-15', { frequency: 'weekly', daysOfWeek: [2], exceptions: ['2026-12-22'] }), '2026-12-10', 25), ['2026-12-15', '2026-12-29']);
const krouzek = op('2026-12-15', { frequency: 'weekly', daysOfWeek: [2] });
zkus('tvar výskytu', vDen(krouzek, '2026-12-22').map((e) => [e.id, e.date, e.originalEventId, e.isRecurringInstance]), [[`${krouzek.id}_instance_2026-12-22`, '2026-12-22', krouzek.id, true]]);

// 2) vícedenní
const vylet = ud('2026-12-20', { endDate: '2026-12-27' });
zkus('vícedenní všechny dny', dny(vylet, '2026-12-10', 30), rada('2026-12-20', 8));
zkus('vícedenní má pořád stejné id', vDen(vylet, '2026-12-23').map((e) => e.id), [vylet.id]);
for (const endDate of [undefined, null, 'NaN-NaN-NaN', '', { seconds: 1766361600, nanoseconds: 0 }, '2026-12-22', '2026-12-01']) {
  zkus(`jednodenní, endDate ${JSON.stringify(endDate)}`, dny(ud('2026-12-22', { endDate }), '2026-12-01', 400), ['2026-12-22']);
}
const tabor = op('2026-12-18', { frequency: 'biweekly', interval: 2 }, { endDate: '2026-12-20' });
zkus('vícedenní opakovaná', dny(tabor, '2026-12-10', 30), [...rada('2026-12-18', 3), ...rada('2027-01-01', 3)]);
zkus('její druhý výskyt', vDen(tabor, '2027-01-02').map((e) => [e.id, e.date, e.endDate]), [[`${tabor.id}_instance_2027-01-01`, '2027-01-01', '2027-01-03']]);
zkus('„datum do" delší než opakování se nebere', dny(op('2026-12-15', { frequency: 'weekly', daysOfWeek: [2] }, { endDate: '2027-06-30' }), '2026-12-14', 16), ['2026-12-15', '2026-12-22', '2026-12-29']);
for (const date of [undefined, null, '', 'NaN-NaN-NaN', '2026-99-99']) zkus(`vadné datum ${date}`, dny(ud(date), '2026-12-01', 40), []);

// 3) čas v daný den
const cas = (e, d) => W.casVeDni?.(e, mistni(d));
zkus('čas jen první den', ['2026-12-20', '2026-12-21'].map((d) => cas({ ...vylet, time: '10:00' }, d)), ['10:00', '']);
zkus('celodenní nemá čas', cas(ud('2026-12-20', { time: '14:15', isAllDay: true }), '2026-12-20'), '');
zkus('mřížka od 6:00', ['05:59', '06:00', '23:45', '', '9:05'].map((c) => W.jeVMrizce?.(c)), [false, true, true, false, false]);

// 4) totéž co projektor, 700 dní v kuse (i přes změny času)
const okno = rada('2026-01-01', 700);
for (const frequency of ['daily', 'weekly', 'biweekly', 'monthly', 'yearly', 'custom'])
  for (const date of ['2022-03-31', '2024-02-29', '2025-12-07', '2026-10-25'])
    for (const konec of [{ endType: 'never' }, { endType: 'count', endCount: 7 }, { endType: 'date', endDate: '2026-11-30' }])
      for (const vicedenni of [false, true]) {
        const den = Number(date.slice(8));
        const e = op(date, {
          frequency, ...konec, exceptions: ['2026-02-28', '2026-11-01'],
          ...(frequency === 'biweekly' && { interval: 2 }),
          ...(frequency === 'monthly' && { dayOfMonth: den }),
          ...(frequency === 'weekly' && { daysOfWeek: [mistni(date).getDay()] }),
          ...(frequency === 'custom' && { daysOfWeek: [1, 3, mistni(date).getDay()] }),
        });
        if (vicedenni) {
          if (frequency === 'daily') continue;
          const k = mistni(date);
          k.setDate(k.getDate() + 2);
          e.endDate = klic(k);
        }
        zkus(
          `web = projektor: ${frequency} od ${date}, ${konec.endType}${vicedenni ? ', 3 dny' : ''}`,
          okno.filter((d) => (vDen(e, d)[0]?.date ?? null) !== P.zacatek(e, d)),
          []
        );
      }

// Označené svátky: starý klíč (uložený o den dřív) i nový ukazují na správný den
const S = await nacti(join(KOREN, 'src', 'components', 'Widgets', 'Calendar', 'utils', 'oznaceneSvatky.ts'));
zkus('svátek: uloží se místní den', S.klicSvatku(new Date(2026, 11, 24)), '0000-12-24');
for (const d of [new Date(2026, 11, 24), new Date(2026, 6, 5), new Date(2026, 0, 1), new Date(2024, 1, 29), new Date(2026, 2, 1)]) {
  const [novy, stary] = [S.denSvatku(S.klicSvatku(d)), S.denSvatku(d.toISOString().split('T')[0])];
  zkus(`svátek: starý klíč = nový klíč (${novy})`, stary, novy);
}

console.log(`\nCELKEM: ${ok} z ${ok + padlo} v pořádku, ${padlo} padlo\n`);
process.exit(padlo ? 1 : 0);

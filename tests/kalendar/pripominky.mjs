// Zkouška functions/src/pripominky.ts (kdy a komu přijde připomínka) bez internetu
// a bez databáze. Předem přeložit funkce, viz spustit.mjs.
import { createRequire } from 'node:module';
const { splatnePripominky, zacatekVyskytu, prijemci, casUdalosti, zapisOdeslane, klicOdeslani } = createRequire(new URL('../../functions/package.json', import.meta.url))('./lib/pripominky.js');

const { denSvatku, jsouToNarozeninyClena } = createRequire(new URL('../../functions/package.json', import.meta.url))('./lib/daySummary.js');

let ok = 0, chyb = 0;
const over = (co, ma, je) => { if (JSON.stringify(ma) === JSON.stringify(je)) ok++; else { chyb++; console.log('✖', co, '\n  má být', JSON.stringify(ma), '\n  je    ', JSON.stringify(je)); } };
const ms = (iso) => Date.parse(iso);
const MIN = 60_000;
const p = (value, unit, id = 'r', type = 'push') => ({ id, value, unit, type });
const clenove = new Map([['a', 'uA'], ['b', 'uB'], ['c', 'uC']]);

/** Běží jako ostrá funkce každých 5 minut a zapisuje odeslané. Vrací časy (UTC), kdy co přišlo. */
function behej(udalost, od, do_, { zapsano = 0, krok = 5 * MIN, posun = 7000 } = {}) {
  let e = { ...udalost }, zapis = zapsano;
  const prislo = [];
  for (let t = ms(od) + posun; t < ms(do_); t += krok) {
    for (const s of splatnePripominky(e, zapis, t)) {
      const hotovo = [];
      for (const uid of prijemci(e, clenove)) {
        const klic = klicOdeslani(s, uid);
        if ((e.sentReminders || []).includes(klic)) continue;
        hotovo.push(klic);
        prislo.push(`${new Date(t).toISOString().slice(0, 16)} ${s.den} ${uid}`);
      }
      if (hotovo.length) { e = { ...e, sentReminders: zapisOdeslane(e.sentReminders || [], s, hotovo, t) }; zapis = t; }
    }
  }
  return { prislo, e };
}
const zaklad = { title: 'X', type: 'family', familyMemberId: 'a', createdBy: 'uB' };
const r = (recurring) => ({ endType: 'never', interval: 1, ...recurring });

// ── kdy ──
over('jednorázová hodinu předem, jen jednou', ['2026-12-22T13:00 2026-12-22 uA'],
  behej({ ...zaklad, date: '2026-12-22', time: '15:00', reminders: [p(1, 'hours')] }, '2026-12-22T00:00Z', '2026-12-24T00:00Z').prislo);
over('týdenní přijde každý týden', ['2026-12-22T14:00 2026-12-22 uA', '2026-12-29T14:00 2026-12-29 uA', '2027-01-05T14:00 2027-01-05 uA'],
  behej({ ...zaklad, date: '2026-12-22', time: '16:00', recurring: r({ frequency: 'weekly' }), reminders: [p(1, 'hours')] }, '2026-12-21T00:00Z', '2027-01-08T00:00Z').prislo);
over('přes změnu času je to pořád 15:00 v Praze', ['2026-10-18T13:00 2026-10-18 uA', '2026-10-25T14:00 2026-10-25 uA'],
  behej({ ...zaklad, date: '2026-10-18', time: '16:00', recurring: r({ frequency: 'weekly' }), reminders: [p(1, 'hours')] }, '2026-10-17T00:00Z', '2026-10-31T00:00Z').prislo);
over('den předem přes změnu času ve stejnou hodinu', ['2026-10-24T06:00 2026-10-25 uA'],
  behej({ ...zaklad, date: '2026-10-25', isAllDay: true, reminders: [p(1, 'days')] }, '2026-10-20T00:00Z', '2026-10-27T00:00Z').prislo);
over('týden předem u roční', ['2026-12-20T07:00 2026-12-27 uA'],
  behej({ ...zaklad, date: '2020-12-27', isAllDay: true, recurring: r({ frequency: 'yearly' }), reminders: [p(1, 'weeks')] }, '2026-12-01T00:00Z', '2027-01-05T00:00Z').prislo);
over('4 týdny předem přes přelom roku', ['2026-12-08T09:00 2027-01-05 uA'],
  behej({ ...zaklad, date: '2027-01-05', time: '10:00', reminders: [p(4, 'weeks')] }, '2026-12-01T00:00Z', '2027-01-06T00:00Z').prislo);
over('vícedenní připomene jen první den', ['2026-12-22T07:00 2026-12-22 uA'],
  behej({ ...zaklad, date: '2026-12-22', endDate: '2026-12-26', isAllDay: true, time: '21:45', reminders: [p(0, 'ontime')] }, '2026-12-20T00:00Z', '2026-12-29T00:00Z').prislo);
over('výjimka se nepřipomene', ['2026-12-22T15:00 2026-12-22 uA', '2027-01-05T15:00 2027-01-05 uA'],
  behej({ ...zaklad, date: '2026-12-22', time: '16:00', recurring: r({ frequency: 'weekly', exceptions: ['2026-12-29'] }), reminders: [p(0, 'ontime')] }, '2026-12-21T00:00Z', '2027-01-08T00:00Z').prislo);
over('těsně po půlnoci připomene včerejší předstih', ['2026-12-21T23:00 2026-12-22 uA'],
  behej({ ...zaklad, date: '2026-12-22', time: '00:10', reminders: [p(10, 'minutes')] }, '2026-12-21T20:00Z', '2026-12-22T03:00Z').prislo);
over('vynechaný běh nic neztratí', ['2026-12-22T13:06 2026-12-22 uA'],
  behej({ ...zaklad, date: '2026-12-22', time: '15:00', reminders: [p(1, 'hours')] }, '2026-12-22T12:56Z', '2026-12-22T15:00Z', { krok: 10 * MIN, posun: 0 }).prislo);
over('jen e-mail se na telefon neposílá', [], behej({ ...zaklad, date: '2026-12-22', time: '15:00', reminders: [p(1, 'hours', 'r', 'email')] }, '2026-12-22T12:00Z', '2026-12-22T15:00Z').prislo);
for (const spatne of [{ date: 'NaN-NaN-NaN' }, {}, { date: '2026-12-22', reminders: null }, { date: '2026-12-22', reminders: [p(undefined, 'hours')] }]) {
  over('vadná událost nespadne', [], splatnePripominky({ ...zaklad, reminders: [p(1, 'hours')], ...spatne }, 0, ms('2026-12-22T13:00Z')));
}

// ── stejné dny jako kalendář na webu ──
const mesicni = { ...zaklad, date: '2027-01-12', time: '10:00', reminders: [p(0, 'ontime')] };
over('měsíční s jiným dayOfMonth připomene i první den', ['2027-01-12T09:00 2027-01-12 uA', '2027-02-05T09:00 2027-02-05 uA'],
  behej({ ...mesicni, recurring: r({ frequency: 'monthly', dayOfMonth: 5 }) }, '2027-01-01T00:00Z', '2027-02-20T00:00Z').prislo);
over('měsíční s pozdějším dayOfMonth není v prvním měsíci dvakrát', ['2027-01-12T09:00 2027-01-12 uA', '2027-02-20T09:00 2027-02-20 uA'],
  behej({ ...mesicni, recurring: r({ frequency: 'monthly', dayOfMonth: 20 }) }, '2027-01-01T00:00Z', '2027-02-25T00:00Z').prislo);
over('zrušený první den měsíční se nepřipomene', [],
  behej({ ...mesicni, recurring: r({ frequency: 'monthly', dayOfMonth: 5, exceptions: ['2027-01-12'] }) }, '2027-01-01T00:00Z', '2027-02-01T00:00Z').prislo);
const kona = (e, od, n) => Array.from({ length: n }, (_, i) => new Date(ms(`${od}T00:00Z`) + i * 864e5).toISOString().slice(0, 10)).filter((d) => zacatekVyskytu(e, d));
over('„Datum do“ jako konec řady neudělá z týdenní každodenní', ['2026-12-22', '2026-12-29'],
  kona({ date: '2026-12-15', endDate: '2027-06-30', recurring: r({ frequency: 'weekly', daysOfWeek: [2] }) }, '2026-12-20', 14));
over('vícedenní každý týden trvá oba dny', ['2026-12-24', '2026-12-25'],
  kona({ date: '2026-12-17', endDate: '2026-12-18', recurring: r({ frequency: 'weekly' }) }, '2026-12-20', 7));

// ── přesun a přechod ze starých zápisů ──
const presun = behej({ ...zaklad, date: '2026-12-22', time: '15:00', reminders: [p(1, 'days')] }, '2026-12-21T00:00Z', '2026-12-22T00:00Z').e;
over('po přesunu přijde znovu', ['2026-12-28T14:00 2026-12-29 uA'],
  behej({ ...presun, date: '2026-12-29' }, '2026-12-22T00:00Z', '2026-12-30T00:00Z', { zapsano: ms('2026-12-22T00:00Z') }).prislo);
const stara = { ...zaklad, date: '2026-12-22', time: '15:00', reminders: [p(1, 'hours')], sentReminders: ['r'] };
over('odeslané starou verzí před chvílí se neopakuje', [], behej(stara, '2026-12-22T13:03Z', '2026-12-23T00:00Z', { zapsano: ms('2026-12-22T13:00:05Z') }).prislo);
over('starý zápis z jiného data přesunutou událost neumlčí', ['2026-12-22T13:00 2026-12-22 uA'],
  behej(stara, '2026-12-22T00:00Z', '2026-12-23T00:00Z', { zapsano: ms('2026-12-15T10:00Z') }).prislo);
over('opakovaná se starým zápisem jede dál', ['2026-12-29T13:00 2026-12-29 uA'],
  behej({ ...stara, recurring: r({ frequency: 'weekly' }) }, '2026-12-22T13:05Z', '2026-12-30T00:00Z', { zapsano: ms('2026-12-22T13:00:05Z') }).prislo);
const denni = behej({ ...zaklad, date: '2026-01-01', time: '10:00', recurring: r({ frequency: 'daily' }), reminders: [p(0, 'ontime')] }, '2026-11-01T00:00Z', '2026-12-01T00:00Z');
over('denní: 30 připomínek, zápisy nerostou', [30, true], [denni.prislo.length, denni.e.sentReminders.length <= 2]);

// ── komu ──
const komu = (e) => prijemci({ createdBy: 'uB', type: 'family', ...e }, clenove);
over('vybraní mají přednost', ['uA', 'uC'], komu({ familyMemberId: 'b', reminderRecipients: ['a', 'c', 'a'] }));
over('vybraní i u osobní', ['uC'], komu({ type: 'personal', familyMemberId: 'a', reminderRecipients: ['c'] }));
over('vybraní bez účtu → autor', ['uB'], komu({ familyMemberId: 'all', reminderRecipients: ['x'] }));
over('celá rodina všem', ['uA', 'uB', 'uC'], komu({ familyMemberId: 'all', reminderRecipients: [] }));
over('osobní pro celou rodinu jen autorovi', ['uB'], komu({ type: 'personal', familyMemberId: 'all' }));
over('osobní pro jiného člena jen autorovi', ['uB'], komu({ type: 'personal', familyMemberId: 'a' }));
over('jinak ten, pro koho je', ['uA'], komu({ familyMemberId: 'a' }));
over('člen bez účtu → autor', ['uB'], komu({ familyMemberId: 'x' }));

over('celodenní nemá hodinu', [undefined, undefined, '9:05'], [casUdalosti({ isAllDay: true, time: '21:45' }), casUdalosti({ time: '' }), casUdalosti({ time: '9:05' })]);

// Souhrn dne: označené svátky (nový klíč i starý, uložený o den dřív) a narozeniny
over('svátek: nový klíč', '12-24', denSvatku('0000-12-24'));
over('svátek: starý klíč je o den dřív', ['12-24', '01-01', '03-01'], ['2026-12-23', '2025-12-31', '2026-02-28'].map(denSvatku));
over('svátek: nesmysl nespadne', ['', ''], ['', 'NaN-NaN'].map(denSvatku));
over('narozeniny člena se nezdvojí', [true, true, true], [['Adélčiny narozeniny', 'Adélka'], ['Narozeniny Věry', 'Věra'], ['Petr slaví', 'Petr Novák']].map(([n, j]) => jsouToNarozeninyClena(n, [j])));
over('cizí oslava zůstane', [false, false, false], [['Oslava v herně', ['Adélka']], ['Pavel 40', ['Petr']], ['Babička', []]].map(([n, j]) => jsouToNarozeninyClena(n, j)));
console.log(`${ok} v pořádku, ${chyb} chyb`);
process.exit(chyb ? 1 : 0);

// Zkouška funkce netlify/functions/teplota.js bez internetu: Tuya je náhradní.
// Skutečný klíč tu není (repo je veřejné), zkouška si do kopie funkce dá vlastní otisk.
import crypto from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import vm from 'node:vm';

const zdroj = fs.readFileSync(new URL('../../netlify/functions/teplota.js', import.meta.url), 'utf8');
const KLIC = 'klic-jen-pro-zkousku';
const ID = 'moje-id', TAJNE = 'tuya-tajemstvi';
const hex = (t) => crypto.createHash('sha256').update(t).digest('hex');
let ok = 0, chyb = 0;
const over = (co, plati) => { if (plati) ok++; else { chyb++; console.log('✖', co); } };

function priprav({ udaje, spadne } = {}) {
  const volani = [], zaznam = [];
  const cas = { ted: 1_800_000_000_000 };
  class D extends Date { static now() { return cas.ted; } }
  const fetch = async (url, { headers: h }) => {
    const cesta = url.replace('https://openapi.tuyaeu.com', '');
    volani.push(cesta);
    if (spadne) throw new Error('fetch failed tuya-tajemstvi');
    const podpis = crypto.createHmac('sha256', TAJNE)
      .update(ID + (h.access_token || '') + h.t + h.nonce + ['GET', hex(''), '', cesta].join('\n')).digest('hex').toUpperCase();
    over(`podpis ${cesta}`, h.sign === podpis && h.client_id === ID);
    const dej = (r) => ({ json: async () => (r ? { success: true, result: r } : { success: false, code: 1106, msg: 'permission deny' }) });
    if (cesta.startsWith('/v1.0/token')) return dej({ access_token: 'TOKEN' });
    over('token v hlavičce', h.access_token === 'TOKEN');
    return dej(cesta === '/v2.0/cloud/thing/bfb0ff3b441b1fc2ecv8au/shadow/properties' && udaje ? { properties: udaje } : null);
  };
  const m = { exports: {} };
  vm.runInNewContext(zdroj.replace(/(OTISK_KLICE = ')[0-9a-f]{64}/, `$1${hex(KLIC)}`), {
    require: createRequire(import.meta.url), exports: m.exports, module: m, Buffer, AbortSignal, fetch, Date: D,
    process: { env: { TUYA_ACCESS_ID: ` ${ID} `, TUYA_ACCESS_SECRET: TAJNE } }, console: { error: (...a) => zaznam.push(a.join(' ')) },
  });
  const zavolej = async (klic = KLIC, httpMethod = 'GET') => {
    const r = await m.exports.handler({ httpMethod, headers: klic === null ? {} : { authorization: `Bearer ${klic}` } });
    return { kod: r.statusCode, telo: JSON.parse(r.body), text: r.body, hlavicky: r.headers };
  };
  return { zavolej, volani, cas, zaznam };
}
const TED = 1_800_000_000_000, HODINA = 3_600_000;
const senzor = (value = -34, time = TED - HODINA, code = 'va_temperature') => [{ code: 'battery_state', value: 'high', time: TED, dp_id: 4 }, { code, value, time, dp_id: 1 }, { code: 'va_humidity', value: 8120, time: TED }];

{
  const z = priprav({ udaje: senzor() });
  const r = await z.zavolej();
  over('teplota −3,4 a SKUTEČNÝ čas měření', r.kod === 200 && r.telo.teplota === -3.4 && r.telo.kdy === TED - HODINA);
  over('ven jde jen teplota a čas', Object.keys(r.telo).sort().join() === 'kdy,teplota');
  over('do mezipaměti se neukládá', r.hlavicky['Cache-Control'] === 'no-store');
  const n = z.volani.length;
  await z.zavolej(); over('do 5 minut se Tuya neptá', z.volani.length === n);
  z.cas.ted += 5 * 60_000 + 1; await z.zavolej(); over('pak ano', z.volani.length > n);
}
over('jiný název hodnoty', (await priprav({ udaje: senzor(215, TED, 'temp_current') }).zavolej()).telo.teplota === 21.5);
{
  // Nález z kontroly PR #2: senzor zmlkl, Tuya dál vrací poslední hodnotu.
  const z = priprav({ udaje: senzor(-34, TED) });
  over('čerstvá projde', (await z.zavolej()).kod === 200);
  z.cas.ted += 3 * HODINA; const r = await z.zavolej(); over('po 3 hodinách pořád s původním časem', r.kod === 200 && r.telo.kdy === TED);
  z.cas.ted += 4 * HODINA; over('po 7 hodinách už ne', (await z.zavolej()).kod === 503);
  const p = priprav({ udaje: senzor(-34, TED - 6 * HODINA + 60_000) });
  over('těsně před koncem platnosti', (await p.zavolej()).kod === 200);
  p.cas.ted += 2 * 60_000; over('zestárne i v paměti funkce', (await p.zavolej()).kod === 503);
}
for (const [co, klic, metoda, kod] of [['bez klíče', null, 'GET', 401], ['cizí klíč', 'jiny', 'GET', 401], ['otisk místo klíče', hex(KLIC), 'GET', 401], ['POST', KLIC, 'POST', 405]]) {
  const z = priprav({ udaje: senzor() });
  const r = await z.zavolej(klic, metoda);
  over(co, r.kod === kod && r.telo.teplota === undefined && z.volani.length === 0);
}
for (const [co, moznosti] of [
  ['bez času měření', { udaje: senzor(-34, undefined).map(({ time, ...x }) => x) }],
  ['čas v sekundách', { udaje: senzor(-34, TED / 1000) }],
  ['čas z budoucnosti', { udaje: senzor(-34, TED + HODINA) }],
  ['bez teploty', { udaje: [] }],
  ['nesmysl', { udaje: senzor(6553) }],
  ['text místo čísla', { udaje: senzor('') }],
  ['Tuya nedá oprávnění', {}],
  ['výpadek Tuya', { spadne: true }],
]) {
  const z = priprav(moznosti); const r = await z.zavolej();
  over(co, r.kod === 503 && r.telo.teplota === undefined && !r.text.includes('tuya') && z.zaznam.length === 1);
}
over('v repu je jen otisk', /OTISK_KLICE = '[0-9a-f]{64}'/.test(zdroj));
console.log(`${ok} v pořádku, ${chyb} chyb`);
process.exit(chyb ? 1 : 0);

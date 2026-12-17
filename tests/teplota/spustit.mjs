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

function priprav({ detail, stav, spadne } = {}) {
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
    return cesta.endsWith('/status') ? dej(stav) : dej(detail);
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
const SENZOR = [{ code: 'battery_state', value: 'high' }, { code: 'va_temperature', value: -34 }, { code: 'va_humidity', value: 8120 }];

{
  const z = priprav({ detail: { online: true, status: SENZOR, local_key: 'TAJNY', ip: '1.2.3.4', lat: '49' } });
  const r = await z.zavolej();
  over('teplota −3,4', r.kod === 200 && r.telo.teplota === -3.4 && r.telo.kdy === z.cas.ted);
  over('ven jde jen teplota a čas', Object.keys(r.telo).sort().join() === 'kdy,teplota');
  over('do mezipaměti se neukládá', r.hlavicky['Cache-Control'] === 'no-store');
  const n = z.volani.length;
  await z.zavolej(); over('do 5 minut se Tuya neptá', z.volani.length === n);
  z.cas.ted += 5 * 60_000 + 1; await z.zavolej(); over('pak ano', z.volani.length > n);
}
for (const [co, klic, metoda, kod] of [['bez klíče', null, 'GET', 401], ['cizí klíč', 'jiny', 'GET', 401], ['otisk místo klíče', hex(KLIC), 'GET', 401], ['POST', KLIC, 'POST', 405]]) {
  const z = priprav({ detail: { online: true, status: SENZOR } });
  const r = await z.zavolej(klic, metoda);
  over(co, r.kod === kod && r.telo.teplota === undefined && z.volani.length === 0);
}
{
  const z = priprav({ detail: null, stav: [{ code: 'temp_current', value: 215 }] });
  over('detail nejde → stav', (await z.zavolej()).telo.teplota === 21.5);
}
for (const [co, moznosti] of [
  ['odpojený senzor', { detail: { online: false, status: SENZOR }, stav: SENZOR }],
  ['bez teploty', { detail: { online: true, status: [] } }],
  ['nesmysl', { detail: { online: true, status: [{ code: 'va_temperature', value: 6553 }] } }],
  ['text místo čísla', { detail: { online: true, status: [{ code: 'va_temperature', value: '' }] } }],
  ['výpadek Tuya', { spadne: true }],
]) {
  const z = priprav(moznosti); const r = await z.zavolej();
  over(co, r.kod === 503 && r.telo.teplota === undefined && !r.text.includes('tuya') && z.zaznam.length === 1);
}
over('v repu je jen otisk', /OTISK_KLICE = '[0-9a-f]{64}'/.test(zdroj));
console.log(`${ok} v pořádku, ${chyb} chyb`);
process.exit(chyb ? 1 : 0);

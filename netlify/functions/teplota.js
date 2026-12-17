// Venkovní teplota pro aplikaci Fuki Kino v projektoru.
//
// Projektor nemá Google přihlášení, takže neumí projít přes protect() jako ostatní funkce.
// Prokazuje se vlastním klíčem v hlavičce Authorization. Repo je veřejné, proto je tu jen
// otisk klíče (SHA-256): z něj se klíč zjistit nedá. Nový klíč = nový otisk.
//
// Funkce umí jedinou věc: přečíst jeden senzor. Adresu zařízení si volající zvolit nemůže,
// nic neovládá a ven jde jen teplota. Místo env proměnné je otisk v kódu, ať se v Netlify
// nemusí nic nastavovat.
const crypto = require('crypto');

const OTISK_KLICE = 'd5c141a0627583da923a14ece011f30e3394d266906f3bbc2682cd72f0f5213e';
const SENZOR = 'bfb0ff3b441b1fc2ecv8au'; // stejný jako OUTDOOR_TEMP_SENSOR_ID ve WeatherMiniWidget.tsx
const TUYA = 'https://openapi.tuyaeu.com';
const KODY_TEPLOTY = ['va_temperature', 'temp_current', 'temperature', 'temp_value']; // jako getTemperature()
const PAMET_MS = 5 * 60 * 1000; // ať se Tuya neptá při každém volání

let pamet = null; // { teplota, kdy }

const otisk = (text) => crypto.createHash('sha256').update(text).digest();

function spravnyKlic(event) {
  const hlavicka = event.headers?.authorization || event.headers?.Authorization || '';
  const klic = /^Bearer\s+(\S+)$/i.exec(hlavicka)?.[1] || '';
  return crypto.timingSafeEqual(otisk(klic), Buffer.from(OTISK_KLICE, 'hex'));
}

// GET na Tuya API, podpis stejný jako v get-devices-status.js
async function tuya(cesta, token = '') {
  const id = (process.env.TUYA_ACCESS_ID || '').trim();
  const tajemstvi = (process.env.TUYA_ACCESS_SECRET || '').trim();
  if (!id || !tajemstvi) throw new Error('Chybí přístup k Tuya');
  const t = Date.now().toString();
  const nonce = crypto.randomUUID();
  const text = id + token + t + nonce + ['GET', otisk('').toString('hex'), '', cesta].join('\n');
  const odpoved = await fetch(TUYA + cesta, {
    headers: {
      client_id: id, t, nonce, sign_method: 'HMAC-SHA256',
      sign: crypto.createHmac('sha256', tajemstvi).update(text).digest('hex').toUpperCase(),
      ...(token && { access_token: token }),
    },
    signal: AbortSignal.timeout(4000),
  });
  const data = await odpoved.json();
  if (!data.success) throw new Error(`Tuya ${data.code}: ${data.msg}`);
  return data.result;
}

async function zmer() {
  if (pamet && Date.now() - pamet.kdy < PAMET_MS) return pamet;
  const { access_token: token } = await tuya('/v1.0/token?grant_type=1');
  let stav;
  try {
    const detail = await tuya(`/v1.0/devices/${SENZOR}`, token);
    // Odpojený senzor drží v Tuya poslední hodnotu. Ta by se vydávala za dnešní.
    if (detail.online === false) throw Object.assign(new Error('Senzor je odpojený'), { odpojeny: true });
    stav = detail.status;
  } catch (error) {
    if (error.odpojeny) throw error;
  }
  if (!Array.isArray(stav)) stav = await tuya(`/v1.0/devices/${SENZOR}/status`, token);
  const hodnota = KODY_TEPLOTY.map((kod) => stav.find((s) => s.code === kod)).find(Boolean)?.value;
  const teplota = hodnota / 10;
  if (typeof hodnota !== 'number' || teplota < -60 || teplota > 60) throw new Error('Senzor nehlásí teplotu');
  pamet = { teplota, kdy: Date.now() };
  return pamet;
}

const odpoved = (statusCode, telo) => ({
  statusCode,
  headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  body: JSON.stringify(telo),
});

exports.handler = async (event) => {
  if (event.httpMethod !== 'GET') return odpoved(405, { chyba: 'Jen GET' });
  if (!spravnyKlic(event)) return odpoved(401, { chyba: 'Neplatný klíč' });
  try {
    return odpoved(200, await zmer());
  } catch (error) {
    // Podrobnosti jen do záznamu Netlify, ven ne.
    console.error('Teplota pro projektor:', error.message);
    return odpoved(503, { chyba: 'Teplota teď není k dispozici' });
  }
};

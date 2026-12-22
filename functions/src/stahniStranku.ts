// /functions/src/stahniStranku.ts
// Stažení cizí stránky (recepty) tak, aby funkce nešla použít k ničemu jinému:
// jen veřejné adresy (hlídá se i každé přesměrování), omezená velikost a čas.
import { lookup } from 'dns/promises';
import { BlockList, isIPv4 } from 'net';

const LIMIT_MS = 10_000;
const MAX_BAJTU = 2 * 1024 * 1024;
const MAX_PRESMEROVANI = 5;

// Dva seznamy, ať pravidlo pro IPv6 omylem nezakáže všechny IPv4 adresy.
const neverejneV4 = new BlockList();
for (const [sit, bity] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], // sem patří i metadata serveru Google
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15],
  ['224.0.0.0', 4], ['240.0.0.0', 4],
] as const) neverejneV4.addSubnet(sit, bity, 'ipv4');
const neverejneV6 = new BlockList();
for (const [sit, bity] of [
  ['::', 127], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8],
] as const) neverejneV6.addSubnet(sit, bity, 'ipv6');

/** IPv4 zapsanou jako ::ffff:… porovná BlockList s pravidly pro IPv4 sám. */
export const jeVerejna = (ip: string): boolean =>
  isIPv4(ip)
    ? !neverejneV4.check(ip, 'ipv4')
    : !neverejneV6.check(ip, 'ipv6') && !neverejneV4.check(ip, 'ipv6');

async function overAdresu(url: URL): Promise<void> {
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('nepodporovaná adresa');
  const adresy = await lookup(url.hostname.replace(/^\[|\]$/g, ''), { all: true });
  if (!adresy.every((a) => jeVerejna(a.address))) throw new Error('adresa není veřejná');
}

/** Text stránky. Z přerostlé stránky jen začátek, recept bývá nahoře. */
export async function stahniStranku(adresa: string, hlavicky: Record<string, string>): Promise<string> {
  const signal = AbortSignal.timeout(LIMIT_MS);
  let url = new URL(adresa);
  for (let i = 0; i <= MAX_PRESMEROVANI; i++) {
    await overAdresu(url);
    const res = await fetch(url, { headers: hlavicky, signal, redirect: 'manual' });
    const kam = res.headers.get('location');
    if (res.status >= 300 && res.status < 400 && kam) {
      await res.body?.cancel();
      url = new URL(kam, url);
      continue;
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    if (!res.body) return '';

    const ctecka = res.body.getReader();
    const kusy: Uint8Array[] = [];
    let bajtu = 0;
    while (bajtu < MAX_BAJTU) {
      const { done, value } = await ctecka.read();
      if (done) break;
      kusy.push(value);
      bajtu += value.byteLength;
    }
    if (bajtu >= MAX_BAJTU) await ctecka.cancel();
    return new TextDecoder().decode(Buffer.concat(kusy).subarray(0, MAX_BAJTU));
  }
  throw new Error('příliš mnoho přesměrování');
}

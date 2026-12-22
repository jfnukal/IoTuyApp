// /functions/src/pripominky.ts
// Kdy a komu poslat připomínku události. Čistá logika bez databáze,
// zkouší ji tests/kalendar/pripominky.mjs. Odesílá checkReminders v index.ts.
import { zacatek, type Udalost } from './kalendarProjektor';

const DEN_MS = 86_400_000;
/** Jak dlouho po svém čase smí připomínka ještě odejít (funkce běží každých 5 minut). */
const OKNO_MS = 15 * 60 * 1000;

interface Pripominka {
  id: string;
  value: number;
  unit: string;
  type?: string;
}
export interface UdalostSPripominkou extends Udalost {
  createdBy?: string;
  userId?: string;
  familyMemberId?: string;
  reminderRecipients?: string[];
  reminders?: Pripominka[] | null;
  sentReminders?: string[];
}
export interface SplatnaPripominka {
  id: string;
  /** Den výskytu, u opakované události ne den začátku řady. */
  den: string;
  /** Kdy měla odejít (ms). Po přesunu události vyjde jinak, takže přijde znovu. */
  kdy: number;
}

// Offset zóny Europe/Prague vůči UTC v daném okamžiku (ms).
// Řeší letní/zimní čas přesně — včetně přechodů poslední neděli v březnu a říjnu.
function pragueOffsetMs(ts: number): number {
  const dtf = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Europe/Prague',
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
    hour12: false,
  });
  const parts: Record<string, string> = {};
  for (const p of dtf.formatToParts(new Date(ts))) parts[p.type] = p.value;
  const asUtc = Date.UTC(
    Number(parts.year), Number(parts.month) - 1, Number(parts.day),
    Number(parts.hour) % 24, Number(parts.minute), Number(parts.second)
  );
  return asUtc - ts;
}

// Převede pražský lokální čas na UTC timestamp.
function pragueTimeToUtc(
  year: number, month: number, day: number,
  hours: number, minutes: number
): number {
  const utcGuess = Date.UTC(year, month - 1, day, hours, minutes, 0, 0);
  // druhá iterace zpřesňuje výsledek těsně kolem přechodu času
  let ts = utcGuess - pragueOffsetMs(utcGuess);
  ts = utcGuess - pragueOffsetMs(ts);
  return ts;
}

export const denVPraze = (ts: number): string =>
  new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Prague' }).format(ts);

const posunDen = (den: string, o: number): string =>
  new Date(Date.parse(`${den}T00:00:00Z`) + o * DEN_MS).toISOString().slice(0, 10);

/** Formulář ukládá čas i k celodenní události, proto rozhoduje isAllDay. */
export const casUdalosti = (e: Udalost): string | undefined =>
  !e.isAllDay && typeof e.time === 'string' && /^\d{1,2}:\d{2}/.test(e.time) ? e.time : undefined;

/**
 * Den, kdy začal výskyt, který v tenhle den trvá. Jako zacatek() v kalendarProjektor.ts,
 * ale ve dvou věcech se drží kalendáře na webu (src/utils/recurrenceUtils.ts):
 */
export function zacatekVyskytu(e: Udalost, den: string): string | null {
  const r = e.recurring;
  if (!r?.frequency) return zacatek(e, den);
  const od = String(e.date).slice(0, 10);

  // 1. „Datum do“ delší než samotné opakování je omyl (nejspíš měl být konec řady),
  //    jinak by se týdenní kroužek konal každý den.
  const krok = Math.max(r.frequency === 'biweekly' ? 2 : 1, Math.floor(Number(r.interval)) || 1);
  const obdobi = ({ daily: 1, monthly: 28, yearly: 365 } as Record<string, number>)[r.frequency] ?? 7;
  const delka = (Date.parse(String(e.endDate).slice(0, 10)) - Date.parse(od)) / DEN_MS;
  const u: Udalost = delka >= obdobi * krok ? { ...e, endDate: undefined } : e;

  const start = zacatek(u, den);
  if (r.frequency !== 'monthly' || (start && start.slice(0, 7) !== od.slice(0, 7))) return start;
  // 2. První měsíc platí vždy den události, i když se dayOfMonth liší.
  return zacatek({ ...u, recurring: { ...r, dayOfMonth: undefined } }, den) === od ? od : null;
}

const JEDNOTKY: Record<string, number> = {
  minutes: 60 * 1000,
  hours: 60 * 60 * 1000,
  days: DEN_MS,
  weeks: 7 * DEN_MS,
};
const predstihMs = (p: Pripominka): number =>
  p.unit in JEDNOTKY ? Number(p.value) * JEDNOTKY[p.unit] : 0;

function kdyPripomenout(den: string, cas: string | undefined, p: Pripominka): number {
  const [year, month, day] = den.split('-').map(Number);
  // celodenní událost → připomínka se počítá od 8:00
  const [hours, minutes] = cas ? cas.split(':').map(Number) : [8, 0];
  // Dny a týdny po dnech v kalendáři, ať přes změnu času nevyjde o hodinu vedle.
  if (p.unit === 'days' || p.unit === 'weeks') {
    return pragueTimeToUtc(year, month, day - predstihMs(p) / DEN_MS, hours, minutes);
  }
  return pragueTimeToUtc(year, month, day, hours, minutes) - predstihMs(p);
}

/** Připomínky, které mají odejít teď. `zapsano` = kdy se dokument události naposled změnil. */
export function splatnePripominky(e: UdalostSPripominkou, zapsano: number, ted: number): SplatnaPripominka[] {
  const splatne: SplatnaPripominka[] = [];
  for (const p of e.reminders || []) {
    if (p.type !== 'push' && p.type !== 'both') continue;
    const predstih = predstihMs(p);
    if (!Number.isFinite(predstih)) continue;
    const okolo = denVPraze(ted + predstih);
    for (const den of [-1, 0, 1].map((o) => posunDen(okolo, o))) {
      if (zacatekVyskytu(e, den) !== den) continue; // vícedenní připomene jen první den
      const kdy = kdyPripomenout(den, casUdalosti(e), p);
      if (!(ted >= kdy && ted < kdy + OKNO_MS)) continue;
      // Do 12/2026 se zapisovalo jen holé id. Pro tenhle výskyt platí, jen když
      // zápis proběhl až po jeho čase; starší patří minulému výskytu nebo datu.
      if (e.sentReminders?.includes(p.id) && zapsano >= kdy) continue;
      splatne.push({ id: p.id, den, kdy });
    }
  }
  return splatne;
}

export const klicOdeslani = (p: SplatnaPripominka, authUid: string): string => `${p.id}@${p.kdy}@${authUid}`;

/** Nový obsah sentReminders. Klíče starší než den už nic nehlídají, jen by přibývaly. */
export function zapisOdeslane(dosud: string[], p: SplatnaPripominka, noveKlice: string[], ted: number): string[] {
  return [
    ...dosud.filter((k) => {
      const kdy = /@(\d+)@/.exec(k);
      return k !== p.id && (!kdy || Number(kdy[1]) > ted - DEN_MS);
    }),
    ...noveKlice,
  ];
}

/**
 * Komu připomínka patří (authUid). Vybraní příjemci mají přednost. Bez výběru osobní
 * událost jen autorovi, událost celé rodiny všem, jinak tomu, pro koho je.
 */
export function prijemci(e: UdalostSPripominkou, clenove: Map<string, string>): string[] {
  const autor = e.createdBy || e.userId;
  const vybrani = Array.isArray(e.reminderRecipients) ? e.reminderRecipients : [];
  let komu: Array<string | undefined>;
  if (vybrani.length > 0) komu = vybrani.map((id) => clenove.get(id));
  else if (e.type === 'personal') komu = [autor];
  // Prázdné „Pro koho“ formulář ukazuje jako Celá rodina.
  else if (!e.familyMemberId || e.familyMemberId === 'all') komu = [...clenove.values()];
  else komu = [clenove.get(e.familyMemberId)];
  const ucty = [...new Set(komu.filter((u): u is string => !!u))];
  return ucty.length > 0 || !autor ? ucty : [autor];
}

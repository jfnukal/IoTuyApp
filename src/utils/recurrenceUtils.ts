// src/utils/recurrenceUtils.ts
// Kdy se událost koná. Počítá se přímo pro daný den, ne postupně od začátku řady,
// takže „nikdy nekončí" opravdu nekončí a „po N opakováních" skončí po N.
// Stejná pravidla má zacatekVyskytu ve functions/src/pripominky.ts (jiný balíček,
// nejde sdílet). Kdo mění jedno, ať upraví i druhé a pustí test:opakovani a test:kalendar.
// kalendarProjektor.ts se liší ve dvou vzácných případech (dlouhé „Datum do" u opakované
// události, měsíční událost s jiným dnem než datum začátku).
import type { CalendarEventData, RecurringPattern } from '../types';

const DEN_MS = 86_400_000;

/**
 * Formátuje datum jako YYYY-MM-DD (místně, ne v UTC)
 */
export function formatDateKey(date: Date): string {
  const year = date.getFullYear().toString().padStart(4, '0');
  const month = (date.getMonth() + 1).toString().padStart(2, '0');
  const day = date.getDate().toString().padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Vrátí YYYY-MM-DD, nebo null. V databázi leží u starších událostí v endDate
 * i Firestore Timestamp a text 'NaN-NaN-NaN'.
 */
export function platneDatum(hodnota: unknown): string | null {
  const m = typeof hodnota === 'string' ? /^\d{4}-\d{2}-\d{2}/.exec(hodnota) : null;
  return m && !Number.isNaN(Date.parse(m[0])) ? m[0] : null;
}

// Dny se počítají jako čísla, takže do nich nemluví pásmo ani změna času.
const cislo = (d: string): number => Math.round(Date.parse(`${d}T00:00:00Z`) / DEN_MS);
const text = (n: number): string => new Date(n * DEN_MS).toISOString().slice(0, 10);
const denTydne = (n: number): number => (n + 4) % 7; // 1. 1. 1970 byl čtvrtek
const pondeli = (n: number): number => n - ((denTydne(n) + 6) % 7);
const delkaMesice = (r: number, m: number): number => new Date(Date.UTC(r, m, 0)).getUTCDate();

const krokOpakovani = (r: RecurringPattern): number => {
  const krok = Math.max(1, Math.floor(Number(r.interval)) || 1);
  return r.frequency === 'biweekly' ? Math.max(2, krok) : krok;
};

/** Začíná výskyt opakované události v tenhle den? */
function zacina(od: string, r: RecurringPattern, den: string): boolean {
  if (den < od || r.exceptions?.includes(den)) return false;
  const konec = r.endType === 'date' ? platneDatum(r.endDate) : null;
  if (konec && den > konec) return false;

  const krok = krokOpakovani(r);
  const a = cislo(od);
  const b = cislo(den);
  let poradi: number; // kolikátý výskyt to je, od nuly

  if (r.frequency === 'daily') {
    if ((b - a) % krok) return false;
    poradi = (b - a) / krok;
  } else if (r.frequency === 'monthly' || r.frequency === 'yearly') {
    const [r1, m1, d1] = od.split('-').map(Number);
    const [r2, m2, d2] = den.split('-').map(Number);
    const rocne = r.frequency === 'yearly';
    if (rocne && m1 !== m2) return false;
    const rozdil = rocne ? r2 - r1 : (r2 - r1) * 12 + m2 - m1;
    if (rozdil % krok) return false;
    // Den, který v měsíci není (31., 29. 2.), připadne na poslední.
    // První výskyt je vždy den události, i když se dayOfMonth liší.
    const cil = (rocne ? 0 : Number(r.dayOfMonth)) || d1;
    if (rozdil === 0 ? den !== od : d2 !== Math.min(cil, delkaMesice(r2, m2))) return false;
    poradi = rozdil / krok;
  } else {
    const dny = r.daysOfWeek?.length ? r.daysOfWeek : [denTydne(a)];
    if (((pondeli(b) - pondeli(a)) / 7) % krok || !dny.includes(denTydne(b))) return false;
    poradi = 0;
    if (r.endType === 'count') {
      for (let n = a; n < b; n++) {
        if (((pondeli(n) - pondeli(a)) / 7) % krok === 0 && dny.includes(denTydne(n))) poradi++;
      }
    }
  }
  return !(r.endType === 'count' && Number(r.endCount) > 0 && poradi >= Number(r.endCount));
}

/** O kolik dní trvá výskyt déle než jeden den. */
function delkaNavic(event: CalendarEventData): number {
  const delka = Math.max(0, cislo(platneDatum(event.endDate) ?? event.date) - cislo(event.date));
  const r = event.recurring;
  if (!r || !r.frequency) return delka;
  // „Datum do" delší než samotné opakování je omyl (nejspíš měl být konec řady),
  // jinak by týdenní kroužek svítil každý den.
  const obdobi: Record<string, number> = { daily: 1, monthly: 28, yearly: 365 };
  return delka < (obdobi[r.frequency] ?? 7) * krokOpakovani(r) ? delka : 0;
}

/** Den, kdy začal výskyt, který v tenhle den trvá. Při překryvu ten nejnovější. */
function zacatekVyskytu(event: CalendarEventData, den: string, delka: number): string | null {
  const od = event.date;
  if (den < od) return null;
  const r = event.recurring;
  if (!r || !r.frequency) return cislo(den) <= cislo(od) + delka ? od : null;
  for (let n = cislo(den); n >= Math.max(cislo(od), cislo(den) - delka); n--) {
    const zkus = text(n);
    if (zacina(od, r, zkus)) return zkus;
  }
  return null;
}

// ==================== VEŘEJNÉ API ====================

/**
 * Získá všechny události pro konkrétní den (včetně opakovaných a vícedenních).
 * Vícedenní se vrací pro každý den, kdy trvá, pokaždé se stejným id.
 */
export function getEventsForDate(
  events: CalendarEventData[],
  date: Date
): CalendarEventData[] {
  const den = formatDateKey(date);
  const result: CalendarEventData[] = [];

  for (const event of events) {
    if (platneDatum(event.date) !== event.date || den < event.date) continue;
    const delka = delkaNavic(event);
    const zacatek = zacatekVyskytu(event, den, delka);
    if (!zacatek) continue;

    if (event.recurring && event.recurring.frequency) {
      result.push({
        ...event,
        id: `${event.id}_instance_${zacatek}`,
        date: zacatek,
        ...(delka > 0 && { endDate: text(cislo(zacatek) + delka) }),
        isRecurringInstance: true,
        originalEventId: event.id,
      });
    } else {
      result.push(event);
    }
  }

  return result;
}

/**
 * Čas začátku události v daný den. Celodenní ho nemá (starší mají v databázi
 * předvyplněný nesmysl) a vícedenní ho má jen první den.
 */
export function casVeDni(event: CalendarEventData, date: Date): string {
  return !event.isAllDay && event.date === formatDateKey(date) ? event.time || '' : '';
}

/** Vejde se čas do hodinové mřížky 6:00–23:59? Ostatní patří do „celý den". */
export function jeVMrizce(cas: string): boolean {
  return /^(0[6-9]|1\d|2[0-3]):/.test(cas);
}

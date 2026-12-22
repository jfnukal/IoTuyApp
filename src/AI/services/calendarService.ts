// src/AI/services/calendarService.ts
// Cache dat z CalendarProvider + handlery pro Gemini function calling

import type { CalendarEventData, Nameday } from '../../types/index';
import type { FamilyMember } from '../../types/index';
import { casVeDni, getEventsForDate } from '../../utils/recurrenceUtils';

// ==================== CACHE ====================

let eventsCache: CalendarEventData[] = [];
let namedaysCache: Nameday[] = [];     // plný seznam jmenin (celý rok)
let familyMembersCache: FamilyMember[] = [];

type AddEventFn = (
  event: Omit<CalendarEventData, 'id' | 'userId' | 'createdAt' | 'updatedAt'>
) => Promise<void>;

let addEventHandler: AddEventFn | null = null;

// ==================== SYNC Z REACTU ====================

export const syncEvents = (events: CalendarEventData[]) => {
  eventsCache = events;
};

export const syncNamedays = (namedays: Nameday[]) => {
  namedaysCache = namedays;
};

export const syncFamilyMembers = (members: FamilyMember[]) => {
  familyMembersCache = members;
};

export const registerAddEventHandler = (fn: AddEventFn) => {
  addEventHandler = fn;
};

// ==================== HELPERS ====================

const isSameDay = (a: Date, b: Date) =>
  a.getDate() === b.getDate() &&
  a.getMonth() === b.getMonth() &&
  a.getFullYear() === b.getFullYear();

const formatDateCz = (date: Date) =>
  date.toLocaleDateString('cs-CZ', {
    weekday: 'long', day: 'numeric', month: 'long',
  });

const parseDate = (input: string): Date => {
  if (input === 'today' || input === 'dnes') return new Date();
  if (input === 'tomorrow' || input === 'zítra') {
    const d = new Date(); d.setDate(d.getDate() + 1); return d;
  }
  // YYYY-MM-DD — new Date('2026-05-08') parsuje jako UTC půlnoc → timezone shift
  // Proto parsujeme ručně jako lokální datum
  if (/^\d{4}-\d{2}-\d{2}$/.test(input)) {
    const [y, m, d] = input.split('-').map(Number);
    return new Date(y, m - 1, d);
  }
  // D.M. nebo D.M.YYYY
  const dot = input.match(/^(\d{1,2})\.(\d{1,2})\.?(\d{4})?$/);
  if (dot) {
    const year = dot[3] ? parseInt(dot[3]) : new Date().getFullYear();
    return new Date(year, parseInt(dot[2]) - 1, parseInt(dot[1]));
  }
  return new Date(input);
};

// ==================== API PRO GEMINI ====================

/** Vrátí události v rozmezí dnešek + N dní */
export const getCalendarEvents = (daysAhead = 7, fromDateStr?: string): string => {
  const from = fromDateStr ? parseDate(fromDateStr) : new Date();
  from.setHours(0, 0, 0, 0);

  // Den po dni, ať asistent zná i opakované události. Vícedenní se řekne jen první den.
  const lines: string[] = [];
  let vcera = new Set<string>();
  for (let i = 0; i <= daysAhead; i++) {
    const den = new Date(from);
    den.setDate(from.getDate() + i);
    const denne = getEventsForDate(eventsCache, den);
    denne
      .filter(ev => !vcera.has(ev.id))
      .map(ev => ({ cas: casVeDni(ev, den), title: ev.title }))
      .sort((a, b) => a.cas.localeCompare(b.cas))
      .forEach(({ cas, title }) =>
        lines.push(`${formatDateCz(den)}${cas ? ` v ${cas}` : ''}: ${title}`)
      );
    vcera = new Set(denne.map(ev => ev.id));
  }

  if (lines.length === 0) {
    return daysAhead <= 1
      ? 'Dnes nemáte žádné události.'
      : `V příštích ${daysAhead} dnech nemáte žádné události.`;
  }

  return lines.join('. ');
};

/** Vrátí kdo má svátek v daný den */
export const getNameday = (dateStr: string): string => {
  const date = parseDate(dateStr);
  const month = date.getMonth() + 1; // 1–12
  const day = date.getDate();

  const found = namedaysCache.find(n => {
    const d = new Date(n.date);
    return d.getMonth() + 1 === month && d.getDate() === day;
  });

  if (!found || found.names.length === 0) {
    return `${formatDateCz(date)} nemá nikdo svátek.`;
  }

  const names = found.names.join(' a ');
  const prefix = isSameDay(date, new Date())
    ? 'Dnes má svátek'
    : `${formatDateCz(date)} má svátek`;

  // Zkontroluj, jestli někdo z rodiny má svátek
  const family = familyMembersCache.filter(m =>
    found.names.some(n => m.name.toLowerCase().includes(n.toLowerCase()))
  );
  const familyNote = family.length > 0
    ? ` — a to je ${family.map(m => m.name).join(' a ')} z vaší rodiny!`
    : '';

  return `${prefix} ${names}${familyNote}`;
};

/** Přidá událost do kalendáře */
export const addCalendarEvent = async (
  title: string,
  dateStr: string,
  time?: string,
  memberName?: string,
): Promise<string> => {
  if (!addEventHandler) {
    console.error('[CalendarService] addEventHandler není registrován — CalendarBridge nenačten?');
    return 'Chyba: kalendář není propojen.';
  }

  const date = parseDate(dateStr);
  if (isNaN(date.getTime())) return `Nerozuměl jsem datu "${dateStr}".`;

  // Lokální datum (ne UTC) — toISOString() by posunul den zpět v CET
  const isoDate = [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0'),
  ].join('-');
  const description = memberName ? `Pro: ${memberName}` : undefined;

  const eventPayload: Record<string, any> = {
    title,
    date: isoDate,
    endDate: isoDate,
    type: 'family',
    color: '#667eea',
    isAllDay: !time,
    ...(time        && { time }),
    ...(description && { description }),
  };

  console.log('[CalendarService] Přidávám událost:', eventPayload);

  try {
    await addEventHandler(eventPayload as any);
  } catch (err) {
    console.error('[CalendarService] Chyba při zápisu události:', err);
    return `Nepodařilo se přidat událost: ${(err as Error).message}`;
  }

  const timeStr = time ? ` v ${time}` : '';
  const memberStr = memberName ? ` pro ${memberName}` : '';

  // Relativní čas — žena ví jestli je to za 3 dny nebo za rok
  const todayMidnight = new Date(); todayMidnight.setHours(0, 0, 0, 0);
  const daysDiff = Math.round((date.getTime() - todayMidnight.getTime()) / 86400000);
  const relativeStr =
    daysDiff < 0  ? `${Math.abs(daysDiff)} dní zpět` :
    daysDiff === 0 ? 'dnes' :
    daysDiff === 1 ? 'zítra' :
    daysDiff === 2 ? 'pozítří' :
    daysDiff < 7  ? `za ${daysDiff} dní` :
    daysDiff < 14 ? 'příští týden' :
    daysDiff < 31 ? `za ${Math.round(daysDiff / 7)} týdny` :
    daysDiff < 60 ? 'příští měsíc' :
    `za ${Math.round(daysDiff / 30)} měsíce`;

  return `Přidáno: ${title}${memberStr} — ${formatDateCz(date)}${timeStr} (${relativeStr}).`;
};

/** Vrátí narozeniny z rodiny v daném rozmezí */
export const getUpcomingBirthdays = (daysAhead = 30): string => {
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const upcoming = familyMembersCache
    .filter(m => m.birthday)
    .map(m => {
      const bday = new Date(m.birthday!);
      const thisYear = new Date(today.getFullYear(), bday.getMonth(), bday.getDate());
      if (thisYear < today) thisYear.setFullYear(today.getFullYear() + 1);
      const diff = Math.round((thisYear.getTime() - today.getTime()) / 86400000);
      return { name: m.name, date: thisYear, daysUntil: diff };
    })
    .filter(b => b.daysUntil <= daysAhead)
    .sort((a, b) => a.daysUntil - b.daysUntil);

  if (upcoming.length === 0) return `V příštích ${daysAhead} dnech nikdo nemá narozeniny.`;

  return upcoming.map(b =>
    b.daysUntil === 0
      ? `Dnes má narozeniny ${b.name}!`
      : `Za ${b.daysUntil} dní má narozeniny ${b.name} (${formatDateCz(b.date)}).`
  ).join(' ');
};

// src/components/Widgets/Calendar/utils/opakovaneUdalosti.ts
import type { CalendarEventData } from '../../../../types/index';
import type { RecurringEditAction } from '../RecurringEditDialog';
import { formatDateKey } from '../../../../utils/recurrenceUtils';

// Na zápis se nikde nečeká: bez internetu by se příslib nevyřešil, dokud se síť
// nevrátí, a formulář by visel. Hlásí se jen skutečně odmítnutý zápis.
export const ohlasNeulozeno = (error: unknown) => {
  console.error('Událost se neuložila:', error);
  alert('Změnu v kalendáři se nepodařilo uložit. Zkus to prosím znovu.');
};

/** K výskytu opakované události najde její řadu, ostatní vrátí beze změny. */
export const radaUdalosti = (
  events: CalendarEventData[],
  event: CalendarEventData
): CalendarEventData =>
  events.find((e) => e.id === (event.originalEventId || event.id)) || event;

/** Smaže jeden výskyt, tento a budoucí, nebo celou řadu. */
export const smazVyskyt = (
  action: RecurringEditAction,
  event: CalendarEventData,
  events: CalendarEventData[],
  updateEvent: (id: string, updates: Partial<CalendarEventData>) => Promise<void>,
  deleteEvent: (id: string) => unknown
) => {
  const rada = radaUdalosti(events, event);
  const id = event.originalEventId || event.id;

  if (action === 'all') {
    if (window.confirm(`Opravdu smazat VŠECHNY výskyty "${rada.title}"?`)) {
      deleteEvent(id);
    }
    return;
  }
  if (!rada.recurring) return;

  if (action === 'this') {
    updateEvent(id, {
      recurring: {
        ...rada.recurring,
        exceptions: [...(rada.recurring.exceptions || []), event.date],
      },
    }).catch(ohlasNeulozeno);
  } else if (action === 'future') {
    // Ukonči opakování den PŘED tímto datem
    const dayBefore = new Date(event.date + 'T00:00:00');
    dayBefore.setDate(dayBefore.getDate() - 1);
    updateEvent(id, {
      recurring: {
        ...rada.recurring,
        endType: 'date',
        endDate: formatDateKey(dayBefore),
      },
    }).catch(ohlasNeulozeno);
  }
};

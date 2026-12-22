// src/components/Widgets/Calendar/CalendarProvider.tsx
import React, {
  createContext,
  useContext,
  useState,
  useEffect,
  useRef,
  useCallback,
  useMemo,
} from 'react';
import type { ReactNode } from 'react';
import type {
  CalendarEventData,
  CalendarView,
  Holiday,
  Nameday,
  CalendarSettings,
  MonthTheme,
  NamedayPreferenceDoc,
} from '../../../types/index';
import { fetchCalendarDataForYear } from './data/czechData';
import { fetchImageForQuery } from '../../../api/unsplash';
import { monthThemes } from './data/monthThemes';
import { useAuth } from '../../../contexts/AuthContext';
import { firestoreService } from '../../../services/firestoreService';
import {
  getEventsForDate as getRecurringEventsForDate,
} from '../../../utils/recurrenceUtils';
import { denSvatku, klicSvatku } from './utils/oznaceneSvatky';
import { useDnes } from '../../../hooks/useDnes';

interface CalendarContextType {
  currentDate: Date;
  setCurrentDate: (date: Date) => void;
  currentView: CalendarView;
  setCurrentView: (view: CalendarView) => void;
  events: CalendarEventData[];
  addEvent: (
    event: Omit<CalendarEventData, 'id' | 'userId' | 'createdAt' | 'updatedAt'>
  ) => Promise<void>;
  updateEvent: (
    id: string,
    updates: Partial<CalendarEventData>
  ) => Promise<void>;
  deleteEvent: (id: string) => Promise<void>;
  getEventsByDate: (date: Date) => CalendarEventData[];
  getBirthdayEventsByDate: (date: Date) => CalendarEventData[];
  holidays: Holiday[];
  namedays: Nameday[];
  getHolidayByDate: (date: Date) => Holiday | null;
  getNamedayByDate: (date: Date) => Nameday | null;
  settings: CalendarSettings;
  updateSettings: (updates: Partial<CalendarSettings>) => void;
  monthThemes: MonthTheme[];
  getCurrentMonthTheme: () => MonthTheme;
  headerImage: string | null;
  isToday: (date: Date) => boolean;
  isSameDay: (date1: Date | string, date2: Date) => boolean;
  formatDate: (date: Date, format?: string) => string;
  isNamedayMarked: (date: Date) => boolean;
  markNameday: (date: Date, marked: boolean) => Promise<void>;
}

const CalendarContext = createContext<CalendarContextType | undefined>(
  undefined
);

export const useCalendar = () => {
  const context = useContext(CalendarContext);
  if (!context) {
    throw new Error('useCalendar must be used within a CalendarProvider');
  }
  return context;
};

interface CalendarProviderProps {
  children: ReactNode;
  events?: CalendarEventData[];
}

const CalendarProvider: React.FC<CalendarProviderProps> = ({
  children,
  events: externalEvents = [],
}) => {
  const { currentUser } = useAuth();
  const [currentDate, setCurrentDate] = useState(new Date());
  const dnes = useDnes();
  const [currentView, setCurrentView] = useState<CalendarView>('week');
  const [holidays, setHolidays] = useState<Holiday[]>([]);
  const [namedays, setNamedays] = useState<Nameday[]>([]);
  const events = externalEvents;
  const [headerImage, setHeaderImage] = useState<string | null>(null);
  const [settings, setSettings] = useState<CalendarSettings>({
    theme: 'light',
    firstDayOfWeek: 1,
    timeFormat: '24h',
    showWeekNumbers: false,
    showHolidays: true,
    showNamedays: true,
    defaultView: 'week',
    reminderSettings: { email: true, push: true, defaultTime: '15min' },
    familyView: true,
  });

  const [markedNamedays, setMarkedNamedays] = useState<Set<string>>(new Set());

  const calendarDataCache = useRef<
    Map<number, { holidays: Holiday[]; namedays: Nameday[] }>
  >(new Map());

  // Načtení dat (svátky, jmeniny) — kromě prohlíženého roku vždy i dnešní
  // a v prosinci už příští, pozdrav na úvodu se dívá 30 dní dopředu
  useEffect(() => {
    let zruseno = false;
    const loadData = async () => {
      try {
        const zaMesic = new Date(dnes + 'T00:00:00');
        zaMesic.setDate(zaMesic.getDate() + 31);
        const years = Array.from(
          new Set([
            currentDate.getFullYear(),
            Number(dnes.slice(0, 4)),
            zaMesic.getFullYear(),
          ])
        ).sort((a, b) => a - b);
        for (const year of years) {
          if (!calendarDataCache.current.has(year)) {
            calendarDataCache.current.set(
              year,
              await fetchCalendarDataForYear(year)
            );
          }
        }
        if (zruseno) return;
        const data = years.map((year) => calendarDataCache.current.get(year)!);
        setHolidays(data.flatMap((d) => d.holidays));
        setNamedays(data.flatMap((d) => d.namedays));
      } catch (error) {
        console.error('Chyba při načítání dat svátků a jmenin:', error);
      }
    };
    loadData();
    return () => {
      zruseno = true;
    };
  }, [currentDate.getFullYear(), dnes]);

  useEffect(() => {
    if (!currentUser) {
      setMarkedNamedays(new Set());
      return;
    }
    const unsubscribe = firestoreService.subscribeToNamedayPreferences(
      currentUser.uid,
      (prefs: NamedayPreferenceDoc | null) => {
        setMarkedNamedays(new Set(prefs?.markedDates || []));
      }
    );
    return unsubscribe;
  }, [currentUser]);

  const imageCache = useRef<Map<number, string>>(new Map());

  useEffect(() => {
    const loadHeaderImage = async () => {
      const month = currentDate.getMonth();
      if (imageCache.current.has(month)) {
        setHeaderImage(imageCache.current.get(month)!);
        return;
      }
      const currentTheme = monthThemes[month];
      const query = `${currentTheme.name} ${currentTheme.month}`;
      const imageUrl = await fetchImageForQuery(query);
      imageCache.current.set(month, imageUrl || currentTheme.backgroundImage);
      setHeaderImage(imageUrl || currentTheme.backgroundImage);
    };
    loadHeaderImage();
  }, [currentDate.getMonth()]);

  // --- CRUD ---
  const addEvent = useCallback(
    async (
      eventData: Omit<
        CalendarEventData,
        'id' | 'userId' | 'createdAt' | 'updatedAt'
      >
    ) => {
      if (!currentUser) {
        console.error('[CalendarProvider] addEvent: currentUser je null — uživatel není přihlášen?');
        return;
      }
      try {
        await firestoreService.addEvent(currentUser.uid, eventData);
      } catch (error) {
        console.error('[CalendarProvider] addEvent Firestore chyba:', error);
        throw error; // propaguj chybu zpět do calendarService
      }
    },
    [currentUser]
  );

  const updateEvent = useCallback(
    async (id: string, updates: Partial<CalendarEventData>) => {
      if (!currentUser) return;
      try {
        await firestoreService.updateEvent(id, updates);
      } catch (error) {
        console.error('Error updating event:', error);
        throw error; // volající musí říct, že se změna neuložila
      }
    },
    [currentUser]
  );

  const deleteEvent = useCallback(
    async (id: string) => {
      if (!currentUser) return;
      try {
        await firestoreService.deleteEvent(id);
      } catch (error) {
        console.error('Error deleting event:', error);
      }
    },
    [currentUser]
  );

  // --- HELPERS (Memoized) ---

  // Svátek je každý rok ve stejný den, proto se porovnává jen MM-DD
  // (stejně jako souhrn dne ve functions/src/daySummary.ts)
  const isNamedayMarked = useCallback(
    (date: Date): boolean => {
      const mesicDen = denSvatku(klicSvatku(date));
      return Array.from(markedNamedays).some((k) => denSvatku(k) === mesicDen);
    },
    [markedNamedays]
  );

  const markNameday = useCallback(
    async (date: Date, marked: boolean) => {
      if (!currentUser) return;
      const key = klicSvatku(date);
      const newMarkedDays = new Set(
        Array.from(markedNamedays).filter((k) => denSvatku(k) !== denSvatku(key))
      );
      if (marked) {
        newMarkedDays.add(key);
      }
      setMarkedNamedays(newMarkedDays);
      await firestoreService.saveNamedayPreferences(currentUser.uid, {
        markedDates: Array.from(newMarkedDays),
      });
    },
    [currentUser, markedNamedays]
  );

  const isSameDay = useCallback((date1: Date | string, date2: Date) => {
    const d1 = new Date(date1);
    return (
      d1.getDate() === date2.getDate() &&
      d1.getMonth() === date2.getMonth() &&
      d1.getFullYear() === date2.getFullYear()
    );
  }, []);

  const getEventsByDate = useCallback(
    (date: Date) => {
      return getRecurringEventsForDate(events, date);
    },
    [events]
  );

  const getBirthdayEventsByDate = useCallback(
    (date: Date) => {
      return getEventsByDate(date).filter((event) => event.type === 'birthday');
    },
    [getEventsByDate]
  );

  const getHolidayByDate = useCallback(
    (date: Date) => {
      return holidays.find((holiday) => isSameDay(holiday.date, date)) || null;
    },
    [holidays, isSameDay]
  );

  const getNamedayByDate = useCallback(
    (date: Date) => {
      return namedays.find((nameday) => isSameDay(nameday.date, date)) || null;
    },
    [namedays, isSameDay]
  );

  const updateSettings = useCallback((updates: Partial<CalendarSettings>) => {
    setSettings((prev) => ({ ...prev, ...updates }));
  }, []);

  // OPTIMALIZACE: Memoizace těchto funkcí, aby se nevytvářely při každém renderu
  const getCurrentMonthTheme = useCallback(() => {
    const month = currentDate.getMonth();
    return monthThemes[month] || monthThemes[0];
  }, [currentDate]);

  const isToday = useCallback((date: Date) => {
    const today = new Date();
    return (
      date.getDate() === today.getDate() &&
      date.getMonth() === today.getMonth() &&
      date.getFullYear() === today.getFullYear()
    );
  }, []);

  const formatDate = useCallback((date: Date, format = 'DD.MM.YYYY') => {
    const day = date.getDate().toString().padStart(2, '0');
    const month = (date.getMonth() + 1).toString().padStart(2, '0');
    const year = date.getFullYear();
    const weekDay = date.toLocaleDateString('cs-CZ', { weekday: 'long' });

    switch (format) {
      case 'DD.MM.YYYY':
        return `${day}.${month}.${year}`;
      case 'DD.MM':
        return `${day}.${month}`;
      case 'WEEKDAY':
        return weekDay;
      case 'FULL':
        return `${weekDay} ${day}.${month}.${year}`;
      case 'MONTH':
        return date.toLocaleDateString('cs-CZ', { month: 'long' });
      default:
        return date.toLocaleDateString('cs-CZ');
    }
  }, []);

  // Context value s důkladnou memoizací
  const value = useMemo<CalendarContextType>(
    () => ({
      currentDate,
      setCurrentDate,
      currentView,
      setCurrentView,
      events,
      addEvent,
      updateEvent,
      deleteEvent,
      getEventsByDate,
      getBirthdayEventsByDate,
      holidays,
      namedays,
      getHolidayByDate,
      getNamedayByDate,
      headerImage,
      settings,
      updateSettings,
      monthThemes,
      getCurrentMonthTheme,
      isToday,
      isSameDay,
      formatDate,
      isNamedayMarked,
      markNameday,
    }),
    [
      currentDate,
      currentView,
      events,
      addEvent,
      updateEvent,
      deleteEvent,
      getEventsByDate,
      getBirthdayEventsByDate,
      holidays,
      namedays,
      getHolidayByDate,
      getNamedayByDate,
      headerImage,
      settings,
      updateSettings, // Přidáno
      getCurrentMonthTheme, // Přidáno
      isToday,
      isSameDay,
      formatDate,
      isNamedayMarked,
      markNameday,
    ]
  );

  return (
    <CalendarContext.Provider value={value}>
      {children}
    </CalendarContext.Provider>
  );
};

export default CalendarProvider;


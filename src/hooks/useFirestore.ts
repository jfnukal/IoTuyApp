//src/hooks/useFirestore.ts

import { useEffect, useState } from 'react';
import { doc, getDoc } from 'firebase/firestore';
import { useAuth } from '../contexts/AuthContext';
import { auth, db } from '../config/firebase';
import { firestoreService } from '../services/firestoreService';
import { bezpecnyReload } from '../utils/bezpecnyReload';
import type { CalendarEventData } from '../types/index';

/** Účet, kterému už server na tomhle zařízení data vydal, tedy člen rodiny. */
const KLIC_PRISTUPU = 'pristup-overen';

const maOverenyPristup = (uid: string): boolean => {
  try {
    return localStorage.getItem(KLIC_PRISTUPU) === uid;
  } catch {
    return false;
  }
};

const zapamatujPristup = (uid: string): void => {
  try {
    localStorage.setItem(KLIC_PRISTUPU, uid);
  } catch {
    /* úložiště nemusí být dostupné */
  }
};

/** true = server data vydal, false = odmítl, null = neví se (výpadek, offline). */
const smiCist = async (uid: string): Promise<boolean | null> => {
  try {
    const snap = await getDoc(doc(db, 'userSettings', uid));
    return snap.metadata.fromCache ? null : true;
  } catch (err: any) {
    return err?.code === 'permission-denied' ? false : null;
  }
};

export const useFirestore = () => {
  const { currentUser } = useAuth();
  const [events, setEvents] = useState<CalendarEventData[]>([]);
  const [loading, setLoading] = useState(true);
  const [pristupZamitnut, setPristupZamitnut] = useState(false);

  // Kalendář — nečeká na nic dalšího, z offline paměti je hned
  useEffect(() => {
    if (!currentUser) {
      setEvents([]);
      setLoading(false);
      return;
    }

    let zruseno = false;
    let eventsUnsubscribe: (() => void) | null = null;
    setLoading(true);

    firestoreService
      .subscribeToEvents(currentUser.uid, (eventsFromDB) => {
        setEvents(eventsFromDB);
        setLoading(false);
      })
      .then((unsubscribe) => {
        if (zruseno) unsubscribe();
        else eventsUnsubscribe = unsubscribe;
      })
      .catch((err) => {
        console.error('Error loading user data:', err);
        setLoading(false);
      });

    return () => {
      zruseno = true;
      eventsUnsubscribe?.();
    };
  }, [currentUser]);

  // Smí tenhle účet dovnitř? Hlásí se jen opakované odmítnutí serverem, nikdy
  // výpadek sítě, a nikdy členovi rodiny, který tu už data měl.
  useEffect(() => {
    setPristupZamitnut(false);
    if (!currentUser) return;

    const { uid } = currentUser;
    let zruseno = false;
    let casovac: ReturnType<typeof setTimeout> | undefined;
    let odmitnuto = false;

    const over = async () => {
      let smi = await smiCist(uid);
      if (smi === false && !zruseno) {
        odmitnuto = true;
        // Může za to i prošlé přihlášení → s čerstvým zkusit ještě jednou
        try {
          await auth.currentUser?.getIdToken(true);
          await new Promise((hotovo) => setTimeout(hotovo, 1500));
          smi = zruseno ? null : await smiCist(uid);
        } catch {
          smi = null;
        }
      }
      if (zruseno) return;

      if (smi === true) {
        zapamatujPristup(uid);
        // Odběry dat server mezitím ukončil → načíst stránku znovu
        if (odmitnuto) bezpecnyReload('přístup je zpátky', { poChybe: true });
        return;
      }
      if (smi === false) {
        console.warn('⚠️ Server tomuhle účtu data nevydal');
        if (!maOverenyPristup(uid)) setPristupZamitnut(true);
      }
      // Neznámý výsledek (pomalá síť) hlídat jen u účtu, který tu ještě data neměl
      if (odmitnuto || !maOverenyPristup(uid)) casovac = setTimeout(over, 60000);
    };
    over();

    return () => {
      zruseno = true;
      clearTimeout(casovac);
    };
  }, [currentUser]);

  return { events, loading, pristupZamitnut };
};

export const useUserData = useFirestore;

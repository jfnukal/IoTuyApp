import { createContext, useContext, useEffect, useRef, useState } from 'react';
import {
  signOut,
  onAuthStateChanged,
  GoogleAuthProvider,
  signInWithPopup,
  type User as FirebaseUser,
} from 'firebase/auth';
import {
  clearIndexedDbPersistence,
  terminate,
  waitForPendingWrites,
} from 'firebase/firestore';
import { auth, db } from '../config/firebase';
import { fcmService } from '../services/fcmService';
import { bezpecnyReload } from '../utils/bezpecnyReload';
import type { User } from '../types/index';

/** Bez internetu některé kroky Firebase nikdy neskončí — nesmí zdržet odhlášení. */
const sLimitem = <T,>(slib: Promise<T>, ms: number): Promise<T> =>
  Promise.race([
    slib,
    new Promise<never>((_, zamitni) =>
      setTimeout(() => zamitni(new Error('vypršel čas')), ms)
    ),
  ]);

/** Krok úklidu, který se smí nepovést. Vrací, jestli se povedl. */
const zkusKrok = async (
  nazev: string,
  krok: () => Promise<unknown>,
  ms: number
): Promise<boolean> => {
  try {
    await sLimitem(krok(), ms);
    return true;
  } catch (error) {
    console.warn(`[Odhlášení] ${nazev} se nepovedlo:`, error);
    return false;
  }
};

/** Rodinná data uložená mimo Firestore. Rozložení, vzhled a hlas zůstávají. */
const smazMistniData = () => {
  try {
    localStorage.removeItem('bakalari_timetable');
    // Nepřenesené staré lístečky nemazat, jinde nejsou
    if (localStorage.getItem('sticky-notes-migrated')) {
      localStorage.removeItem('sticky-notes');
    }
  } catch {
    /* úložiště nemusí být dostupné */
  }
};

/** Bez uložené databáze nesmí zůstat ani značka „ceny už jsou stažené". */
const zapomenVerziCen = () => {
  try {
    Object.keys(localStorage)
      .filter((klic) => klic.startsWith('ceny-verze-davky'))
      .forEach((klic) => localStorage.removeItem(klic));
  } catch {
    /* úložiště nemusí být dostupné */
  }
};

/**
 * Komu na tomhle zařízení zůstaly neodeslané změny. Offline paměť je společná,
 * takže ji odhlášení dalšího člena nesmí smazat, dokud neodejdou.
 * Vrací true, když už nečekají ničí.
 */
const zapisNeodeslane = (uid: string | undefined, odeslano: boolean): boolean => {
  const KLIC = 'neodeslano-uid';
  try {
    const ulozene: string[] = JSON.parse(localStorage.getItem(KLIC) || '[]');
    const cekaji = ulozene.filter((u) => u !== uid);
    if (!odeslano && uid) cekaji.push(uid);
    if (cekaji.length) localStorage.setItem(KLIC, JSON.stringify(cekaji));
    else localStorage.removeItem(KLIC);
    return cekaji.length === 0;
  } catch {
    return odeslano;
  }
};

interface AuthContextType {
  currentUser: User | null; // <-- Používáme zpět váš typ User
  loading: boolean;
  /** Během odhlašování text pro obrazovku, jinak null. */
  odhlasovani: string | null;
  loginWithGoogle: () => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType>({} as AuthContextType);

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [odhlasovani, setOdhlasovani] = useState<string | null>(null);
  const odhlasujeSe = useRef(false);

  const loginWithGoogle = async (): Promise<void> => {
    try {
      const provider = new GoogleAuthProvider();
      // Vždy nabídnout výběr účtu, jinak Google sám vrátí ten naposledy použitý
      provider.setCustomParameters({ prompt: 'select_account' });
      await signInWithPopup(auth, provider);
    } catch (error) {
      console.error('Google login error:', error);
      throw error;
    }
  };

  const logout = async (): Promise<void> => {
    if (odhlasujeSe.current) return;
    odhlasujeSe.current = true;
    const uid = auth.currentUser?.uid;
    setOdhlasovani('Odhlašuji…');

    // Odškrtnutý nákup nebo vzkaz, co ještě neodešel, dostane šanci odejít
    const odeslano = await zkusKrok(
      'odeslání rozdělaných změn',
      () => waitForPendingWrites(db),
      4000
    );
    if (uid) {
      await zkusKrok('zrušení notifikací', () => fcmService.odhlasit(uid), 4000);
    }

    if (!(await zkusKrok('odhlášení', () => signOut(auth), 10000))) {
      odhlasujeSe.current = false;
      setOdhlasovani(null);
      alert('Odhlášení se nepovedlo, zkus to prosím znovu.');
      return;
    }

    smazMistniData();
    // Neodeslané změny jsou jen v téhle paměti: radši ji nechat, odejdou po
    // dalším přihlášení téhož člena
    if (zapisNeodeslane(uid, odeslano) && odeslano) {
      zapomenVerziCen();
      await zkusKrok('zavření databáze', () => terminate(db), 3000);
      await zkusKrok('smazání offline paměti', () => clearIndexedDbPersistence(db), 5000);
    }

    // Obnova zahodí klíče a data z paměti stránky. Bez internetu počká, jinak
    // by místo aplikace svítila chyba prohlížeče.
    setOdhlasovani('Odhlášeno. Jakmile bude internet, načte se přihlašovací stránka.');
    bezpecnyReload('odhlášení', { hned: true });
  };

  useEffect(() => {
    // Kdyby se Firebase vůbec neozval, radši přihlašovací tlačítko než věčné kolečko
    const pojistka = setTimeout(() => setLoading(false), 40000);
    let bylPrihlasen = false;

    // Toto je jediná správná verze useEffect
    const unsubscribe = onAuthStateChanged(
      auth,
      (firebaseUser: FirebaseUser | null) => {
        clearTimeout(pojistka);
        if (firebaseUser) {
          bylPrihlasen = true;
          // Zde je vaše původní, správné mapování na váš typ User
          const user: User = {
            uid: firebaseUser.uid,
            email: firebaseUser.email || '',
            displayName: firebaseUser.displayName || undefined,
            photoURL: firebaseUser.photoURL || undefined,
          };
          setCurrentUser(user);
        } else {
          setCurrentUser(null);
          // Odhlášení v jiném panelu tu zavřelo databázi → začít načisto
          if (bylPrihlasen && !odhlasujeSe.current) {
            bylPrihlasen = false;
            bezpecnyReload('odhlášeno jinde', { hned: true });
          }
        }
        setLoading(false);
      }
    );

    return () => {
      clearTimeout(pojistka);
      unsubscribe();
    };
  }, []); // Konec useEffect

  const value: AuthContextType = {
    currentUser,
    loading,
    odhlasovani,
    loginWithGoogle,
    logout,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};

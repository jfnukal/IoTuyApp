// src/contexts/ShoppingListContext.tsx
import React, { createContext, useContext, useEffect, useMemo, useState, useCallback } from 'react';
import { firestoreService } from '../services/firestoreService';
import { useAuth } from './AuthContext';
import { normalizeText } from '../api/productDictionary';
import type { LetakInfo } from '../api/letakMatching';
import type { StavyObchodu } from '../api/obchody';
import {
  klicNabidky,
  rozeberHlidane,
  stavHlidanych,
  type HlidanaPolozka,
  type StavHlidane,
} from '../api/hlidane';
import { nactiNabidky } from '../api/pricesAPI';
import { loadAliases } from '../api/aliasesAPI';
import { dnesniDatum, useDnes } from '../hooks/useDnes';
import { useVerzeCen } from '../hooks/useVerzeCen';
import type { ShoppingItem, FamilyMember } from '../types';

interface ShoppingListContextType {
  items: ShoppingItem[];
  loading: boolean;
  error: string | null;
  /** Vrátí `true`, když se položka opravdu uložila. */
  addItem: (text: string) => Promise<boolean>;
  /** Položka vyfocená z letáku. Když už na seznamu je, jen se k ní připíše
   *  leták. Chybu VYHODÍ — okno s fotkou nesmí říct „přidáno", když není. */
  pridejZLetaku: (text: string, letak: LetakInfo) => Promise<'pridano' | 'doplneno'>;
  toggleItem: (itemId: string) => Promise<void>;
  deleteItem: (itemId: string) => Promise<void>;
  clearCompleted: () => Promise<void>;
  getShareText: () => string;
  /** Obchod vybraný u položky („Koupit tady"), `null` = nejvýhodnější.
   *  `bezAkce` = koupit tam, i když to v letáku nemá. */
  vyberObchod: (itemId: string, obchod: string | null, bezAkce?: boolean) => Promise<void>;
  /** Vymění položku za podobný výrobek z jiného obchodu (změní i název). */
  vymenPolozku: (itemId: string, text: string, obchod: string) => Promise<void>;
  /** Kam rodina chodí („raději" / „nechodíme"). */
  obchody: StavyObchodu;
  /** Hlídané položky a co z nich je teď v letácích; `null` = ceny nejsou. */
  hlidane: HlidanaPolozka[];
  stavyHlidanych: StavHlidane[] | null;
  /** Hlídané věci, na které se má appka zeptat (nové v letáku, ne na seznamu). */
  kNabidnuti: StavHlidane[];
  /** Vrátí, co se opravdu přidalo (co už se hlídá, se přeskočí). */
  pridejHlidane: (napsano: string) => Promise<string[]>;
  odeberHlidanou: (id: string) => Promise<void>;
  /** Odpověď na „je to v letáku": přidat na seznam, nebo teď ne. */
  odpovezHlidane: (stav: StavHlidane, pridat: boolean) => Promise<void>;
}

/** Fotka letáku bez data: nejpozdější možné vyfocení je přidání položky. */
const sDatemFotky = (i: ShoppingItem): ShoppingItem =>
  i.letak && !i.letak.do && !i.letak.precteno
    ? { ...i, letak: { ...i.letak, precteno: denZCasu(i.addedAt) } }
    : i;

const denZCasu = (ms: number): string => {
  const d = new Date(ms);
  return [d.getFullYear(), d.getMonth() + 1, d.getDate()]
    .map((c) => String(c).padStart(2, '0'))
    .join('-');
};

const ShoppingListContext = createContext<ShoppingListContextType | null>(null);

interface ShoppingListProviderProps {
  children: React.ReactNode;
  familyMembers: FamilyMember[];
}

export const ShoppingListProvider: React.FC<ShoppingListProviderProps> = ({
  children,
  familyMembers,
}) => {
  const { currentUser } = useAuth();
  const [items, setItems] = useState<ShoppingItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Najdi aktuálního člena rodiny
  const currentMember = familyMembers.find(
    (m) => m.authUid === currentUser?.uid
  );

  // Real-time subscription
  useEffect(() => {
    setLoading(true);
    
    const unsubscribe = firestoreService.subscribeToShoppingList((list) => {
      if (list) {
        // Seřaď: nedokončené nahoře, pak podle času přidání
        const sorted = list.items.map(sDatemFotky).sort((a, b) => {
          if (a.completed !== b.completed) {
            return a.completed ? 1 : -1;
          }
          return b.addedAt - a.addedAt;
        });
        setItems(sorted);
      } else {
        setItems([]);
      }
      setLoading(false);
      setError(null);
    });

    return () => unsubscribe();
  }, []);

  // Přidání položky
  const addItem = useCallback(async (text: string) => {
    if (!text.trim()) return false;
    
    try {
      await firestoreService.addShoppingItem({
        text: text.trim(),
        addedBy: currentMember?.id || 'unknown',
        addedByEmoji: currentMember?.emoji || '👤',
        addedByName: currentMember?.name || 'Někdo',
      });
      return true;
    } catch (err) {
      console.error('Chyba při přidávání položky:', err);
      setError('Nepodařilo se přidat položku');
      return false;
    }
  }, [currentMember]);

  const pridejZLetaku = useCallback(async (
    text: string,
    zFotky: LetakInfo
  ): Promise<'pridano' | 'doplneno'> => {
    const nazev = text.trim();
    const letak = { ...zFotky, precteno: dnesniDatum() };
    const uzJe = items.find(
      (i) => !i.completed && normalizeText(i.text) === normalizeText(nazev)
    );
    if (uzJe) {
      await firestoreService.updateShoppingItem(uzJe.id, { letak });
      return 'doplneno';
    }
    await firestoreService.addShoppingItem({
      text: nazev,
      addedBy: currentMember?.id || 'unknown',
      addedByEmoji: currentMember?.emoji || '👤',
      addedByName: currentMember?.name || 'Někdo',
      letak,
    });
    return 'pridano';
  }, [items, currentMember]);

// Přepnutí stavu (dokončeno/nedokončeno)
const toggleItem = useCallback(async (itemId: string) => {
  const item = items.find((i) => i.id === itemId);
  if (!item) return;

  try {
    const newCompleted = !item.completed;
    
    if (newCompleted) {
      // Označujeme jako dokončené
      await firestoreService.updateShoppingItem(itemId, {
        completed: true,
        completedBy: currentMember?.id || null,
        completedByName: currentMember?.name || null,
        completedAt: Date.now(),
      });
    } else {
      // Obnovujeme jako nedokončené - použijeme null místo undefined
      await firestoreService.updateShoppingItem(itemId, {
        completed: false,
        completedBy: null,
        completedByName: null,
        completedAt: null,
      });
    }
  } catch (err) {
    console.error('Chyba při aktualizaci položky:', err);
    setError('Nepodařilo se aktualizovat položku');
  }
}, [items, currentMember]);

  // Smazání položky
  const deleteItem = useCallback(async (itemId: string) => {
    try {
      await firestoreService.deleteShoppingItem(itemId);
    } catch (err) {
      console.error('Chyba při mazání položky:', err);
      setError('Nepodařilo se smazat položku');
    }
  }, []);

  // Smazání dokončených
  const clearCompleted = useCallback(async () => {
    try {
      await firestoreService.clearCompletedItems();
    } catch (err) {
      console.error('Chyba při mazání dokončených:', err);
      setError('Nepodařilo se smazat dokončené položky');
    }
  }, []);

  // Generování textu pro sdílení
  const getShareText = useCallback(() => {
    const activeItems = items.filter((i) => !i.completed);
    if (activeItems.length === 0) {
      return '🛒 Nákupní seznam je prázdný!';
    }
    
    const itemsList = activeItems
      .map((item) => `• ${item.text}`)
      .join('\n');
    
    return `🛒 Nákupní seznam:\n\n${itemsList}\n\n📱 Odesláno z IoT Smart Home`;
  }, [items]);

  const vyberObchod = useCallback(
    async (itemId: string, obchod: string | null, bezAkce = false) => {
      try {
        await firestoreService.updateShoppingItem(itemId, { obchod, obchodBezAkce: bezAkce });
      } catch {
        alert('Obchod se nepodařilo uložit. Zkus to znovu.');
      }
    },
    []
  );

  const vymenPolozku = useCallback(async (itemId: string, text: string, obchod: string) => {
    try {
      await firestoreService.updateShoppingItem(itemId, { text, obchod, obchodBezAkce: false });
    } catch {
      alert('Položku se nepodařilo změnit. Zkus to znovu.');
    }
  }, []);

  /* ── obchody a hlídané položky ─────────────────────────────────────── */
  const [obchody, setObchody] = useState<StavyObchodu>({});
  const [hlidane, setHlidane] = useState<HlidanaPolozka[]>([]);
  const [stavyHlidanych, setStavyHlidanych] = useState<StavHlidane[] | null>(null);
  const den = useDnes();
  const verzeCen = useVerzeCen();

  useEffect(() => {
    const odhlasit = [
      firestoreService.subscribeToObchody(setObchody),
      firestoreService.subscribeToHlidane(setHlidane),
    ];
    return () => odhlasit.forEach((f) => f());
  }, []);

  useEffect(() => {
    if (hlidane.length === 0) {
      setStavyHlidanych([]);
      return;
    }
    let zije = true;
    Promise.all([nactiNabidky(), loadAliases()])
      .then(([nabidky, naucene]) => {
        if (zije) setStavyHlidanych(stavHlidanych(hlidane, nabidky, naucene, obchody, den));
      })
      .catch(() => {
        if (zije) setStavyHlidanych(null);
      });
    return () => {
      zije = false;
    };
  }, [hlidane, obchody, den, verzeCen]);

  const kNabidnuti = useMemo(() => {
    const naSeznamu = new Set(items.filter((i) => !i.completed).map((i) => normalizeText(i.text)));
    // Co se právě koupilo, se hned nenabízí znovu — až leták, který začne později.
    const koupeno = new Map<string, string>();
    for (const i of items) {
      if (!i.completed || !i.completedAt) continue;
      const nazev = normalizeText(i.text);
      const kdy = denZCasu(i.completedAt);
      if (kdy > (koupeno.get(nazev) ?? '')) koupeno.set(nazev, kdy);
    }
    return (stavyHlidanych ?? [])
      .filter((s) => !naSeznamu.has(normalizeText(s.polozka.text)))
      .map((s) => {
        const kdy = koupeno.get(normalizeText(s.polozka.text));
        return kdy ? { ...s, nove: s.nove.filter((r) => (r.validFrom ?? '') > kdy) } : s;
      })
      .filter((s) => s.nove.length > 0);
  }, [stavyHlidanych, items]);

  const pridejHlidane = useCallback(async (napsano: string): Promise<string[]> => {
    let pridano: string[] = [];
    await firestoreService.zmenHlidane((polozky) => {
      pridano = rozeberHlidane(napsano, polozky.map((p) => p.text));
      const ted = Date.now();
      return [
        ...polozky,
        ...pridano.map((text, i) => ({
          id: `h_${ted}_${i}_${Math.random().toString(36).slice(2, 8)}`,
          text,
          pridal: currentMember?.id || 'unknown',
          pridalEmoji: currentMember?.emoji || '👤',
          pridano: ted,
        })),
      ];
    });
    return pridano;
  }, [currentMember]);

  const odeberHlidanou = useCallback(
    (id: string) => firestoreService.zmenHlidane((p) => p.filter((x) => x.id !== id)),
    []
  );

  const odpovezHlidane = useCallback(async (stav: StavHlidane, pridat: boolean) => {
    if (pridat && !(await addItem(stav.polozka.text))) {
      throw new Error('Položku se nepodařilo přidat na seznam');
    }
    // Jen klíče dnešních nabídek — staré letáky se tím samy zapomenou.
    const odbyto = stav.nabidky.map(klicNabidky);
    try {
      await firestoreService.zmenHlidane((p) =>
        p.map((x) => (x.id === stav.polozka.id ? { ...x, odbyto } : x))
      );
    } catch (err) {
      // Bez internetu tohle nejde, ale na seznamu už položka je → není to chyba.
      if (!pridat) throw err;
    }
  }, [addItem]);

  const value: ShoppingListContextType = {
    items,
    loading,
    error,
    addItem,
    pridejZLetaku,
    toggleItem,
    deleteItem,
    clearCompleted,
    getShareText,
    vyberObchod,
    vymenPolozku,
    obchody,
    hlidane,
    stavyHlidanych,
    kNabidnuti,
    pridejHlidane,
    odeberHlidanou,
    odpovezHlidane,
  };

  return (
    <ShoppingListContext.Provider value={value}>
      {children}
    </ShoppingListContext.Provider>
  );
};

// Hook pro použití kontextu
export const useShoppingList = (): ShoppingListContextType => {
  const context = useContext(ShoppingListContext);
  if (!context) {
    throw new Error('useShoppingList musí být použit uvnitř ShoppingListProvider');
  }
  return context;
};
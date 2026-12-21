// src/components/Widgets/ShoppingList/usePorovnani.ts
import { useEffect, useState } from 'react';
import { porovnejSLetaky, type PriceResult } from '../../../api/pricesAPI';
import {
  platnostTextem,
  type LetakInfo,
  type Porovnani,
} from '../../../api/letakMatching';
import { useDnes } from '../../../hooks/useDnes';
import { useVerzeCen } from '../../../hooks/useVerzeCen';

export type StavPorovnani =
  | { stav: 'pocitam' }
  | { stav: 'nedostupne' }
  | { stav: 'hotovo'; porovnani: Porovnani };

/** Porovnání pro leták; počítá se znovu při změně údajů, o půlnoci a po nových letácích. */
export function usePorovnani(letak: LetakInfo): StavPorovnani {
  const den = useDnes();
  const verzeCen = useVerzeCen();
  const [vysledek, setVysledek] = useState<StavPorovnani>({ stav: 'pocitam' });
  // Přepnutí na jiný obchod porovnání nemění — počítá se vždycky proti letáku.
  const klic = JSON.stringify({ ...letak, vybrano: null });

  useEffect(() => {
    let zije = true;
    setVysledek({ stav: 'pocitam' }); // starý výsledek patří jinému obchodu nebo ceně
    // Malá prodleva: při psaní ceny nebo názvu se nepočítá po každém písmenu.
    const casovac = setTimeout(async () => {
      try {
        const porovnani = await porovnejSLetaky(JSON.parse(klic) as LetakInfo);
        if (zije) setVysledek({ stav: 'hotovo', porovnani });
      } catch {
        if (zije) setVysledek({ stav: 'nedostupne' });
      }
    }, 250);
    return () => {
      zije = false;
      clearTimeout(casovac);
    };
  }, [klic, den, verzeCen]);

  return vysledek;
}

/** „do 1. 12." u běžící akce, „2. 12. – 8. 12." u té, která teprve začne. */
export const kdyPlati = (r: PriceResult): string | null =>
  r.isFuture
    ? platnostTextem(r.validFrom ?? null, r.validUntil ?? null)
    : platnostTextem(null, r.validUntil ?? null);

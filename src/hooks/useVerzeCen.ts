// src/hooks/useVerzeCen.ts
import { useSyncExternalStore } from 'react';
import { sledujCeny, verzeCen } from '../api/pricesAPI';

/** Číslo, které se zvedne, když přijdou nové letáky (nebo je někdo ručně
 *  obnoví). Patří do závislostí všeho, co ukazuje ceny z letáků. */
export const useVerzeCen = (): number => useSyncExternalStore(sledujCeny, verzeCen);

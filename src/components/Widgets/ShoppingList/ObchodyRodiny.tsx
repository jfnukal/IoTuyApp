// src/components/Widgets/ShoppingList/ObchodyRodiny.tsx
// „Kam chodíme nakupovat" — u každého obchodu raději / běžně / nechodíme.
// Je v detailu ceny i v Nastavení → Nákupní seznam (tam není nákupní kontext),
// proto si data hlídá sama.
import React, { useEffect, useState } from 'react';
import { firestoreService } from '../../../services/firestoreService';
import { OBCHODY_S_CENAMI } from '../../../api/letakMatching';
import type { StavObchodu, StavyObchodu } from '../../../api/obchody';
import './Hlidane.css';

const VOLBY: Array<{ stav: StavObchodu | null; popis: string }> = [
  { stav: 'rad', popis: '❤️ Raději' },
  { stav: null, popis: 'Běžně' },
  { stav: 'ne', popis: '🚫 Nechodíme' },
];

export const ObchodyRodiny: React.FC = () => {
  const [stavy, setStavy] = useState<StavyObchodu>({});
  useEffect(() => firestoreService.subscribeToObchody(setStavy), []);

  const nastav = async (obchod: string, stav: StavObchodu | null) => {
    try {
      await firestoreService.nastavStavObchodu(obchod, stav);
    } catch {
      alert('Nastavení obchodu se nepodařilo uložit. Zkus to znovu.');
    }
  };

  return (
    <div className="obchody-rodiny">
      {OBCHODY_S_CENAMI.map((o) => (
        <div key={o} className="obchody-radek" role="group" aria-label={o}>
          <span className="obchody-nazev">{o}</span>
          {VOLBY.map(({ stav, popis }) => {
            const vybrano = (stavy[o] ?? null) === stav;
            return (
              <button
                key={popis}
                type="button"
                className={vybrano ? 'vybrano' : ''}
                aria-pressed={vybrano}
                onClick={() => void nastav(o, stav)}
              >
                {popis}
              </button>
            );
          })}
        </div>
      ))}
      <p>
        „Raději" vyhraje, když stojí stejně. „Nechodíme" se ukáže, jen když to jinde
        v akci není, a do doporučení ani hlídání se nepočítá. Platí pro celou rodinu.
        U Alberta se berou ceny z letáku hypermarketů, supermarkety mají jiný.
      </p>
    </div>
  );
};

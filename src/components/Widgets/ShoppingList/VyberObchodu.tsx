// src/components/Widgets/ShoppingList/VyberObchodu.tsx
// Řada tlačítek s obchody. Appka předvolí, co poznala; člověk může změnit.
import React, { useState } from 'react';
import { OBCHODY_DALSI, OBCHODY_S_CENAMI } from '../../../api/letakMatching';

interface VyberObchoduProps {
  hodnota: string | null;
  popis?: string;
  /** Obchody, které se nenabízejí. */
  vynechat?: string[];
  onZmena: (obchod: string) => void;
}

export const VyberObchodu: React.FC<VyberObchoduProps> = ({
  hodnota,
  popis = 'Odkud je leták',
  vynechat = [],
  onZmena,
}) => {
  const [vsechny, setVsechny] = useState(false);
  const dalsi = OBCHODY_DALSI.filter((o) => vsechny || o === hodnota);
  return (
    <div className="letak-obchody" role="group" aria-label={popis}>
      {[...OBCHODY_S_CENAMI, ...dalsi]
        .filter((o) => !vynechat.includes(o))
        .map((o) => (
        <button
          key={o}
          type="button"
          className={`letak-obchod ${o === hodnota ? 'vybrany' : ''}`}
          aria-pressed={o === hodnota}
          onClick={() => onZmena(o)}
        >
          {o === hodnota ? '✓ ' : ''}
          {o}
        </button>
      ))}
      {!vsechny && (
        <button
          type="button"
          className="letak-obchod letak-obchod-jiny"
          onClick={() => setVsechny(true)}
        >
          Jiný…
        </button>
      )}
    </div>
  );
};

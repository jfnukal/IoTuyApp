// src/components/Widgets/ShoppingList/ObnovitCeny.tsx
// Z kdy jsou ceny a tlačítko, které je stáhne znovu rovnou ze serveru.
import React, { useState } from 'react';
import { cenyZeDne, obnovCeny, TEXT_CENY_NEDOSTUPNE } from '../../../api/pricesAPI';
import { useVerzeCen } from '../../../hooks/useVerzeCen';
import './Hlidane.css';

export const ObnovitCeny: React.FC = () => {
  useVerzeCen(); // po nové dávce přepsat datum
  const [stav, setStav] = useState<'klid' | 'bezi' | 'hotovo' | 'chyba'>('klid');
  const kdy = cenyZeDne();

  const obnov = async () => {
    setStav('bezi');
    try {
      await obnovCeny();
      setStav('hotovo');
    } catch {
      setStav('chyba');
    }
  };

  return (
    <div className="cena-obnovit">
      <span role="status">
        {stav === 'chyba'
          ? TEXT_CENY_NEDOSTUPNE
          : `${stav === 'hotovo' ? '✓ Aktuální. ' : ''}${
              kdy
                ? `Letáky načtené ${kdy.toLocaleDateString('cs-CZ', { weekday: 'long', day: 'numeric', month: 'numeric' })}`
                : 'Ceny z letáků'
            }`}
      </span>
      <button type="button" className="cena-akce" disabled={stav === 'bezi'} onClick={() => void obnov()}>
        {stav === 'bezi' ? 'Stahuji…' : '🔄 Aktualizovat'}
      </button>
    </div>
  );
};

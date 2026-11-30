// src/components/Widgets/ShoppingList/LetakPorovnani.tsx
//
// „Je to někde levnější?" — výsledek porovnání jedné nabídky z papírového letáku
// s akcemi v ostatních obchodech. Ukazuje se v okně s fotkou i v detailu cenovky.
import React from 'react';
import type { PriceResult } from '../../../api/pricesAPI';
import { cenaCesky } from '../../../api/priceMatching';
import type { LetakInfo } from '../../../api/letakMatching';
import { kdyPlati, type StavPorovnani } from './usePorovnani';

const Radek: React.FC<{ r: PriceResult; dodatek?: string }> = ({ r, dodatek }) => {
  const kdy = kdyPlati(r);
  return (
    <li>
      <span className="letak-por-obchod">{r.store}</span> <strong>{r.price}</strong>
      {dodatek && <span className="letak-por-dodatek"> {dodatek}</span>}
      {kdy && (
        <span className="letak-por-kdy">
          {' '}· {r.isFuture ? '⏳ ' : ''}
          {kdy}
        </span>
      )}
    </li>
  );
};

interface LetakPorovnaniProps {
  letak: LetakInfo;
  vysledek: StavPorovnani;
}

export const LetakPorovnani: React.FC<LetakPorovnaniProps> = ({ letak, vysledek }) => {
  if (vysledek.stav === 'pocitam') {
    return <div className="letak-por letak-por-ceka">Hledám, jestli to není jinde levnější…</div>;
  }
  if (vysledek.stav === 'nedostupne') {
    return (
      <div className="letak-por letak-por-ceka">
        Ceny ostatních obchodů se teď nepodařilo načíst.
      </div>
    );
  }

  const { levnejsi, ostatni, podobne } = vysledek.porovnani;
  const cena = letak.cena;
  return (
    <div className={`letak-por ${levnejsi.length > 0 ? 'letak-por-levneji' : ''}`}>
      {cena === null ? (
        <div className="letak-por-nadpis">Doplň cenu z letáku a porovnám ji s ostatními.</div>
      ) : levnejsi.length > 0 ? (
        <>
          <div className="letak-por-nadpis">⬇️ Jinde je to levněji</div>
          <ul>
            {levnejsi.map((r, i) => (
              <Radek
                key={i}
                r={r}
                dodatek={`(o ${cenaCesky(Math.round((cena - r.priceNum) * 100) / 100)})`}
              />
            ))}
          </ul>
        </>
      ) : (
        <div className="letak-por-nadpis">✅ Levněji jsem to v akci nikde nenašel</div>
      )}

      {ostatni.length > 0 && (
        <>
          <div className="letak-por-podnadpis">
            {cena === null ? 'V akci je to v:' : 'Stejně nebo dráž:'}
          </div>
          <ul>
            {ostatni.map((r, i) => (
              <Radek key={i} r={r} />
            ))}
          </ul>
        </>
      )}

      {podobne.length > 0 && (
        <details className="letak-por-podobne">
          <summary>Podobné v akci ({podobne.length})</summary>
          <ul>
            {podobne.map((r, i) => (
              <Radek
                key={i}
                r={r}
                dodatek={`${r.productName ?? ''}${r.asiJineBaleni ? ' — asi jiné balení' : ''}`}
              />
            ))}
          </ul>
        </details>
      )}

      {(levnejsi.length > 0 || ostatni.length > 0) && (
        <div className="letak-por-pozn">
          Velikost balení u ostatních obchodů neznám
          {letak.baleni ? ` (tady je ${letak.baleni})` : ''}.
        </div>
      )}
    </div>
  );
};

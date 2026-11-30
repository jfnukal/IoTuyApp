// src/components/Widgets/ShoppingList/LetakPorovnani.tsx
//
// „Je to někde levnější?" — výsledek porovnání jedné nabídky z papírového letáku
// s akcemi v ostatních obchodech. Ukazuje se v okně s fotkou i v detailu cenovky.
import React from 'react';
import type { PriceResult } from '../../../api/pricesAPI';
import { cenaCesky } from '../../../api/priceMatching';
import {
  jeVybrana,
  platnaVolba,
  volbaZNabidky,
  type LetakInfo,
  type VybranaNabidka,
} from '../../../api/letakMatching';
import { useDnes } from '../../../hooks/useDnes';
import { kdyPlati, type StavPorovnani } from './usePorovnani';

const Radek: React.FC<{ r: PriceResult; dodatek?: string; children?: React.ReactNode }> = ({
  r,
  dodatek,
  children,
}) => {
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
      {children}
    </li>
  );
};

interface LetakPorovnaniProps {
  letak: LetakInfo;
  vysledek: StavPorovnani;
  /** Přepnout položku na levnější obchod; `null` = zpět na leták. */
  onVyber: (volba: VybranaNabidka | null) => void;
  zamceno?: boolean;
}

export const LetakPorovnani: React.FC<LetakPorovnaniProps> = ({
  letak,
  vysledek,
  onVyber,
  zamceno = false,
}) => {
  const dnes = useDnes();
  const volba = platnaVolba(letak, dnes);
  const zpet = volba && (
    <button
      type="button"
      className="letak-prepnout letak-prepnout-zpet"
      disabled={zamceno}
      onClick={() => onVyber(null)}
    >
      ↩ Zpět na leták{letak.obchod ? ` (${letak.obchod})` : ''}
    </button>
  );

  if (vysledek.stav === 'pocitam') {
    return <div className="letak-por letak-por-ceka">Hledám, jestli to není jinde levnější…</div>;
  }
  if (vysledek.stav === 'nedostupne') {
    return (
      <div className="letak-por letak-por-ceka">
        Ceny ostatních obchodů se teď nepodařilo načíst.
        {zpet}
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
              >
                {jeVybrana(volba, r) ? (
                  <span className="letak-prepnuto">✓ Přepnuto na {r.store}</span>
                ) : (
                  <button
                    type="button"
                    className="letak-prepnout"
                    disabled={zamceno}
                    onClick={() => onVyber(volbaZNabidky(r))}
                  >
                    ⇄ Přepnout na {r.store}
                  </button>
                )}
              </Radek>
            ))}
          </ul>
        </>
      ) : (
        <div className="letak-por-nadpis">✅ Levněji jsem to v akci nikde nenašel</div>
      )}
      {zpet}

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

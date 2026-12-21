// src/components/Widgets/ShoppingList/LetakBadge.tsx
//
// Cenovka položky vyfocené z letáku: cena z letáku a vedle ní „↓ KL 11,90 Kč",
// když je totéž jinde levněji. Ťuknutí ukáže podrobnosti a jde tam změnit obchod.
// Po konci platnosti letáku se položka chová jako ručně napsaná (`PriceBadge`).
import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import { firestoreService } from '../../../services/firestoreService';
import { cenaCesky } from '../../../api/priceMatching';
import {
  jeProslyLetak,
  platnaVolba,
  platnostTextem,
  type LetakInfo,
} from '../../../api/letakMatching';
import { useDnes } from '../../../hooks/useDnes';
import { useShoppingList } from '../../../contexts/ShoppingListContext';
import type { ShoppingItem } from '../../../types';
import { PriceBadge } from './PriceBadge';
import { LetakPorovnani } from './LetakPorovnani';
import { usePorovnani } from './usePorovnani';
import { VyberObchodu } from './VyberObchodu';
import './ShoppingListModal.css';
import './LetakFoto.css';
import './Hlidane.css';

const ZKRATKY: Record<string, { zkratka: string; barva: string; text?: string }> = {
  Kaufland: { zkratka: 'KL', barva: '#e31e24' },
  Lidl: { zkratka: 'LI', barva: '#0050aa' },
  Albert: { zkratka: 'AL', barva: '#ed1c24' },
  Penny: { zkratka: 'PE', barva: '#cd1719' },
  Billa: { zkratka: 'BI', barva: '#ffed00', text: '#000' },
};

const Kolecko: React.FC<{ obchod: string | null }> = ({ obchod }) => {
  const z = obchod
    ? ZKRATKY[obchod] ?? { zkratka: obchod.substring(0, 2).toUpperCase(), barva: '#666' }
    : { zkratka: '?', barva: '#666' };
  return (
    <span className="letak-kolecko" style={{ backgroundColor: z.barva, color: z.text ?? '#fff' }}>
      {z.zkratka}
    </span>
  );
};

const LetakBadge: React.FC<{ item: ShoppingItem; letak: LetakInfo }> = ({ item, letak }) => {
  const dnes = useDnes();
  const vysledek = usePorovnani(letak);
  const { obchody } = useShoppingList();
  const [otevreno, setOtevreno] = useState(false);
  const [uklada, setUklada] = useState(false);

  /* Cenovka ukazuje to, kde se bude kupovat: přepnutý obchod, jinak leták.
     Zelená šipka jen když je někde ještě levněji. */
  const volba = platnaVolba(letak, dnes);
  const kde = volba ?? letak;
  // Šipka neláká do obchodu, kam se nechodí (v okně pod cenovkou vidět zůstane).
  const nejlevnejsi =
    vysledek.stav === 'hotovo'
      ? vysledek.porovnani.levnejsi.find((r) => obchody[r.store] !== 'ne')
      : undefined;
  const levnejsi =
    nejlevnejsi && (!volba || nejlevnejsi.priceNum < volba.cena - 0.006) ? nejlevnejsi : undefined;
  const zacne = kde.od !== null && kde.od > dnes;
  const odKdy = zacne ? platnostTextem(kde.od, null) : null;
  const platnost = platnostTextem(letak.od, letak.do);

  /** `null` = zapomenout fotku letáku, cena se zase hledá podle názvu. */
  const uloz = async (zmena: Partial<LetakInfo> | null) => {
    if (uklada) return;
    setUklada(true);
    try {
      await firestoreService.updateShoppingItem(item.id, {
        letak: zmena && { ...letak, ...zmena },
      });
    } catch {
      alert('Změnu se nepodařilo uložit. Zkus to znovu.');
    } finally {
      setUklada(false);
    }
  };

  return (
    <>
      <button
        type="button"
        className={`letak-badge ${zacne ? 'letak-badge-budouci' : ''}`}
        onClick={(e) => {
          e.stopPropagation();
          setOtevreno(true);
        }}
        title="Z fotky letáku — ťukni pro podrobnosti"
      >
        <Kolecko obchod={kde.obchod} />
        <span className={levnejsi ? 'letak-badge-vlastni' : undefined}>
          {kde.cena !== null ? cenaCesky(kde.cena) : '📷'}
        </span>
        {odKdy && <span className="letak-badge-od">⏳{levnejsi ? '' : ` ${odKdy}`}</span>}
        {levnejsi && (
          <span className="letak-badge-levneji">
            ↓ <Kolecko obchod={levnejsi.store} /> {levnejsi.price}
          </span>
        )}
      </button>

      {otevreno &&
        createPortal(
          <div
            className="price-modal-overlay"
            style={{ zIndex: 999999 }}
            onClick={(e) => {
              e.stopPropagation();
              setOtevreno(false);
            }}
          >
            <div
              className="price-modal-content letak-okno"
              role="dialog"
              aria-modal="true"
              aria-label="Cena z letáku"
              onClick={(e) => e.stopPropagation()}
            >
              <button
                className="price-modal-close"
                onClick={() => setOtevreno(false)}
                aria-label="Zavřít"
              >
                ✕
              </button>
              <div className="price-modal-header">
                <span className="price-modal-icon">📷</span>
                <h3>Z letáku</h3>
              </div>
              <div className="letak-detail-nazev">{letak.nazev}</div>
              <div className="letak-detail-cena">
                {letak.obchod && <span className="price-modal-store">{letak.obchod}</span>}
                {letak.cena !== null && (
                  <span className="price-modal-price">{cenaCesky(letak.cena)}</span>
                )}
                {letak.puvodniCena !== null && (
                  <s className="letak-puvodni">{cenaCesky(letak.puvodniCena)}</s>
                )}
              </div>
              <div className="letak-detail-udaje">
                {[letak.baleni, platnost && `platí ${platnost}`, letak.podminka]
                  .filter(Boolean)
                  .join(' · ')}
              </div>
              <LetakPorovnani
                letak={letak}
                vysledek={vysledek}
                zamceno={uklada}
                onVyber={(v) => uloz({ vybrano: v })}
              />
              <div className="letak-nadpis-obchod">
                {uklada ? 'Ukládám…' : 'Odkud je leták? (ťuknutím změníš)'}
              </div>
              <VyberObchodu
                hodnota={letak.obchod}
                onZmena={(o) => {
                  // Jiný leták = jiné porovnání, přepnutí se ruší.
                  if (o !== letak.obchod) void uloz({ obchod: o, vybrano: null });
                }}
              />
              <button
                type="button"
                className="cena-akce"
                disabled={uklada}
                onClick={() => void uloz(null)}
              >
                🔄 Cena už neplatí — najít aktuální
              </button>
            </div>
          </div>,
          document.body
        )}
    </>
  );
};

/** Cenovka položky — z fotky letáku, dokud platí, jinak běžná. */
export const Cenovka: React.FC<{ item: ShoppingItem }> = ({ item }) => {
  const dnes = useDnes();
  return item.letak && !jeProslyLetak(item.letak, dnes) ? (
    <LetakBadge item={item} letak={item.letak} />
  ) : (
    <PriceBadge item={item} />
  );
};

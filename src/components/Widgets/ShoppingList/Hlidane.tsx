// src/components/Widgets/ShoppingList/Hlidane.tsx
//
// HLÍDANÉ POLOŽKY (⭐ u nákupního seznamu)                      (21. 12. 2026)
// Seznam věcí, které rodina kupuje, až když jsou v akci. Jakmile je některá
// v letáku, ukáže se pod hlavičkou seznamu pruh s cenou a appka se zeptá,
// jestli ji přidat. Co se s čím porovnává, je v `api/hlidane.ts`; upozornění
// na telefon posílá `functions/src/hlidaneLetaky.ts`.
import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import { useShoppingList } from '../../../contexts/ShoppingListContext';
import { kdyPlatiText, type StavHlidane } from '../../../api/hlidane';
import type { PriceResult } from '../../../api/pricesAPI';
import { ObnovitCeny } from './ObnovitCeny';
import './ShoppingListModal.css';
import './Hlidane.css';

const Nabidka: React.FC<{ r: PriceResult }> = ({ r }) => (
  <>
    {r.isFuture && '⏳ '}
    <strong>{r.price}</strong> {r.store}
    <span className="hlidane-kdy"> {kdyPlatiText(r)}</span>
  </>
);

/** Jedna otázka „je to v letáku — přidat?" */
const Otazka: React.FC<{ stav: StavHlidane }> = ({ stav }) => {
  const { odpovezHlidane } = useShoppingList();
  const [uklada, setUklada] = useState(false);
  const [nejlepsi, ...dalsi] = stav.nove;

  const odpovez = async (pridat: boolean) => {
    setUklada(true);
    try {
      await odpovezHlidane(stav, pridat);
    } catch {
      alert('Nepodařilo se to uložit — zkontroluj internet a zkus to znovu.');
    } finally {
      setUklada(false);
    }
  };

  return (
    <li className="hlidane-otazka">
      <div className="hlidane-nazev">{stav.polozka.text}</div>
      <div>
        <Nabidka r={nejlepsi} />
      </div>
      <div className="hlidane-vyrobek">{nejlepsi.productName}</div>
      {dalsi.length > 0 && (
        <div className="hlidane-dalsi">
          Také: {dalsi
            .slice(0, 3)
            .map((r) => `${r.store} ${r.price}${r.isFuture ? ` ⏳ ${kdyPlatiText(r)}` : ''}`)
            .join(' · ')}
        </div>
      )}
      <div className="hlidane-tlacitka">
        <button type="button" className="ano" disabled={uklada} onClick={() => void odpovez(true)}>
          ＋ Přidat na seznam
        </button>
        <button type="button" disabled={uklada} onClick={() => void odpovez(false)}>
          Teď ne
        </button>
      </div>
    </li>
  );
};

const HlidaneOkno: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const { hlidane, stavyHlidanych, kNabidnuti, pridejHlidane, odeberHlidanou, obchody } =
    useShoppingList();
  const jenNekde = Object.values(obchody).includes('ne');
  const [text, setText] = useState('');
  const [uklada, setUklada] = useState(false);

  const pridej = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!text.trim() || uklada) return;
    setUklada(true);
    try {
      const pridano = await pridejHlidane(text);
      if (pridano.length === 0) alert('Tohle už se hlídá (nebo je to kratší než 3 písmena).');
      setText('');
    } catch {
      alert('Nepodařilo se to uložit — zkontroluj internet a zkus to znovu.');
    } finally {
      setUklada(false);
    }
  };

  const odeber = async (id: string, nazev: string) => {
    if (!confirm(`Přestat hlídat „${nazev}“?`)) return;
    try {
      await odeberHlidanou(id);
    } catch {
      alert('Nepodařilo se to odebrat. Zkus to znovu.');
    }
  };

  const nabidkyK = new Map((stavyHlidanych ?? []).map((s) => [s.polozka.id, s.nabidky]));
  // Naposledy přidané nahoře, ale co je zrovna v akci, má přednost.
  const serazene = [...hlidane].sort(
    (a, b) =>
      Number((nabidkyK.get(b.id)?.length ?? 0) > 0) - Number((nabidkyK.get(a.id)?.length ?? 0) > 0) ||
      b.pridano - a.pridano
  );

  return createPortal(
    <div
      className="price-modal-overlay"
      style={{ zIndex: 999999 }}
      onClick={(e) => {
        e.stopPropagation();
        onClose();
      }}
    >
      <div
        className="price-modal-content hlidane-okno"
        role="dialog"
        aria-modal="true"
        aria-label="Hlídané položky"
        onClick={(e) => e.stopPropagation()}
      >
        <button className="price-modal-close" onClick={onClose} aria-label="Zavřít">
          ✕
        </button>
        <div className="price-modal-header">
          <span className="price-modal-icon">⭐</span>
          <h3>Hlídám v letácích</h3>
        </div>

        {kNabidnuti.length > 0 && (
          <ul className="hlidane-otazky">
            {kNabidnuti.map((s) => (
              <Otazka key={s.polozka.id} stav={s} />
            ))}
          </ul>
        )}

        <form className="hlidane-pridat" onSubmit={(e) => void pridej(e)}>
          <textarea
            rows={2}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) void pridej(e);
            }}
            placeholder="Co hlídat? Jde i víc věcí: máslo, okurky efko, káva"
            aria-label="Co hlídat v letácích"
            maxLength={1000}
          />
          <button type="submit" disabled={uklada || !text.trim()}>
            {uklada ? 'Ukládám…' : 'Hlídat'}
          </button>
        </form>

        {hlidane.length === 0 ? (
          <p className="hlidane-prazdno">
            Napiš věci, které kupujete, když jsou v akci. Až budou v letáku, řeknu cenu a zeptám se,
            jestli je přidat na seznam.
          </p>
        ) : (
          <ul className="hlidane-seznam">
            {serazene.map((p) => {
              const nabidky = nabidkyK.get(p.id);
              return (
                <li key={p.id}>
                  <div>
                    <div className="hlidane-nazev">{p.text}</div>
                    <div className="hlidane-stav">
                      {nabidky?.[0] ? (
                        <Nabidka r={nabidky[0]} />
                      ) : stavyHlidanych === null ? (
                        'ceny se teď nepodařilo načíst'
                      ) : (
                        jenNekde ? 'v obchodech, kam chodíme, teď v akci není' : 'teď v žádném letáku není'
                      )}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void odeber(p.id, p.text)}
                    aria-label={`Přestat hlídat ${p.text}`}
                  >
                    🗑️
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        <ObnovitCeny />
      </div>
    </div>,
    document.body
  );
};

/** Hvězdička do hlavičky seznamu. */
export const HlidaneTlacitko: React.FC<{ className: string }> = ({ className }) => {
  const { kNabidnuti } = useShoppingList();
  const [otevreno, setOtevreno] = useState(false);
  return (
    <>
      <button
        type="button"
        className={`${className} hlidane-tlacitko`}
        onClick={() => setOtevreno(true)}
        title="Hlídané položky — ozvu se, až budou v letáku"
        aria-label="Hlídané položky"
      >
        ⭐
        {kNabidnuti.length > 0 && <span className="hlidane-pocet">{kNabidnuti.length}</span>}
      </button>
      {otevreno && <HlidaneOkno onClose={() => setOtevreno(false)} />}
    </>
  );
};

/** Pruh pod hlavičkou: co z hlídaných věcí je v letáku. Bez nálezu nic. */
export const HlidanePruh: React.FC = () => {
  const { kNabidnuti } = useShoppingList();
  const [otevreno, setOtevreno] = useState(false);
  const prvni = kNabidnuti[0];
  return (
    <>
      {prvni && (
        <button type="button" className="hlidane-pruh" onClick={() => setOtevreno(true)}>
          <span className="hlidane-pruh-text">
            ⭐ V letáku: <strong>{prvni.polozka.text}</strong> {prvni.nove[0].price} ({prvni.nove[0].store})
          </span>
          {kNabidnuti.length > 1 && <span>+{kNabidnuti.length - 1}</span>}
          <span className="hlidane-pruh-akce">Přidat?</span>
        </button>
      )}
      {otevreno && <HlidaneOkno onClose={() => setOtevreno(false)} />}
    </>
  );
};

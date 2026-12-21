// src/components/Widgets/ShoppingList/PriceDetailModal.tsx
import React from 'react';
import { createPortal } from 'react-dom';
import {
  type PriceResult,
  dodatekKCene,
  zapomenHledani,
} from '../../../api/pricesAPI';
import { deleteAliasBySearch, clearAliasCache } from '../../../api/aliasesAPI';
import { OBCHODY_S_CENAMI } from '../../../api/letakMatching';
import { kdyPlatiText } from '../../../api/hlidane';
import { useShoppingList } from '../../../contexts/ShoppingListContext';
import { useVerzeCen } from '../../../hooks/useVerzeCen';
import type { ShoppingItem } from '../../../types';
import { VyberObchodu } from './VyberObchodu';
import { ObchodyRodiny } from './ObchodyRodiny';
import { ObnovitCeny } from './ObnovitCeny';
import './ShoppingListModal.css';
import './Hlidane.css';

interface PriceDetailModalProps {
  isOpen: boolean;
  onClose: () => void;
  item: ShoppingItem;
  /** Prázdné = v letácích to není; okno pak nabídne ostatní možnosti. */
  offers: PriceResult[];
  onHledatRucne: () => void;
  onWrongProduct?: () => void; // Callback pro "toto není správný produkt"
}

const PriceDetailModal: React.FC<PriceDetailModalProps> = ({
  isOpen,
  onClose,
  item,
  offers,
  onHledatRucne,
  onWrongProduct,
}) => {
  const itemName = item.text;
  const vybrany = item.obchod ?? null;
  const { obchody, vyberObchod, vymenPolozku } = useShoppingList();
  const verzeCen = useVerzeCen();
  const [dodatek, setDodatek] = React.useState<{ bezLetaku: string[]; podobne: PriceResult[] }>({
    bezLetaku: [],
    podobne: [],
  });
  const [jinyObchod, setJinyObchod] = React.useState(false);

  React.useEffect(() => {
    if (!isOpen) {
      setJinyObchod(false);
      return;
    }
    let zije = true;
    const nechodime = Object.keys(obchody).filter((o) => obchody[o] === 'ne');
    dodatekKCene(itemName, offers, nechodime)
      .then((d) => {
        if (zije) setDodatek(d);
      })
      .catch(() => {
        /* bez dodatku; že ceny nejdou načíst, řekne cenovka */
      });
    return () => {
      zije = false;
    };
  }, [isOpen, itemName, offers, obchody, verzeCen]);

  const [learnedProduct, setLearnedProduct] = React.useState<string | null>(
    null
  );
  const [isDeleting, setIsDeleting] = React.useState(false);

  // Handler pro "Toto není správný produkt"
  const handleWrongProduct = async () => {
    setIsDeleting(true);

    // Smažeme aliasy pro tento hledaný výraz
    const deleted = await deleteAliasBySearch(itemName);

    // Vyčistíme cache — jen aliasy a spočítaná hledání. Stažené ceny se
    // aliasem nemění, jejich smazání stálo celé nové stažení `priceDeals`.
    clearAliasCache();
    zapomenHledani();

    console.log(
      `[PriceDetailModal] Smazáno ${deleted} aliasů pro "${itemName}"`
    );

    setIsDeleting(false);
    onClose();

    // Zavoláme callback pro zobrazení ručního hledání
    if (onWrongProduct) {
      onWrongProduct();
    }
  };

  // Reset při zavření
  React.useEffect(() => {
    if (!isOpen) {
      setLearnedProduct(null);
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const bezAkce = !!item.obchodBezAkce && !!vybrany && !offers.some((o) => o.store === vybrany);
  // Když se kupuje bez akce jinde, žádná nabídka není „ta hlavní".
  const bestOffer = bezAkce ? undefined : offers[0];
  const otherOffers = offers.slice(bestOffer ? 1 : 0, 6);
  const chybi = dodatek.bezLetaku.filter((o) => obchody[o] !== 'ne');

  const vymen = async (r: PriceResult) => {
    const nazev = r.productName;
    if (!nazev) return;
    if (!confirm(`Vyměnit na seznamu „${itemName}“ za „${nazev}“ (${r.store})?`)) return;
    onClose();
    await vymenPolozku(item.id, nazev, r.store);
  };

  // Potvrzení správného produktu — jen zpětná vazba.
  // Auto-učení aliasů je vypnuté (dělalo odpad); aliasy se spravují ručně v Nastavení.
  const handleLearn = (productName?: string) => {
    if (productName) setLearnedProduct(productName);
  };

  return createPortal(
    <div
      className="price-modal-overlay"
      onClick={onClose}
      style={{ zIndex: 999999 }}
    >
      <div className="price-modal-content" onClick={(e) => e.stopPropagation()}>
        <button className="price-modal-close" onClick={onClose}>
          ✕
        </button>

        <div className="price-modal-header">
          <span className="price-modal-icon">🏷️</span>
          <h3>{offers.length > 0 ? 'Nalezená akce' : 'V letácích to teď není'}</h3>
        </div>

        <div className="price-modal-search-term">
          Hledáno: <strong>{itemName}</strong>
        </div>

        {/* JINÝ VÝROBEK (převzato z Family-Dashboard, 29. 9. 2026) — přímo
            tahle položka v letácích není; ukazuje se podobný výrobek
            („vejce" → Vejce v aspiku) a okno to musí říct nahlas. */}
        {bestOffer?.jinyVyrobek && (
          <div
            className="price-modal-jiny"
            role="note"
            style={{
              margin: '0 0 10px',
              padding: '8px 10px',
              borderRadius: '8px',
              border: '1px dashed #9e9e9e',
              background: '#f5f5f5',
              color: '#333',
              fontSize: '0.85rem',
              lineHeight: 1.4,
            }}
          >
            V letácích teď není přímo „{itemName}". Níž je <strong>jiný výrobek</strong> — cenu
            ber jen orientačně a zkontroluj, jestli ti sedí.
          </div>
        )}

        {bezAkce && (
          <div className="cena-vybrano cena-vybrano-bez-akce">
            <span>
              📌 Koupit v obchodě <strong>{vybrany}</strong>, bez akce
            </span>
            <button
              type="button"
              className="cena-akce"
              onClick={() => void vyberObchod(item.id, null)}
            >
              ↩ Zrušit
            </button>
          </div>
        )}
        {offers.length === 0 && (
          <button type="button" className="cena-akce cena-akce-siroka" onClick={onHledatRucne}>
            🔍 Hledat pod jiným názvem
          </button>
        )}

        {/* Nejlepší nabídka */}
        {bestOffer && (
        <div
          className="price-modal-best"
          style={{
            opacity: bestOffer.isFuture ? 0.6 : 1,
            background: bestOffer.isFuture
              ? 'linear-gradient(135deg, #e0e0e0 0%, #c0c0c0 100%)'
              : bestOffer.jinyVyrobek
                ? 'linear-gradient(135deg, #FFFFFF 0%, #F2F2F2 100%)'
                : 'linear-gradient(135deg, #FFF9C4 0%, #FFEB3B 100%)',
            ...(bestOffer.jinyVyrobek ? { border: '2px dashed #9e9e9e' } : {}),
          }}
        >
          {bestOffer.isFuture && (
            <div
              style={{
                fontSize: '0.75rem',
                color: '#666',
                marginBottom: '4px',
                fontStyle: 'italic',
              }}
            >
              ⏳ Bude platit od{' '}
              {bestOffer.validityText?.split('–')[0]?.trim() || 'příště'}
            </div>
          )}
          {vybrany === bestOffer.store && (
            <div className="cena-vybrano">
              <span>📌 Obchod vybraný ručně</span>
              <button type="button" className="cena-akce" onClick={() => void vyberObchod(item.id, null)}>
                ↩ Zase nejvýhodnější
              </button>
            </div>
          )}
          <div className="price-modal-product-name">
            {bestOffer.productName || itemName}
          </div>
          <div className="price-modal-best-price">
            <span className="price-modal-store">{bestOffer.store}</span>
            <span className="price-modal-price">{bestOffer.price}</span>
            {bestOffer.unit && (
              <span
                style={{ fontSize: '0.8rem', color: '#666', marginLeft: '4px' }}
              >
                / {bestOffer.unit}
              </span>
            )}
          </div>
          {bestOffer.pricePerUnit && (
            <div
              style={{ fontSize: '0.75rem', color: '#888', marginTop: '2px' }}
            >
              ({bestOffer.pricePerUnit})
            </div>
          )}
          {bestOffer.validityText && !bestOffer.isFuture && (
            <div className="price-modal-validity">
              📅 {bestOffer.validityText}
            </div>
          )}
          {bestOffer.productUrl && (
            <a
              href={bestOffer.productUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="price-modal-link"
            >
              🔗 Zobrazit na Kupi.cz
            </a>
          )}

          {/* Tlačítko pro učení */}
          {learnedProduct === bestOffer.productName ? (
            <div
              style={{
                marginTop: '8px',
                padding: '8px 12px',
                backgroundColor: '#4CAF50',
                color: 'white',
                borderRadius: '6px',
                fontSize: '0.85rem',
                textAlign: 'center',
              }}
            >
              ✓ Zapamatováno! Příště najdu snáze.
            </div>
          ) : (
            <div style={{ display: 'flex', gap: '8px', marginTop: '8px' }}>
              <button
                onClick={() => handleLearn(bestOffer.productName)}
                style={{
                  flex: 1,
                  padding: '8px 12px',
                  backgroundColor: '#4CAF50',
                  color: 'white',
                  border: 'none',
                  borderRadius: '6px',
                  fontSize: '0.85rem',
                  cursor: 'pointer',
                }}
              >
                ✓ Správný
              </button>
              <button
                onClick={handleWrongProduct}
                disabled={isDeleting}
                style={{
                  flex: 1,
                  padding: '8px 12px',
                  backgroundColor: isDeleting ? '#ccc' : '#f44336',
                  color: 'white',
                  border: 'none',
                  borderRadius: '6px',
                  fontSize: '0.85rem',
                  cursor: isDeleting ? 'wait' : 'pointer',
                }}
              >
                {isDeleting ? '...' : '✕ Špatný'}
              </button>
            </div>
          )}
        </div>
        )}

        {/* Další nabídky */}
        {otherOffers.length > 0 && (
          <div className="price-modal-others">
            <div className="price-modal-others-title">{bestOffer ? 'Také v akci:' : 'V akci je to v:'}</div>
            {otherOffers.map((offer) => {
              return (
                <div
                  key={offer.store}
                  className="price-modal-other-item"
                  style={{
                    opacity: offer.isFuture ? 0.5 : 1,
                    backgroundColor: offer.isFuture ? '#f5f5f5' : 'transparent',
                  }}
                >
                  <div className="price-modal-other-main">
                    <span className="price-modal-other-store">
                      {offer.store}
                    </span>
                    <span className="price-modal-other-price">
                      {offer.price}
                      {offer.unit && (
                        <span style={{ fontSize: '0.7rem', color: '#888' }}>
                          {' '}
                          / {offer.unit}
                        </span>
                      )}
                    </span>
                    {offer.isFuture && (
                      <span
                        style={{
                          marginLeft: '8px',
                          fontSize: '0.7rem',
                          color: '#888',
                        }}
                      >
                        ⏳
                      </span>
                    )}
                    <button
                      type="button"
                      className="cena-akce cena-koupit-tady"
                      onClick={() => void vyberObchod(item.id, offer.store)}
                      aria-label={`Koupit v obchodě ${offer.store}`}
                    >
                      Koupit tady
                    </button>
                  </div>
                  {offer.validityText && (
                    <div
                      className="price-modal-other-validity"
                      style={{
                        marginLeft: '32px',
                        color: offer.isFuture ? '#888' : '#e67e22',
                      }}
                    >
                      {offer.validityText}
                      {bestOffer && Math.abs(offer.priceNum - bestOffer.priceNum) < 0.006 && ' · stejná cena'}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {/* Info o počtu variant */}
        {offers.length > 6 && (
          <div className="price-modal-more-info">
            ... a {offers.length - 6} dalších variant
          </div>
        )}

        {offers.length > 0 && otherOffers.length === 0 && (
          <p className="cena-poznamka">Jinde to v letácích, které sleduju, teď není.</p>
        )}
        {chybi.length > 0 && (
          <p className="cena-poznamka cena-chybi">
            ⚠️ {chybi.join(' a ')}: platný leták tu teď chybí, takže {chybi.length > 1 ? 'je' : 'ho'}{' '}
            neporovnávám. Doplní se samo, jakmile dorazí další letáky.
          </p>
        )}

        {dodatek.podobne.length > 0 && (
          <div className="price-modal-others">
            <div className="price-modal-others-title">Podobné jinde:</div>
            {dodatek.podobne.map((r) => (
              <div key={r.store} className="price-modal-other-item">
                <div className="price-modal-other-main">
                  <span className="price-modal-other-store">{r.store}</span>
                  <span className="price-modal-other-price">{r.price}</span>
                  <button
                    type="button"
                    className="cena-akce cena-koupit-tady"
                    onClick={() => void vymen(r)}
                    aria-label={`Vyměnit za ${r.productName} (${r.store})`}
                  >
                    Vyměnit
                  </button>
                </div>
                <div className="cena-podobny">
                  {r.productName} · {r.isFuture ? '⏳ ' : ''}
                  {kdyPlatiText(r)}
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Obchod i bez akce — „okurky stejně koupím v Albertu" */}
        {jinyObchod ? (
          <div className="cena-jiny-obchod">
            <div>Kde to koupíš, i když to tam v akci není?</div>
            <VyberObchodu
              popis="Kde to koupit bez akce"
              hodnota={bezAkce ? vybrany : null}
              vynechat={offers.map((o) => o.store).filter((o) => OBCHODY_S_CENAMI.some((x) => x === o))}
              onZmena={(o) => {
                setJinyObchod(false);
                void vyberObchod(item.id, o, true);
              }}
            />
          </div>
        ) : (
          <button
            type="button"
            className="cena-akce cena-akce-siroka"
            onClick={() => setJinyObchod(true)}
          >
            🛒 Koupit jinde, i bez akce
          </button>
        )}

        <details className="cena-obchody">
          <summary>🏪 Kam chodíme nakupovat</summary>
          <ObchodyRodiny />
        </details>
        <ObnovitCeny />
      </div>
    </div>,
    document.body
  );
};

export default PriceDetailModal;

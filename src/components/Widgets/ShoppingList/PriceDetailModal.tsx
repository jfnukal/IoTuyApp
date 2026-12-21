// src/components/Widgets/ShoppingList/PriceDetailModal.tsx
import React from 'react';
import { createPortal } from 'react-dom';
import {
  type PriceResult,
  zapomenHledani,
} from '../../../api/pricesAPI';
import { deleteAliasBySearch, clearAliasCache } from '../../../api/aliasesAPI';
import { ObchodyRodiny } from './ObchodyRodiny';
import { ObnovitCeny } from './ObnovitCeny';
import './ShoppingListModal.css';
import './Hlidane.css';

interface PriceDetailModalProps {
  isOpen: boolean;
  onClose: () => void;
  itemName: string;
  offers: PriceResult[];
  /** Obchod ručně vybraný u položky (i když ho teď v akci nemá). */
  vybrany: string | null;
  onVyberObchod: (obchod: string | null) => void;
  onWrongProduct?: () => void; // Callback pro "toto není správný produkt"
}

const PriceDetailModal: React.FC<PriceDetailModalProps> = ({
  isOpen,
  onClose,
  itemName,
  offers,
  vybrany,
  onVyberObchod,
  onWrongProduct,
}) => {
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

  if (!isOpen || offers.length === 0) return null;

  const bestOffer = offers[0];
  const otherOffers = offers.slice(1, 6); // Max 5 dalších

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
          <h3>Nalezená akce</h3>
        </div>

        <div className="price-modal-search-term">
          Hledáno: <strong>{itemName}</strong>
        </div>

        {/* JINÝ VÝROBEK (převzato z Family-Dashboard, 29. 9. 2026) — přímo
            tahle položka v letácích není; ukazuje se podobný výrobek
            („vejce" → Vejce v aspiku) a okno to musí říct nahlas. */}
        {bestOffer.jinyVyrobek && (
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

        {/* Nejlepší nabídka */}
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
              <button type="button" className="cena-akce" onClick={() => onVyberObchod(null)}>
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

        {/* Další nabídky */}
        {otherOffers.length > 0 && (
          <div className="price-modal-others">
            <div className="price-modal-others-title">Také v akci:</div>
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
                      onClick={() => onVyberObchod(offer.store)}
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
                      {Math.abs(offer.priceNum - bestOffer.priceNum) < 0.006 && ' · stejná cena'}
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

// src/components/Widgets/ShoppingList/FotoLetaku.tsx
//
// 📷 FOTKA Z LETÁKU → NÁKUPNÍ SEZNAM                      (30. 11. 2026)
// Jarek: „Když už mám leták fyzicky a prohlížím ho, můžu položku vyfotit, ty ji
// zapíšeš a jen zjistíš, zda není někde levnější. Pokud sám poznáš obchod, předvolíš
// a já můžu změnit."
//
// Tlačítko otevře rovnou fotoaparát. Nic se na seznam nezapíše samo — člověk vždycky
// vidí, co appka přečetla, a potvrdí to.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useShoppingList } from '../../../contexts/ShoppingListContext';
import { learnAlias, nactiNabidky } from '../../../api/pricesAPI';
import {
  cislo,
  jeOprava,
  jeProslyLetak,
  platnostTextem,
  poznejObchod,
  stojiZaNauceni,
  type LetakInfo,
  type PrectenaFotka,
  type TipObchodu,
  type VybranaNabidka,
  type VyrobekZFotky,
} from '../../../api/letakMatching';
import { CteniLetakuError, prectiLetak, pripravFotku } from '../../../AI/services/cteniLetaku';
import { useDnes } from '../../../hooks/useDnes';
import { LetakPorovnani } from './LetakPorovnani';
import { usePorovnani, type StavPorovnani } from './usePorovnani';
import { VyberObchodu } from './VyberObchodu';
import './ShoppingListModal.css';
import './LetakFoto.css';

/* Obchod z minulé fotky — kdo listuje letákem, fotí z něj víc věcí a na další
   stránce už logo být nemusí. Jen na dvě hodiny a jen pro stejnou platnost. */
let minule: { obchod: string; od: string | null; do: string | null; kdy: number } | null = null;
const MINULE_PLATI_MS = 2 * 60 * 60 * 1000;
const obchodZMinula = (f: PrectenaFotka): string | null => {
  if (!minule || Date.now() - minule.kdy > MINULE_PLATI_MS) return null;
  if (minule.od && f.od && minule.od !== f.od) return null;
  if (minule.do && f.do && minule.do !== f.do) return null;
  return minule.obchod;
};

interface Radek {
  v: VyrobekZFotky;
  vybrano: boolean;
  nazev: string;
  cena: string;
  prepnuto: VybranaNabidka | null;
}

const cenaDoPole = (c: number | null): string =>
  c === null ? '' : (Number.isInteger(c) ? String(c) : c.toFixed(2)).replace('.', ',');

const letakZRadku = (r: Radek, f: PrectenaFotka, obchod: string | null): LetakInfo => {
  const napsano = r.nazev.trim();
  // Oprava přečteného názvu platí i pro hledání; přezdívka („jogurt pro Johanku") ne.
  const oprava = napsano !== r.v.nazev && jeOprava(napsano, r.v.nazev);
  const cena = cislo(r.cena);
  return {
    obchod,
    nazev: oprava ? napsano : r.v.nazev,
    znacka: oprava ? null : r.v.znacka,
    baleni: r.v.baleni,
    cena,
    puvodniCena:
      r.v.puvodniCena !== null && cena !== null && r.v.puvodniCena > cena
        ? r.v.puvodniCena
        : null,
    podminka: r.v.podminka,
    od: f.od,
    do: f.do,
    vybrano: r.prepnuto,
  };
};

/* ── jeden vybraný výrobek z fotky ─────────────────────────────────────── */

interface VybranyProps {
  radek: Radek;
  letak: LetakInfo;
  onZmena: (zmena: Partial<Radek>) => void;
  onPorovnani: (p: StavPorovnani) => void;
}

const VybranyVyrobek: React.FC<VybranyProps> = ({ radek, letak, onZmena, onPorovnani }) => {
  const vysledek = usePorovnani(letak);
  const hlas = useRef(onPorovnani);
  hlas.current = onPorovnani;
  useEffect(() => {
    hlas.current(vysledek);
  }, [vysledek]);

  const cenaBezZmeny = radek.cena === cenaDoPole(radek.v.cena);
  return (
    <div className="letak-vyrobek">
      <div className="letak-vyrobek-hlava">
        <input
          className="letak-nazev"
          value={radek.nazev}
          maxLength={100}
          aria-label="Název na seznam"
          onChange={(e) => onZmena({ nazev: e.target.value, prepnuto: null })}
        />
        <button
          type="button"
          className="letak-odebrat"
          aria-label={`Nepřidávat ${radek.nazev}`}
          onClick={() => onZmena({ vybrano: false })}
        >
          ✕
        </button>
      </div>
      <div className="letak-vyrobek-udaje">
        <label>
          <input
            className="letak-cena"
            value={radek.cena}
            inputMode="decimal"
            placeholder="cena"
            aria-label="Cena z letáku v korunách"
            onChange={(e) => onZmena({ cena: e.target.value, prepnuto: null })}
          />{' '}
          Kč
        </label>
        {letak.puvodniCena !== null && (
          <s className="letak-puvodni">{cenaDoPole(letak.puvodniCena)} Kč</s>
        )}
        {radek.v.baleni && <span>{radek.v.baleni}</span>}
        {radek.v.podminka && <span className="letak-podminka">{radek.v.podminka}</span>}
      </div>
      {radek.v.cenaNejista && cenaBezZmeny && (
        <div className="letak-varovani">
          ⚠️ Cena mi nesedí se slevou na letáku — zkontroluj ji.
        </div>
      )}
      <LetakPorovnani
        letak={letak}
        vysledek={vysledek}
        onVyber={(prepnuto) => onZmena({ prepnuto })}
      />
    </div>
  );
};

/* ── okno ──────────────────────────────────────────────────────────────── */

type Stav =
  | { druh: 'cte' }
  | { druh: 'chyba'; zprava: string }
  | { druh: 'vysledek'; fotka: PrectenaFotka; tip: TipObchodu }
  | {
      druh: 'hotovo';
      pridano: string[];
      doplneno: string[];
      nepridano: string[];
      nauceno: string[];
    };

interface OknoProps {
  soubor: File;
  onZavrit: () => void;
  onVyfotit: () => void;
  onGalerie: () => void;
}

const OknoFotky: React.FC<OknoProps> = ({ soubor, onZavrit, onVyfotit, onGalerie }) => {
  const { pridejZLetaku } = useShoppingList();
  const dnes = useDnes();
  const [stav, setStav] = useState<Stav>({ druh: 'cte' });
  const [nahled, setNahled] = useState<string | null>(null);
  const [radky, setRadky] = useState<Radek[]>([]);
  const [obchod, setObchod] = useState<string | null>(null);
  const [rucneObchod, setRucneObchod] = useState(false);
  const [uklada, setUklada] = useState(false);
  const [pokus, setPokus] = useState(0);
  const porovnani = useRef(new Map<number, StavPorovnani>());

  useEffect(() => {
    const zruseni = new AbortController();
    porovnani.current.clear();
    setStav({ druh: 'cte' });
    setNahled(null);
    setRucneObchod(false);

    const precti = async () => {
      try {
        const obrazek = await pripravFotku(soubor);
        if (zruseni.signal.aborted) return;
        setNahled(obrazek);
        // Ceny se načítají zároveň; když nejdou, obchod se zkusí poznat jen z fotky.
        const [fotka, nabidky] = await Promise.all([
          prectiLetak(obrazek, zruseni.signal),
          nactiNabidky().catch(() => []),
        ]);
        if (zruseni.signal.aborted) return;
        const tip = poznejObchod(fotka, nabidky, obchodZMinula(fotka));
        setObchod(tip.obchod);
        setRadky(
          fotka.vyrobky.map((v) => ({
            v,
            vybrano: v.hlavni,
            nazev: v.nazev,
            cena: cenaDoPole(v.cena),
            prepnuto: null,
          }))
        );
        setStav({ druh: 'vysledek', fotka, tip });
      } catch (e) {
        if (zruseni.signal.aborted) return;
        if (!(e instanceof CteniLetakuError)) console.error('[FotoLetaku]', e);
        setStav({
          druh: 'chyba',
          zprava:
            e instanceof CteniLetakuError
              ? e.message
              : 'Fotku se nepodařilo přečíst. Zkus to znovu.',
        });
      }
    };
    void precti();
    return () => zruseni.abort();
  }, [soubor, pokus]);

  const zmen = (i: number, zmena: Partial<Radek>) =>
    setRadky((r) => r.map((x, j) => (j === i ? { ...x, ...zmena } : x)));

  const vybrane = useMemo(
    () => radky.map((r, i) => ({ r, i })).filter(({ r }) => r.vybrano),
    [radky]
  );
  const jdePridat =
    vybrane.length > 0 && vybrane.every(({ r }) => r.nazev.trim().length >= 2);

  const pridej = async (fotka: PrectenaFotka) => {
    if (!jdePridat || uklada) return;
    setUklada(true);
    const pridano: string[] = [];
    const doplneno: string[] = [];
    const nepridano: string[] = [];
    const nauceno: string[] = [];

    for (const { r, i } of vybrane) {
      const nazev = r.nazev.trim();
      const letak = letakZRadku(r, fotka, obchod);
      const p = porovnani.current.get(i);
      const nalez = p?.stav === 'hotovo' ? p.porovnani : null;
      // Datum na výřezu nebývá; bez konce by cena na seznamu nikdy nevypršela.
      if (!letak.od && !letak.do && nalez?.platnostVLetacich) {
        letak.od = nalez.platnostVLetacich.od ?? null;
        letak.do = nalez.platnostVLetacich.do ?? null;
      }
      try {
        const jak = await pridejZLetaku(nazev, letak);
        (jak === 'pridano' ? pridano : doplneno).push(nazev);
      } catch {
        nepridano.push(nazev);
        continue;
      }
      /* UČENÍ SLOVNÍKU: jak tomu říká leták (a rodina) × jak kupi.cz. Jen po
         potvrzení a jen když nabídka sedí obchodem i cenou na haléř. */
      const cil = nalez?.nazevVLetacich ?? letak.nazev;
      for (const z of new Set([letak.nazev, nazev])) {
        if (!stojiZaNauceni(z, cil)) continue;
        try {
          await learnAlias(z, cil);
          nauceno.push(`„${z}“ = „${cil}“`);
        } catch (e) {
          console.error('[FotoLetaku] Název se nepodařilo naučit:', e);
        }
      }
    }

    if (obchod) minule = { obchod, od: fotka.od, do: fotka.do, kdy: Date.now() };
    setUklada(false);
    setStav({ druh: 'hotovo', pridano, doplneno, nepridano, nauceno });
  };

  const dalsiFotka = (
    <div className="letak-tlacitka">
      <button type="button" className="letak-btn letak-btn-hlavni" onClick={onVyfotit}>
        📷 Vyfotit další
      </button>
      <button type="button" className="letak-btn" onClick={onGalerie}>
        🖼️ Z galerie
      </button>
    </div>
  );

  return createPortal(
    <div
      className="price-modal-overlay"
      style={{ zIndex: 999999 }}
      onClick={(e) => e.stopPropagation()}
    >
      <div
        className="price-modal-content letak-okno"
        role="dialog"
        aria-modal="true"
        aria-label="Fotka z letáku"
      >
        <button className="price-modal-close" onClick={onZavrit} aria-label="Zavřít">
          ✕
        </button>
        <div className="price-modal-header">
          <span className="price-modal-icon">📷</span>
          <h3>Z letáku</h3>
        </div>

        {stav.druh === 'cte' && (
          <div className="letak-cte">
            {nahled && <img src={nahled} alt="Vyfocený leták" />}
            <div className="letak-cte-text" role="status">
              Čtu leták…
            </div>
          </div>
        )}

        {stav.druh === 'chyba' && (
          <>
            <div className="letak-chyba" role="alert">
              {stav.zprava}
            </div>
            <div className="letak-tlacitka">
              <button type="button" className="letak-btn" onClick={() => setPokus((p) => p + 1)}>
                🔄 Zkusit tutéž fotku znovu
              </button>
            </div>
            {dalsiFotka}
          </>
        )}

        {stav.druh === 'vysledek' && (
          <>
            <div className="letak-souhrn">
              {nahled && <img src={nahled} alt="Vyfocený leták" />}
              <div>
                <div className="letak-tip">
                  {rucneObchod ? `Leták: ${obchod}` : stav.tip.duvod}
                </div>
                {platnostTextem(stav.fotka.od, stav.fotka.do) && (
                  <div className="letak-platnost">
                    📅 {platnostTextem(stav.fotka.od, stav.fotka.do)}
                  </div>
                )}
              </div>
            </div>
            <VyberObchodu
              hodnota={obchod}
              onZmena={(o) => {
                if (o !== obchod) setRadky((r) => r.map((x) => ({ ...x, prepnuto: null })));
                setObchod(o);
                setRucneObchod(true);
              }}
            />
            {jeProslyLetak(stav.fotka, dnes) && (
              <div className="letak-varovani">
                ⚠️ Tenhle leták už skončil. Na seznam to přidám, ale cena už neplatí.
              </div>
            )}

            {vybrane.map(({ r, i }) => (
              <VybranyVyrobek
                key={i}
                radek={r}
                letak={letakZRadku(r, stav.fotka, obchod)}
                onZmena={(z) => zmen(i, z)}
                onPorovnani={(p) => porovnani.current.set(i, p)}
              />
            ))}

            {vybrane.length < radky.length && (
              <>
                <div className="letak-dalsi-nadpis">
                  {vybrane.length === 0
                    ? 'Ťukni na to, co chceš přidat:'
                    : 'Na fotce je ještě (ťuknutím přidáš):'}
                </div>
                <div className="letak-dalsi">
                  {radky.map(
                    (r, i) =>
                      !r.vybrano && (
                        <button
                          key={i}
                          type="button"
                          className="letak-dalsi-polozka"
                          onClick={() => zmen(i, { vybrano: true })}
                        >
                          ＋ {r.nazev}
                          {r.cena ? ` · ${r.cena} Kč` : ''}
                        </button>
                      )
                  )}
                </div>
              </>
            )}

            <button
              type="button"
              className="letak-btn letak-btn-hlavni letak-btn-pridat"
              disabled={!jdePridat || uklada}
              onClick={() => pridej(stav.fotka)}
            >
              {uklada
                ? 'Přidávám…'
                : vybrane.length > 1
                  ? `Přidat na seznam (${vybrane.length})`
                  : 'Přidat na seznam'}
            </button>
          </>
        )}

        {stav.druh === 'hotovo' && (
          <>
            {stav.pridano.length > 0 && (
              <div className="letak-hotovo">
                ✅ Na seznamu: <strong>{stav.pridano.join(', ')}</strong>
              </div>
            )}
            {stav.doplneno.length > 0 && (
              <div className="letak-hotovo">
                ✅ Už tam bylo, doplnil jsem cenu z letáku:{' '}
                <strong>{stav.doplneno.join(', ')}</strong>
              </div>
            )}
            {stav.nepridano.length > 0 && (
              <div className="letak-chyba" role="alert">
                Nepodařilo se uložit: {stav.nepridano.join(', ')}. Zkontroluj internet a vyfoť to
                znovu.
              </div>
            )}
            {stav.nauceno.length > 0 && (
              <div className="letak-nauceno">📖 Naučil jsem se: {stav.nauceno.join(', ')}</div>
            )}
            {dalsiFotka}
            <button type="button" className="letak-btn letak-btn-pridat" onClick={onZavrit}>
              Hotovo
            </button>
          </>
        )}
      </div>
    </div>,
    document.body
  );
};

/* ── tlačítko ──────────────────────────────────────────────────────────── */

export const FotoLetaku: React.FC<{ className: string }> = ({ className }) => {
  const fotak = useRef<HTMLInputElement>(null);
  const galerie = useRef<HTMLInputElement>(null);
  const [soubor, setSoubor] = useState<File | null>(null);

  const vybrano = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (f) setSoubor(f);
    e.target.value = ''; // jinak by tatáž fotka podruhé nic neudělala
  };

  return (
    <>
      <button
        type="button"
        className={className}
        onClick={() => fotak.current?.click()}
        title="Vyfotit z letáku"
        aria-label="Vyfotit z letáku"
      >
        📷
      </button>
      {/* Dvě pole schválně: s `capture` se otevře rovnou fotoaparát, bez něj
          galerie (novější Android v galerii fotoaparát nenabízí). */}
      <input
        ref={fotak}
        type="file"
        accept="image/*"
        capture="environment"
        hidden
        onChange={vybrano}
      />
      <input ref={galerie} type="file" accept="image/*" hidden onChange={vybrano} />
      {soubor && (
        <OknoFotky
          soubor={soubor}
          onZavrit={() => setSoubor(null)}
          onVyfotit={() => fotak.current?.click()}
          onGalerie={() => galerie.current?.click()}
        />
      )}
    </>
  );
};

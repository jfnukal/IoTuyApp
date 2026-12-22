// src/tuya/components/cards/HeatingCard.tsx
import React, { useState, useRef, useEffect } from 'react';
import type { DeviceCardProps } from '../../../types';
import { getTemperature, getStatusValue } from '../../utils/deviceHelpers';
import { useRooms } from '../../hooks/useRooms';
import DebugSection from './DebugSection';
import './HeatingCard.css';

// Rozsah a krok cílové teploty (°C)
const TEMP_MIN = 5;
const TEMP_MAX = 30;
const TEMP_STEP = 0.5;
// Kolik ms po posledním klepnutí na − / + se teplota odešle
const SEND_DELAY_MS = 1500;
// Starší neodeslané klepnutí se zahodí (víc než 20s limit povelu, na který může čekat)
const MAX_TAP_AGE_MS = 30 * 1000;

const SELECTABLE_MODES = ['auto', 'manual', 'comfort', 'eco', 'holiday', 'BOOST'];

const HeatingCard: React.FC<DeviceCardProps & { isDebugVisible?: boolean }> = ({
  device,
  onControl,
  isDebugVisible = false,
  onHeaderClick,
}) => {
  const [isAdjusting, setIsAdjusting] = useState(false);

  // 🏠 Načti místnosti pro zobrazení názvu
  const { rooms } = useRooms();
  const room = rooms.find(r => r.id === device.roomId);

  // Teplota naklikaná tlačítky − / +, kterou topení ještě nepotvrdilo
  const [localTempSet, setLocalTempSet] = useState<number | null>(null);
  const wantedTemp = useRef<number | null>(null);
  const lastTapAt = useRef(0);
  const sendTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const sendTemp = useRef<() => void>(() => {});
  const isSending = useRef(false);

  // Vybraný režim, dokud ho topení nepotvrdí
  const [pendingMode, setPendingMode] = useState<string | null>(null);

  // Zavření karty nebo zhasnutí displeje před odesláním: naklikanou teplotu
  // odeslat hned — uspaná stránka by ji poslala až po probuzení, třeba ráno
  useEffect(() => {
    const sendNow = () => {
      if (sendTimer.current) {
        clearTimeout(sendTimer.current);
        sendTimer.current = null;
        sendTemp.current();
      }
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') sendNow();
    };

    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      sendNow();
    };
  }, []);

  // 🎨 Zjisti nastavení karty
  const cardSize = device.cardSettings?.size || 'medium';
  const cardLayout = device.cardSettings?.layout || 'default';

  // Získej hodnoty z status
  const tempCurrent = getTemperature(device.status);
  const tempSetRaw = getStatusValue(device.status, 'temp_set');
  const tempSet = typeof tempSetRaw === 'number' ? tempSetRaw / 10 : undefined;
  const mode = getStatusValue(device.status, 'mode') || 'auto';
  const valve = getStatusValue(device.status, 'valve'); // 🆕 Stav ventilu

  // 🆕 Zobrazovaná teplota - buď naklikaná nebo z API (undefined = neznámá)
  const displayTempSet = localTempSet !== null ? localTempSet : tempSet;
  const displayTempText =
    displayTempSet !== undefined ? displayTempSet.toFixed(1) : '--';

  // Klepnutí na − / + (jen lokální změna, odešle se až chvíli po posledním)
  const handleTempStep = (step: number) => {
    const base = wantedTemp.current ?? tempSet;
    if (!onControl || !device.online || base === undefined) return;

    const rounded = Math.round((base + step) / TEMP_STEP) * TEMP_STEP;
    const next = Math.min(TEMP_MAX, Math.max(TEMP_MIN, rounded));
    wantedTemp.current = next;
    lastTapAt.current = Date.now();
    setLocalTempSet(next);

    sendTemp.current = handleTempSend;
    if (sendTimer.current) clearTimeout(sendTimer.current);
    sendTimer.current = setTimeout(handleTempSend, SEND_DELAY_MS);
  };

  // Odeslání naklikané teploty do API
  const handleTempSend = async () => {
    sendTimer.current = null;
    const target = wantedTemp.current;
    if (!onControl || target === null) return;
    if (Date.now() - lastTapAt.current > MAX_TAP_AGE_MS) {
      // Stránka mezitím spala — takhle starý povel už nikdo nečeká
      wantedTemp.current = null;
      setLocalTempSet(null);
      return;
    }
    if (isSending.current) {
      // Předchozí povel ještě běží — počkat, ať se nepředběhnou
      sendTimer.current = setTimeout(handleTempSend, 300);
      return;
    }

    isSending.current = true;
    setIsAdjusting(true);
    try {
      // Připrav příkazy - vždy nastavit teplotu
      const commands: { code: string; value: any }[] = [
        { code: 'temp_set', value: Math.round(target * 10) },
      ];
      
      // Změň režim na manual JEN pokud byl v "auto" (Program)
      if (mode === 'auto') {
        commands.push({ code: 'mode', value: 'manual' });
        console.log('🌡️ Teplota nastavena na', target, '+ režim změněn z auto na manual');
      } else {
        console.log('🌡️ Teplota nastavena na', target, '(režim zůstává:', mode, ')');
      }
      
      await onControl(device.id, commands);
    } catch (error) {
      console.error('Chyba při nastavení teploty:', error);
    } finally {
      isSending.current = false;
      setIsAdjusting(false);
      // Mezitím naklikaná další změna se nesmí ztratit
      if (wantedTemp.current === target) {
        wantedTemp.current = null;
        setLocalTempSet(null);
      }
    }
  };

  const handleModeChange = async (newMode: string) => {
    if (!onControl || !device.online) return;

    setPendingMode(newMode);
    try {
      await onControl(device.id, [{ code: 'mode', value: newMode }]);
    } catch (error) {
      console.error('❌ HEATING: Chyba při změně režimu:', error);
    } finally {
      setPendingMode(null);
    }
  };

  const getModeLabel = (mode: string) => {
    const modes: Record<string, string> = {
      comfort: 'Komfort',
      auto: 'Program',
      holiday: 'Dovolená',
      eco: 'ECO',
      manual: 'Ruční',
      BOOST: 'BOOST',
      temp_auto: 'Dočasná',
      comfortable: 'Komfort',
    };
    return modes[mode] || mode;
  };

// 🆕 Sestavení názvu podle nastavení
const getDisplayName = (): string | null => {
  const showName = device.cardSettings?.showName !== false;
  const showCustomName = device.cardSettings?.showCustomName !== false;
  
  const parts: string[] = [];
  
  // Přidej customName, pokud existuje a má se zobrazit
  if (showCustomName && device.customName) {
    parts.push(device.customName);
  }
  
  // Přidej originální název, pokud se má zobrazit
  if (showName && device.name) {
    // Nepřidávej duplicitu
    if (!parts.includes(device.name)) {
      parts.push(device.name);
    }
  }
  
  // Pokud není co zobrazit, vrať null
  if (parts.length === 0) {
    return null;
  }
  
  return parts.join(' | ');
};

  // 🆕 Ikona podle režimu
  const getModeIcon = (mode: string) => {
    const icons: Record<string, string> = {
      comfort: '😊',
      auto: '📅',
      holiday: '🏖️',
      eco: '🌿',
      manual: '✋',
      BOOST: '🚀',
      temp_auto: '⏱️',
    };
    return icons[mode] || '🔄';
  };

  return (
    <div
      className={`tuya-device-card heating ${
        device.online ? 'online' : 'offline'
      } size-${cardSize} layout-${cardLayout}`}
    >
      {/* Header - klikatelný pro otevření modalu */}
      <div
        className="tuya-card-header heating-header clickable-header"
        onClick={onHeaderClick}
        style={{ cursor: onHeaderClick ? 'pointer' : 'default' }}
      >
        <div className="device-info">
          <span className="device-icon">🔥</span>
          <div className={`device-names ${!getDisplayName() ? 'no-title' : ''}`}>
            {getDisplayName() && (
              <h3 className="device-name">{getDisplayName()}</h3>
            )}
            <div className="device-subtitle">
              <span className="device-category">Topení</span>
              {room && (
                <>
                  <span className="subtitle-separator">•</span>
                  <span className="device-room">{room.icon} {room.name}</span>
                </>
              )}
            </div>
          </div>
        </div>

        <div className="device-status-indicator">
          <div className="status-badges">
            {device.sub && (
              <span className="zigbee-badge" title="Zigbee zařízení">
                Z
              </span>
            )}
            <span
              className={`status-dot ${device.online ? 'online' : 'offline'}`}
            ></span>
          </div>
          {device.lastUpdated && (
            <div className="last-updated-header">
              {new Date(device.lastUpdated).toLocaleTimeString('cs-CZ', {
                hour: '2-digit',
                minute: '2-digit',
              })}
            </div>
          )}
        </div>
      </div>

      {/* Body - Kompaktní layout s tlačítky − / + */}
      <div className="tuya-card-body heating-body-compact">
        {tempCurrent !== undefined ? (
          <div className="heating-compact-layout">
            {/* Levá strana - Cílová teplota. Tlačítka místo posuvníku: ten se
                chytal při posouvání stránky prstem a přenastavil topení */}
            <div className="vertical-temp-control">
              <button
                className="temp-step-btn"
                onClick={() => handleTempStep(TEMP_STEP)}
                disabled={
                  !device.online ||
                  pendingMode !== null ||
                  displayTempSet === undefined ||
                  displayTempSet >= TEMP_MAX
                }
                aria-label="Zvýšit cílovou teplotu"
              >
                +
              </button>

              <div className="temp-value-display">
                {displayTempText}°C
                {localTempSet !== null && (
                  <span style={{ fontSize: '0.6em', opacity: 0.7 }}> ⏳</span>
                )}
              </div>

              <button
                className="temp-step-btn"
                onClick={() => handleTempStep(-TEMP_STEP)}
                disabled={
                  !device.online ||
                  pendingMode !== null ||
                  displayTempSet === undefined ||
                  displayTempSet <= TEMP_MIN
                }
                aria-label="Snížit cílovou teplotu"
              >
                −
              </button>
            </div>

            {/* Pravá strana - Budík */}
            <div className="thermometer-compact">
              {/* Cíl v rohu */}
              <div className="target-badge-compact">
                Cíl: <strong>{displayTempText}°C</strong>
                {valve !== undefined && (
                  <span
                    style={{
                      marginLeft: '8px',
                      fontSize: '0.85em',
                      opacity: 0.8,
                    }}
                  >
                    | Ventil: {valve}%
                  </span>
                )}
              </div>

              {/* SVG Kruhový ukazatel */}
              <svg className="thermometer-svg-compact" viewBox="0 0 160 160">
                {/* Pozadí kruhu */}
                <circle
                  cx="80"
                  cy="80"
                  r="65"
                  fill="none"
                  stroke="rgba(255, 255, 255, 0.1)"
                  strokeWidth="12"
                />

                {/* Aktivní oblouk (aktuální teplota) */}
                <circle
                  cx="80"
                  cy="80"
                  r="65"
                  fill="none"
                  stroke="#ff6b6b"
                  strokeWidth="12"
                  strokeLinecap="round"
                  strokeDasharray={`${((tempCurrent - 5) / 25) * 408} 408`}
                  transform="rotate(-90 80 80)"
                  style={{
                    filter: 'drop-shadow(0 0 8px rgba(255, 107, 107, 0.5))',
                    transition: 'stroke-dasharray 0.5s ease',
                  }}
                />

                {/* Cílová teplota značka (žlutá čárka) */}
                <line
                  x1="80"
                  y1="15"
                  x2="80"
                  y2="30"
                  stroke="#ffc107"
                  strokeWidth={displayTempSet !== undefined ? 4 : 0}
                  strokeLinecap="round"
                  transform={`rotate(${
                    (((displayTempSet ?? 5) - 5) / 25) * 360
                  } 80 80)`}
                  style={{
                    filter: 'drop-shadow(0 0 6px rgba(255, 193, 7, 0.8))',
                  }}
                />

                {/* Prostřední text - aktuální teplota */}
                <text
                  x="80"
                  y="85"
                  textAnchor="middle"
                  fontSize="36"
                  fontWeight="700"
                  fill="#ff6b6b"
                >
                  {tempCurrent.toFixed(1)}
                </text>
                <text
                  x="80"
                  y="105"
                  textAnchor="middle"
                  fontSize="16"
                  fill="#888"
                >
                  °C
                </text>
              </svg>

              {/* Režim pod budíkem - výběr ze seznamu (postupné přepínání
                  posílalo topení i všechny režimy po cestě) */}
              <select
                className="mode-compact"
                value={pendingMode ?? mode}
                onChange={(e) => handleModeChange(e.target.value)}
                disabled={
                  !device.online ||
                  isAdjusting ||
                  pendingMode !== null ||
                  localTempSet !== null
                }
                title="Vyber režim topení"
                aria-label="Režim topení"
              >
                {/* Režim, který v nabídce není (třeba Dočasná), jen ukázat */}
                {!SELECTABLE_MODES.includes(mode) && (
                  <option value={mode}>
                    {getModeIcon(mode)} {getModeLabel(mode)}
                  </option>
                )}
                {SELECTABLE_MODES.map((m) => (
                  <option key={m} value={m}>
                    {pendingMode === m ? '⏳' : getModeIcon(m)} {getModeLabel(m)}
                  </option>
                ))}
              </select>
            </div>
          </div>
        ) : (
          <div className="no-data">Žádná data</div>
        )}
      </div>

      {/* Debug Section */}
      <DebugSection device={device} isVisible={isDebugVisible} />
    </div>
  );
};

export default React.memo(HeatingCard);

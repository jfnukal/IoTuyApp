// src/components/Settings/SettingsPage.tsx
import React, { useState, useEffect, useRef } from 'react';
import { useAuth } from '../../contexts/AuthContext';
import { Navigate, useNavigate } from 'react-router-dom';
import SettingsMenu, { type MenuSection } from './SettingsMenu';
import SettingsPanel from './SettingsPanel';
import {
  settingsService,
  type AppSettings,
} from '../../services/settingsService';
import './SettingsPage.css';

const SettingsPage: React.FC = () => {
  const { currentUser } = useAuth();
  const [activeSection, setActiveSection] = useState<MenuSection>('dashboard');
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const navigate = useNavigate();

  // Změna čekající na uložení (ukládá se 1 s po poslední úpravě)
  const pendingRef = useRef<AppSettings | null>(null);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  // Stránka je přístupná všem přihlášeným uživatelům (ochrana je na úrovni Firebase Auth)
  const isDad = !!currentUser;

  useEffect(() => {
    loadSettings();
    
    // Spustit API check JEDNOU při otevření
    const checkAPIs = async () => {
      await settingsService.checkAllAPIs();
      await refreshStatuses();
    };

    const checkTimer = setTimeout(checkAPIs, 1000);

    // 🆕 Automatická kontrola na pozadí
    let autoCheckInterval: NodeJS.Timeout | null = null;
    let closed = false;

    const setupAutoCheck = async () => {
      const currentSettings = await settingsService.loadSettings();
      if (closed) return;

      // Zrušit předchozí interval
      if (autoCheckInterval) {
        clearInterval(autoCheckInterval);
      }

      // Pokud je automatická kontrola povolena
      if (currentSettings.systemSettings.autoCheckEnabled) {
        const intervalMs = currentSettings.systemSettings.apiCheckIntervalMinutes * 60 * 1000;
        
        console.log(`✅ Automatická kontrola API zapnuta (každých ${currentSettings.systemSettings.apiCheckIntervalMinutes} minut)`);
        
        autoCheckInterval = setInterval(async () => {
          console.log('🔄 Automatická kontrola API...');
          await settingsService.checkAllAPIs();
          await refreshStatuses();
        }, intervalMs);
      }
    };

    // Nastavit auto-check po načtení
    const autoCheckTimer = setTimeout(setupAutoCheck, 2000);

    // Cleanup
    return () => {
      closed = true;
      clearTimeout(checkTimer);
      clearTimeout(autoCheckTimer);
      if (autoCheckInterval) {
        clearInterval(autoCheckInterval);
      }
      savePending(); // odchod hned po změně ji nesmí zahodit
    };
  }, []);

  const loadSettings = async () => {
    try {
      setIsLoading(true);
      // loadSettings vrací při chybě výchozí hodnoty a první změna by jimi
      // přepsala všechno uložené. loadTuyaSyncSettings čte totéž, ale chybu
      // přizná (null) → pak nic nenabízet k úpravám.
      if (!(await settingsService.loadTuyaSyncSettings())) return;
      const loadedSettings = await settingsService.loadSettings();
      setSettings(loadedSettings);
    } catch (error) {
      console.error('Chyba při načítání nastavení:', error);
    } finally {
      setIsLoading(false);
    }
  };

  // Po kontrole API převzít jen stavy služeb — ne celé nastavení, to by
  // vrátilo zpět, co mezitím uživatel na stránce změnil
  const refreshStatuses = async () => {
    const loaded = await settingsService.loadSettings();
    setSettings((prev) =>
      prev && { ...prev, apiStatuses: loaded.apiStatuses, fcmStats: loaded.fcmStats }
    );
  };

  const savePending = async () => {
    clearTimeout(saveTimerRef.current);
    const pending = pendingRef.current;
    if (!pending) return;
    pendingRef.current = null;
    try {
      await settingsService.saveSettings(pending);
      setSaveFailed(false);
      console.log('✅ Nastavení automaticky uloženo');
    } catch (error) {
      setSaveFailed(true);
      console.error('❌ Chyba při ukládání:', error);
    } finally {
      if (!pendingRef.current) setIsSaving(false);
    }
  };

  const handleSettingsChange = async (newSettings: AppSettings) => {
    setSettings(newSettings);

    // Auto-save po 1 sekundě
    setIsSaving(true);
    pendingRef.current = newSettings;
    clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(savePending, 1000);
  };

  // Redirect pokud není dad
  if (!isDad) {
    return <Navigate to="/" replace />;
  }

  if (isLoading) {
    return (
      <div className="settings-loading">
        <div className="spinner">🔄</div>
        <p>Načítám nastavení...</p>
      </div>
    );
  }

  if (!settings) {
    return (
      <div className="settings-loading">
        <p>Nastavení se nepodařilo načíst. Zkontroluj připojení k internetu.</p>
        <button className="back-button" style={{ marginTop: 20 }} onClick={loadSettings}>
          Zkusit znovu
        </button>
        <button className="back-button" style={{ marginTop: 12 }} onClick={() => navigate('/')}>
          ← Zpět na Dashboard
        </button>
      </div>
    );
  }

  return (
    <div className="settings-page">
      {/* Header s navigací */}
      <div className="settings-header">
        <button className="back-button" onClick={() => navigate('/')}>
          ← Zpět na Dashboard
        </button>
        <h1>⚙️ Nastavení</h1>
      </div>
      <div className="settings-container">
        <div className="settings-sidebar">
          <SettingsMenu
            activeSection={activeSection}
            onSectionChange={setActiveSection}
          />
        </div>

        <div className="settings-content">
          {isSaving && <div className="saving-indicator">💾 Ukládám...</div>}
          {saveFailed && !isSaving && (
            <div className="saving-indicator">⚠️ Změna se neuložila, zkus to prosím znovu</div>
          )}

          <SettingsPanel
            section={activeSection}
            settings={settings}
            onSettingsChange={handleSettingsChange}
            onRefreshStatuses={refreshStatuses}
          />
        </div>
      </div>
    </div>
  );
};

export default SettingsPage;

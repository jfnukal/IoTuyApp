// src/components/DashboardV2/V2Shell.tsx
// Shell pro všechny /v2/* stránky. Zůstane namountovaný při přechodu mezi nimi.
// Outlet renderuje aktuální podstránku s animací dle směru navigace.

import React, { useEffect } from 'react';
import { Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useV2Swipe } from './useV2Swipe';
import { getNavDir, clearNavDir } from './navDirection';
import { applyGridConfig, loadGridConfig } from './gridConfig';
import { applyMobileOrder, loadMobileOrder } from './mobileOrderConfig';
import { applyColWidths, loadColWidths } from './colWidthConfig';
import { useAutoReload } from '../../hooks/useAutoReload';

// Načti konfigurace jednou při mountu shellu
applyGridConfig(loadGridConfig());
applyMobileOrder(loadMobileOrder());
applyColWidths(loadColWidths());

const V2Shell: React.FC = () => {
  useV2Swipe();      // aktivní na všech /v2/* stránkách
  useAutoReload();   // denní 5:00 reload + visibility + heartbeat

  const location = useLocation();
  const dir = getNavDir(); // čtení synchronně při renderu

  // Po animaci smaž směr (400 ms = délka CSS animace)
  useEffect(() => {
    if (!dir) return;
    const t = setTimeout(clearNavDir, 400);
    return () => clearTimeout(t);
  }, [location.pathname]); // eslint-disable-line react-hooks/exhaustive-deps

  // Ťuknutí na notifikaci vzkazu/úkolu při otevřené aplikaci → stránka se vzkazy
  // (posílá firebase-messaging-sw.js). S otevřeným oknem se nepřepíná, ať se
  // nezahodí, co je v něm rozdělané.
  const navigate = useNavigate();
  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.data?.type !== 'otevri-stranku' || e.data.cesta !== '/more') return;
      if (location.pathname === '/more') return;
      if (document.querySelector('[class*="modal-overlay"], .rform-overlay, .rim-overlay, .event-form-overlay')) return;
      navigate('/more');
    };
    navigator.serviceWorker?.addEventListener('message', onMessage);
    return () => navigator.serviceWorker?.removeEventListener('message', onMessage);
  }, [navigate, location.pathname]);

  return (
    // key způsobí remount vnitřního divu → spustí CSS animaci
    <div key={location.pathname} className={`v2-page ${dir ? `v2-page--${dir}` : ''}`}>
      <Outlet />
    </div>
  );
};

export default V2Shell;

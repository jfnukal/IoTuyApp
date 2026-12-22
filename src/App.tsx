import { useState, useEffect, Suspense } from 'react';
import './styles/index.css';
import { useAuth } from './contexts/AuthContext';
import { useFirestore } from './hooks/useFirestore';
import Login from './components/Login';
import { firestoreService } from './services/firestoreService';
import CalendarProvider from './components/Widgets/Calendar/CalendarProvider';
import { NotificationProvider } from './components/Notifications/NotificationProvider';
import { useNavigate, useLocation } from 'react-router-dom';
import { AppRoutes } from './routes';
import { AiWidget } from './AI/components/AiWidget';
import { CalendarBridge } from './AI/components/CalendarBridge';
import { DishwasherBridge } from './AI/components/DishwasherBridge';
import { RecipeBridge } from './AI/components/RecipeBridge';
import { RoomsProvider } from './contexts/RoomsContext';

// 🆕 Komponenta pro načítání (Spinner)
// Zobrazí se okamžitě, když uživatel klikne na stránku, která se teprve stahuje
// Opravený PageLoader v App.tsx
const PageLoader = ({ text = 'Načítám aplikaci...' }: { text?: string }) => (
  <div
    className="flex items-center justify-center w-full"
    style={{
      minHeight: '100vh',
      height: '100vh',
      background: 'linear-gradient(135deg, #667eea 0%, #764ba2 100%)',
      display: 'flex' /* Jistota pro centrování */,
      flexDirection: 'column',
      justifyContent: 'center',
      alignItems: 'center',
    }}
  >
    <div className="text-center">
      {/* CSS Spinner bez emoji */}
      <div className="spinner-global"></div>
      <p
        style={{
          color: 'rgba(255,255,255,0.9)',
          marginTop: '20px',
          fontSize: '1.2rem',
          fontFamily: 'sans-serif',
        }}
      >
        {text}
      </p>
    </div>
  </div>
);

// Účet, kterému server data nevydá (typicky omylem vybraný jiný Google účet).
// Nikoho neodhlašuje samo — přístup se na pozadí zkouší dál (useFirestore).
const BezPristupu = ({ email, logout }: { email: string; logout: () => void }) => (
  <div className="login-container">
    <div className="login-card">
      <div className="login-header">
        <h1 className="login-title">Tenhle účet sem nemá přístup</h1>
        <p className="login-subtitle">
          Přihlášený účet: <strong>{email}</strong>
        </p>
      </div>
      <p className="login-subtitle" style={{ marginBottom: 24 }}>
        Nástěnku vidí jen účty rodiny. Nejspíš se při přihlášení vybral jiný
        Google účet, zkus to s tím rodinným. Pokud je účet správný, nech stránku
        otevřenou: přístup se zkouší znovu sám.
      </p>
      <button type="button" className="google-btn" onClick={logout}>
        Přihlásit se jiným účtem
      </button>
    </div>
  </div>
);

declare global {
  interface Window {
    lastPositionUpdate?: string | null;
  }
}

function App() {
  // VŠECHNY HOOKY MUSÍ BÝT NA ZAČÁTKU - PŘED JAKÝMKOLIV RETURN!

  // Auth hooks
  const { currentUser, loading: authLoading, odhlasovani, logout } = useAuth();

  // Firestore hooks
  const { events: calendarEvents, pristupZamitnut } = useFirestore();

  const navigate = useNavigate();
  const location = useLocation();

  const [familyMemberId, setFamilyMemberId] = useState<string | null>(null);

  // Theme initialization
  useEffect(() => {
    const savedTheme = localStorage.getItem('theme');
    if (savedTheme === 'dark') {
      document.documentElement.classList.add('dark-theme');
    }
  }, []);

  // Automatické mazání starých zpráv - 1x denně
  useEffect(() => {
    if (!currentUser) return;

    const runDailyCleanup = async () => {
      try {
        // Dynamický import pro úsporu výkonu při startu
        const { familyMessagingService } = await import(
          './services/familyMessagingService'
        );
        const { settingsService } = await import('./services/settingsService');

        const settings = await settingsService.loadSettings();
        const daysToKeep = settings.widgets.messageHistory.deleteAfterDays;

        await familyMessagingService.runCleanup(daysToKeep);
      } catch (error) {
        console.error('Cleanup error:', error);
      }
    };

    runDailyCleanup();
    const intervalId = setInterval(runDailyCleanup, 24 * 60 * 60 * 1000);
    return () => clearInterval(intervalId);
  }, [currentUser]);

  // Načtení Family Member
  useEffect(() => {
    if (!currentUser) {
      setFamilyMemberId(null);
      return;
    }

    // Po probuzení se dotaz nemusí povést (vrátí null i při výpadku) → zkusit znovu
    const PRODLEVY = [5000, 20000, 60000];
    let zruseno = false;
    let casovac: ReturnType<typeof setTimeout> | undefined;

    const loadFamilyMember = async (pokus: number) => {
      // Fallback ID (volitelně odstranit, pokud není potřeba)
      // setFamilyMemberId('dad');

      try {
        const member = await firestoreService.getFamilyMemberByAuthUid(
          currentUser.uid
        );
        if (zruseno) return;
        if (member) {
          setFamilyMemberId(member.id);
        } else if (pokus < PRODLEVY.length) {
          casovac = setTimeout(() => loadFamilyMember(pokus + 1), PRODLEVY[pokus]);
        } else {
          console.warn(
            `⚠️ Nepodařilo se najít family member pro UID ${currentUser.uid}`
          );
        }
      } catch (error) {
        console.error('❌ Chyba při načítání family member:', error);
      }
    };

    loadFamilyMember(0);
    return () => {
      zruseno = true;
      clearTimeout(casovac);
    };
  }, [currentUser]);

  // ✅ BACK BUTTON HANDLER
  useEffect(() => {
    window.history.pushState(null, '', window.location.href);

    const handleBackButton = (e: PopStateEvent) => {
      const modalOpen = document.querySelector('.calendar-modal-overlay');
      if (modalOpen) return; // Modal si to vyřeší sám

      e.preventDefault();

      if (location.pathname === '/' || location.pathname === '') {
        window.history.pushState(null, '', window.location.href);
        return;
      }
      navigate(-1);
    };

    window.addEventListener('popstate', handleBackButton);
    return () => window.removeEventListener('popstate', handleBackButton);
  }, [navigate, location]);

  if (odhlasovani) {
    return <PageLoader text={odhlasovani} />;
  }

  // Firebase teprve ověřuje uložené přihlášení — to ještě není „odhlášeno"
  if (authLoading) {
    return <PageLoader />;
  }

  if (!currentUser) {
    return <Login />;
  }

  if (pristupZamitnut) {
    return <BezPristupu email={currentUser.email} logout={logout} />;
  }

  return (
    <RoomsProvider>
      <CalendarProvider events={calendarEvents}>
        <NotificationProvider
          authUid={currentUser?.uid || null}
          familyMemberId={familyMemberId || null}
        >
          {/* CalendarBridge — propojuje CalendarProvider s Gemini */}
          <CalendarBridge />
          {/* DishwasherBridge — propojuje Firestore myčku s Gemini */}
          <DishwasherBridge />
          {/* RecipeBridge — propojuje Firestore kuchařku s Gemini */}
          <RecipeBridge />
          {/* AI Widget — plovoucí orb */}
          <AiWidget />
          <div className="app-layout">
            <Suspense fallback={<PageLoader />}>
              <AppRoutes />
            </Suspense>

            <div id="modal-root"></div>
          </div>
        </NotificationProvider>
      </CalendarProvider>
    </RoomsProvider>
  );
}

export default App;

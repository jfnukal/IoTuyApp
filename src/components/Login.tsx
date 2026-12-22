import React, { useEffect, useRef, useState } from 'react';
import { useAuth } from '../contexts/AuthContext';
import '../styles/login.css';

/** Text k chybě přihlášení. Prázdný = člověk okno sám zavřel, nic se nestalo. */
const textChyby = (kod: string): string => {
  switch (kod) {
    case 'auth/popup-closed-by-user':
    case 'auth/cancelled-popup-request':
    case 'auth/user-cancelled':
      return '';
    case 'auth/popup-blocked':
      return 'Prohlížeč zablokoval přihlašovací okno. Povol pro tuhle stránku vyskakovací okna a zkus to znovu.';
    case 'auth/network-request-failed':
      return 'Nejde se spojit s Googlem. Zkontroluj internet a zkus to znovu.';
    case 'auth/unauthorized-domain':
      return 'Na téhle adrese se přihlásit nejde. Otevři https://iottuyapp.netlify.app';
    default:
      return `Došlo k chybě při přihlašování přes Google.${kod ? ` (${kod})` : ''}`;
  }
};

const Login: React.FC = () => {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  // Nový pokus ruší předchozí — jeho pozdní konec už nesmí na obrazovku sáhnout
  const pokusRef = useRef(0);

  const { loginWithGoogle } = useAuth();

  // Aplikace na ploše iPhonu se o zavření přihlašovacího okna nedozví a tlačítko
  // by zůstalo šedé. Chvíli po návratu na stránku ho proto zase povolíme.
  useEffect(() => {
    if (!loading) return;
    let casovac: ReturnType<typeof setTimeout> | undefined;
    const poNavratu = () => {
      clearTimeout(casovac);
      if (!document.hidden) casovac = setTimeout(() => setLoading(false), 10000);
    };
    document.addEventListener('visibilitychange', poNavratu);
    return () => {
      clearTimeout(casovac);
      document.removeEventListener('visibilitychange', poNavratu);
    };
  }, [loading]);

  const handleGoogleLogin = async () => {
    const pokus = ++pokusRef.current;
    setError('');
    setLoading(true);
    try {
      await loginWithGoogle();
    } catch (err: any) {
      if (pokus === pokusRef.current) setError(textChyby(err?.code || ''));
      console.error('Google login error:', err);
    } finally {
      if (pokus === pokusRef.current) setLoading(false);
    }
  };

  return (
    <div className="login-container">
      <div className="login-card">
        <div className="login-header">
          <h1 className="login-title">IoTuyApp</h1>
          <p className="login-subtitle">Správa vašich chytrých zařízení</p>
        </div>

        {error && <div className="error-message">{error}</div>}

        <button
          onClick={handleGoogleLogin}
          disabled={loading}
          className="google-btn"
        >
          <svg width="20" height="20" viewBox="0 0 24 24">
            <path
              fill="#4285F4"
              d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
            />
            <path
              fill="#34A853"
              d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
            />
            <path
              fill="#FBBC05"
              d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
            />
            <path
              fill="#EA4335"
              d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
            />
          </svg>
          {loading ? 'Přihlašuji...' : 'Přihlásit se přes Google'}
        </button>

        <p className="login-footer">
          Přihlásit se mohou pouze oprávnění členové rodiny
        </p>
      </div>
    </div>
  );
};

export default Login;
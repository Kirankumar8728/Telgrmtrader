
import 'regenerator-runtime/runtime';
import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './index.css';
import ErrorBoundary from './components/ErrorBoundary';
import { DerivProvider } from './hooks/useDeriv';
import { initTelegramWebApp } from './src/services/telegramService';
import { initGoogleAnalytics } from './src/services/analyticsService';
import { apiUrl } from './src/services/apiClient';

initTelegramWebApp();
initGoogleAnalytics();

if (typeof document !== 'undefined') {
  fetch(apiUrl('/api/deriv/site-verification'))
    .then((res) => (res.ok ? res.json() : null))
    .then((data: { codes?: unknown } | null) => {
      if (!data || !Array.isArray(data.codes)) return;
      data.codes.forEach((rawCode) => {
        if (typeof rawCode !== 'string') return;
        const code = rawCode.trim();
        if (!/^[a-zA-Z0-9_-]{8,128}$/.test(code)) return;
        const existing = Array.from(document.head.querySelectorAll('meta[name="deriv-site-verification"]')).some(
          (el) => el.getAttribute('content') === code
        );
        if (!existing) {
          const meta = document.createElement('meta');
          meta.name = 'deriv-site-verification';
          meta.content = code;
          document.head.appendChild(meta);
        }
      });
    })
    .catch(() => undefined);
}

const rootElement = document.getElementById('root');
if (!rootElement) {
  throw new Error("Could not find root element to mount to");
}

const root = ReactDOM.createRoot(rootElement);
root.render(
  <React.StrictMode>
    <ErrorBoundary>
      <DerivProvider>
        <App />
      </DerivProvider>
    </ErrorBoundary>
  </React.StrictMode>
);

import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { Toaster } from 'react-hot-toast';
import App from './App';
import './index.css';
import { initializeCachedTheme, resolveDomainBranding } from './utils/theme';
import { registerServiceWorker } from './utils/pushNotifications';

// Initialize cached church branding & color variables before React mount
initializeCachedTheme();
// Dynamically resolve custom church subdomains (e.g., cos.tbclekki.org) on initial load
resolveDomainBranding();
// Register PWA Service Worker globally so Chrome/Android/iOS installability and push alerts are always ready
if (typeof window !== 'undefined') {
  registerServiceWorker();
}

// Optional Sentry init (only if DSN provided at build time)
if (import.meta.env.VITE_SENTRY_DSN) {
  // Lazy import so missing dep doesn't break dev/build
  import('@sentry/react').then((Sentry) => {
    Sentry.init({
      dsn: import.meta.env.VITE_SENTRY_DSN,
      environment: import.meta.env.MODE,
      tracesSampleRate: parseFloat(import.meta.env.VITE_SENTRY_TRACES_SAMPLE_RATE || '0.1'),
    });
  }).catch(() => { /* sentry optional */ });
}

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <BrowserRouter>
      <App />
      <Toaster
        position="top-right"
        toastOptions={{
          duration: 4000,
          style: {
            fontFamily: 'DM Sans, sans-serif',
            fontSize: '14px',
            borderRadius: '10px',
            boxShadow: '0 4px 24px rgba(0,0,0,0.1)',
          },
          success: { iconTheme: { primary: '#10b981', secondary: '#fff' } },
          error:   { iconTheme: { primary: '#ef4444', secondary: '#fff' } },
        }}
      />
    </BrowserRouter>
  </React.StrictMode>
);

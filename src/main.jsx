import React from 'react';
import { createRoot } from 'react-dom/client';
import './styles.css';
import { AppProvider } from './AppContext';
import App from './App';

createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <AppProvider>
      <App />
    </AppProvider>
  </React.StrictMode>
);

// Installable app (PWA). Registered on the built site only — in development the
// service worker would get in the way of instant reloads.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch((e) => console.warn('[pwa] service worker not registered', e));
  });
}

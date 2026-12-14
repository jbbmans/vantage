import React from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClientProvider } from '@tanstack/react-query';
import App from './App';
import { queryClient } from './lib/queries';
import ErrorBoundary from './components/ErrorBoundary';
import { surfaceOf } from '../shared/usageSurfaces';
import './styles/index.css';
import './styles/login-premium.css';

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ErrorBoundary full surface={surfaceOf}>
      <QueryClientProvider client={queryClient}>
        <App />
      </QueryClientProvider>
    </ErrorBoundary>
  </React.StrictMode>
);

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').then((reg) => {
      reg.addEventListener('updatefound', () => {
        const worker = reg.installing;
        worker?.addEventListener('statechange', () => {
          if (worker.state === 'installed' && navigator.serviceWorker.controller) window.dispatchEvent(new CustomEvent('vantage:update-available'));
        });
      });
    }).catch(() => undefined);
  });
}

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/inter';
import './styles/index.css';
import { App } from './app/App';
import { primeGeoLocale } from './i18n/geoLocale';
import { applyTheme } from './lib/theme';

applyTheme();
// A first-time visitor at the front door starts in the language of their country (ADR-0033): a short, bounded wait, never a failure.
void primeGeoLocale(window.location.pathname).then(() =>
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  ),
);

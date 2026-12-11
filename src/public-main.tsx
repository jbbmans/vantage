import { StrictMode } from 'react';
import { createRoot, hydrateRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import './styles/public.css';
import PublicSite from './pages/PublicSite';
import { provideChangelog } from './pages/public/TrustPages';

// The server sends this page already rendered (scripts/prerender.mjs), so React adopts that markup rather
// than rebuilding it: nothing on screen moves, and the page is interactive as soon as this script runs.
const root = document.getElementById('root')!;
const page = (
  <StrictMode>
    <BrowserRouter>
      <PublicSite />
    </BrowserRouter>
  </StrictMode>
);
const start = () => { if (root.firstElementChild) hydrateRoot(root, page); else createRoot(root).render(page); };

// What's new is the one page drawn from the list of changes, so only it loads them, and before React adopts its markup,
// which was made from them. If they cannot be fetched the page stays as the server sent it: every word is already there.
if (/^\/changes\/?$/.test(window.location.pathname)) import('./config/changes').then((entries) => { provideChangelog(entries); start(); }).catch(() => undefined);
else start();

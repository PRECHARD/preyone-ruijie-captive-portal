import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
// styles.css carries the base theme (CSS vars, body color/background/font,
// resets) that landing.css depends on — it must load first, on every route.
// (Per-surface CSS imports in the lazy chunks are deduped by Vite against
// these; splitting them out broke text colors on the public pages.)
import './styles.css';
import './landing.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
);

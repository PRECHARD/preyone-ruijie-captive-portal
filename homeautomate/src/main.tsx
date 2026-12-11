import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';

// CSS is imported per surface (landing.css by the public pages, styles.css by
// the login/dashboard chunks) so anonymous landing visitors do not download
// the authenticated console stylesheet.

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
);

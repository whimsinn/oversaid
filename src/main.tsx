import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/geist';
import '@fontsource-variable/martian-mono/standard.css';
import '@fontsource/instrument-serif/latin-400.css';
import '@fontsource/instrument-serif/latin-400-italic.css';
import '@fontsource-variable/newsreader/opsz.css';
import { App } from './App';
import { takeSignInReturn } from './storage/signInReturn';
import './alias.css';
import './ui/workspace.css';
import './ui/sidebar.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App signInReturn={takeSignInReturn()} />
  </StrictMode>,
);

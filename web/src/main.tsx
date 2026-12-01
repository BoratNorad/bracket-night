import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { useStore } from './lib/store';
import './styles.css';

// Remember recently opened tournaments for the landing page.
useStore.subscribe((s, prev) => {
  if (s.slug && s.slug !== prev.slug && s.slug !== 'demo') {
    try {
      const list = JSON.parse(localStorage.getItem('bn:recent') ?? '[]') as string[];
      localStorage.setItem('bn:recent', JSON.stringify([s.slug, ...list.filter((x) => x !== s.slug)].slice(0, 4)));
    } catch {
      /* ignore */
    }
  }
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

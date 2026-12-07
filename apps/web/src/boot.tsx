import './index.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';

// Analytics boots from `App` once the hall has settled, off the critical path.

const container = document.getElementById('root');
if (container !== null) {
  const root = createRoot(container);
  if (window.location.pathname === '/sponsor-embed') {
    document.documentElement.dataset.sponsorEmbed = '';
    document.querySelector('meta[name="color-scheme"]')?.remove();
    void import('./components/SponsorEmbed')
      .then(({ SponsorEmbed }) => {
        root.render(
          <StrictMode>
            <SponsorEmbed />
          </StrictMode>,
        );
      })
      .catch(() => {
        // Leave the parent host's fallback link visible if the embed chunk failed to fetch.
      });
  } else {
    root.render(
      <StrictMode>
        <App />
      </StrictMode>,
    );
  }
}

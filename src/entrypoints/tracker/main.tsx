import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@/ui/theme.css';
import { FullPage } from '@/ui/full/FullPage';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <FullPage />
  </StrictMode>,
);

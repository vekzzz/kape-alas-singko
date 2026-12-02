import { QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createQueryClient } from '../api/queryClient';
import { AdminApp } from './AdminApp';
import './admin.css';

const container = document.getElementById('root');
if (!container) throw new Error('Missing #root element in admin.html');

createRoot(container).render(
  <StrictMode>
    <QueryClientProvider client={createQueryClient()}>
      <AdminApp />
    </QueryClientProvider>
  </StrictMode>,
);

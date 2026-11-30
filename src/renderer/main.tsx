import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { ToastProvider } from './components/Toast';
import { UnsavedProvider } from './lib/unsaved';
import './lib/fonts';
import './index.css';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ToastProvider>
      <UnsavedProvider>
        <App />
      </UnsavedProvider>
    </ToastProvider>
  </React.StrictMode>,
);

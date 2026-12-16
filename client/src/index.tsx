import './index.css';
import React from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';

async function start() {
  if (import.meta.env.MODE === 'demo') {
    const { installDemo } = await import('./demo');
    installDemo();
  }
  const root = createRoot(document.getElementById('root') as HTMLElement);
  root.render(<App />);
}

start();

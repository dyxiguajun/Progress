import React from 'react';
import ReactDOM from 'react-dom/client';
import { Capacitor } from '@capacitor/core';
import { initializeProgressServer } from './core/progressServer';
import { App } from './App';
import { loadWorkspace } from './core/storage';
import { emptyWorkspace, upgradeWorkspace } from './core/components';
import './styles.css';
import './android.css';

if (Capacitor.getPlatform() === 'android') document.documentElement.dataset.platform = 'android';
const [loaded] = await Promise.all([loadWorkspace(), initializeProgressServer()]);
ReactDOM.createRoot(document.getElementById('root')!).render(<React.StrictMode>
  <App initialWorkspace={upgradeWorkspace(loaded.workspace ?? emptyWorkspace())} storageError={loaded.error} />
</React.StrictMode>);

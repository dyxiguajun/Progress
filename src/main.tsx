import React from 'react';
import ReactDOM from 'react-dom/client';
import { Capacitor } from '@capacitor/core';
import { loadUiStyle } from './core/uiStyle';
import { initializeProgressServer } from './core/progressServer';
import { App } from './App';
import { loadWorkspace } from './core/storage';
import { emptyWorkspace, upgradeWorkspace } from './core/components';
import './styles.css';
import './ui-pack/base.css';
import './ui-pack/oppo-coui.css';
import './ui-pack/material-3.css';
import './android.css';

if (Capacitor.getPlatform() === 'android') document.documentElement.dataset.platform = 'android';
const [loaded, uiStyle] = await Promise.all([loadWorkspace(), loadUiStyle(), initializeProgressServer()]);
ReactDOM.createRoot(document.getElementById('root')!).render(<React.StrictMode>
  <App initialWorkspace={upgradeWorkspace(loaded.workspace ?? emptyWorkspace())} storageError={loaded.error} initialUiStyle={uiStyle} />
</React.StrictMode>);

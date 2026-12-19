import React from 'react';
import ReactDOM from 'react-dom/client';
import { Capacitor } from '@capacitor/core';
import { loadUiStyle } from './core/uiStyle';
import { initializeProgressServer } from './core/progressServer';
import { HostedAccount } from './ui/HostedAccount';
import { loadWorkspace } from './core/storage';
import { emptyWorkspace, upgradeWorkspace } from './core/components';
import './styles.css';
import './ui-pack/base.css';
import './ui-pack/oppo-coui.css';
import './ui-pack/material-3.css';
import './android.css';
import './web-workspace.css';

if (Capacitor.getPlatform() === 'android') document.documentElement.dataset.platform = 'android';
const root = ReactDOM.createRoot(document.getElementById('root')!);
if (document.querySelector('meta[name="progress-accounts"][content="1"]')) {
  root.render(<React.StrictMode><HostedAccount uiStyle={await loadUiStyle()}/></React.StrictMode>);
} else {
  const [{ App }, loaded, uiStyle] = await Promise.all([import('./App'), loadWorkspace(), loadUiStyle(), initializeProgressServer()]);
  root.render(<React.StrictMode>
    <App initialWorkspace={upgradeWorkspace(loaded.workspace ?? emptyWorkspace())} storageError={loaded.error} initialUiStyle={uiStyle} />
  </React.StrictMode>);
}

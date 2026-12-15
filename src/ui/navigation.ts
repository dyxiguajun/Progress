export type View = 'dashboard' | 'components' | 'settings' | 'lifecycle';
export type Page = { view: View; parent: 'dashboard' | 'settings'; direction: 'forward' | 'back' };

export const dashboard: Page = { view: 'dashboard', parent: 'dashboard', direction: 'forward' };

// Components can be opened from Add or from Settings. Android uses top-level tabs.
export function navigate(page: Page, view: View, android = false): Page {
  if (page.view === view) return page;
  return {
    view,
    parent: !android && view === 'components' && page.view === 'settings' ? 'settings' : 'dashboard',
    direction: view === 'dashboard' || view === page.parent ? 'back' : 'forward',
  };
}

// Never focus a detached control in the outgoing snapshot.
export function entryFocus(from: View, page: Page): string {
  if (page.direction === 'forward') return '.management-back';
  if (page.view === 'settings') return '.manage-components';
  if (from === 'settings') return '.dashboard-settings';
  if (from === 'components') return '.add-button';
  return '.mobile-menu';
}

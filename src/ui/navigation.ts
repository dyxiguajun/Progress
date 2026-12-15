export type View = 'dashboard' | 'components' | 'settings';
export type Page = { view: View; parent: 'dashboard' | 'settings'; direction: 'forward' | 'back' };

export const dashboard: Page = { view: 'dashboard', parent: 'dashboard', direction: 'forward' };

// The component library can be opened from Add or from Settings.
export function navigate(page: Page, view: View): Page {
  if (page.view === view) return page;
  return {
    view,
    parent: view === 'components' && page.view === 'settings' ? 'settings' : 'dashboard',
    direction: view === 'dashboard' || view === page.parent ? 'back' : 'forward',
  };
}

// Never focus a detached control in the outgoing snapshot.
export function entryFocus(from: View, page: Page): string {
  if (page.direction === 'forward') return '.management-back';
  if (page.view === 'settings') return '.manage-components';
  return from === 'settings' ? '.dashboard-settings' : '.add-button';
}

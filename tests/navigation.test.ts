import { describe, expect, it } from 'vitest';
import { dashboard, entryFocus, navigate } from '../src/ui/navigation';

describe('management navigation', () => {
  it('returns through Settings only when it opened the component library', () => {
    const settings = navigate(dashboard, 'settings');
    const library = navigate(settings, 'components');
    expect(library).toMatchObject({ parent: 'settings', direction: 'forward' });
    const back = navigate(library, library.parent);
    expect(back).toEqual({ view: 'settings', direction: 'back', parent: 'dashboard' });
    expect(entryFocus(library.view, back)).toBe('.manage-components');
    expect(entryFocus(back.view, navigate(back, back.parent))).toBe('.dashboard-settings');
  });
  it('returns to the Add trigger without carrying an unrelated parent', () => {
    const library = navigate(dashboard, 'components');
    const back = navigate(library, library.parent);
    expect(back).toMatchObject({ view: 'dashboard', direction: 'back' });
    expect(entryFocus(library.view, back)).toBe('.add-button');
  });
  it('keeps repeated visits stable and focuses the back control on entry', () => {
    const settings = navigate(dashboard, 'settings');
    const library = navigate(settings, 'components');
    expect(navigate(library, 'components')).toBe(library);
    expect(entryFocus(settings.view, library)).toBe('.management-back');
    expect(entryFocus(dashboard.view, settings)).toBe('.management-back');
    expect(navigate(library, 'dashboard').parent).toBe('dashboard');
  });
});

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
  it('keeps Android top-level tabs independent and repeated visits stable', () => {
    const settings = navigate(dashboard, 'settings', true);
    const library = navigate(settings, 'components', true);
    expect(library.parent).toBe('dashboard');
    expect(navigate(library, 'components', true)).toBe(library);
  });
  it('exits the control panel on its reverse path even after library navigation', () => {
    const library = navigate(navigate(dashboard, 'settings'), 'components');
    const control = navigate(library, 'lifecycle');
    expect(control.parent).toBe('dashboard');
    expect(entryFocus(library.view, control)).toBe('.management-back');
    expect(navigate(control, control.parent).direction).toBe('back');
  });
});

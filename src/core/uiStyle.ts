import { Capacitor } from '@capacitor/core';
import { Preferences } from '@capacitor/preferences';

export const uiStyles = [
  { value: 'oppo-coui', label: 'COUI' },
  { value: 'material-3', label: 'Material 3' },
] as const;
export type UiStyle = typeof uiStyles[number]['value'];

const key = 'progress.ui-style.v1';
let writes = Promise.resolve();

export async function loadUiStyle(): Promise<UiStyle> {
  if (Capacitor.getPlatform() !== 'android') return 'oppo-coui';
  try {
    const { value } = await Preferences.get({ key });
    return uiStyles.find(style => style.value === value)?.value ?? 'oppo-coui';
  } catch { return 'oppo-coui'; }
}

export function saveUiStyle(value: UiStyle) {
  writes = writes.catch(() => {}).then(() => Preferences.set({ key, value }));
  return writes;
}

import { createElement, useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Check, ChevronDown, ChevronRight, type LucideIcon } from 'lucide-react';
import '@material/web/switch/switch.js';
import type { MdSwitch } from '@material/web/switch/switch.js';
import type { UiStyle } from '../core/uiStyle';

type PreferenceText = { Icon: LucideIcon; title: string; description?: string };
type Choice<T extends string> = { value: T; label: string };

export function SettingsGroup({ title, children }: { title: string; children: ReactNode }) {
  const label = useId();
  return <section className="preference-group" aria-labelledby={label}>
    <h2 id={label}>{title}</h2>
    <div className="preference-group-surface ui-surface">{children}</div>
  </section>;
}

export function PreferenceLabel({ Icon, title, description }: PreferenceText) {
  return <>
    <Icon className="preference-icon" size={22} aria-hidden="true"/>
    <span className="preference-description"><strong>{title}</strong>{description && <small>{description}</small>}</span>
  </>;
}

export function PreferenceAction({ onClick, ...text }: PreferenceText & { onClick: () => void }) {
  return <button type="button" className="preference-row preference-select" onClick={onClick}>
    <PreferenceLabel {...text}/>
    <ChevronRight className="preference-value" size={18} aria-hidden="true"/>
  </button>;
}

export function PreferenceChoice<T extends string>({ value, options, onChange, ...text }: PreferenceText & {
  value: T;
  options: readonly Choice<T>[];
  onChange: (value: T) => void;
}) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const current = options.find(option => option.value === value);

  function close() { dialog.current?.close(); }
  useEffect(() => {
    if (!open) return;
    const dismiss = () => {
      if (dialog.current === Array.from(document.querySelectorAll('dialog[open]')).at(-1)) close();
    };
    document.addEventListener('progress:request-close', dismiss);
    window.addEventListener('resize', close);
    window.visualViewport?.addEventListener('resize', close);
    return () => {
      document.removeEventListener('progress:request-close', dismiss);
      window.removeEventListener('resize', close);
      window.visualViewport?.removeEventListener('resize', close);
    };
  }, [open]);

  function show() {
    const popup = dialog.current;
    const anchor = trigger.current;
    if (!popup || !anchor || popup.open) return;
    const rect = anchor.getBoundingClientRect();
    popup.showModal();
    const bounds = popup.getBoundingClientRect();
    const viewport = window.visualViewport;
    const right = (viewport?.offsetLeft ?? 0) + (viewport?.width ?? window.innerWidth);
    const bottom = (viewport?.offsetTop ?? 0) + (viewport?.height ?? window.innerHeight);
    const insetTop = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--safe-area-inset-top')) || 0;
    const insetBottom = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--safe-area-inset-bottom')) || 0;
    const top = (viewport?.offsetTop ?? 0) + insetTop + 8;
    const availableBottom = bottom - insetBottom - 8;
    popup.style.left = `${Math.max(12, Math.min(rect.right - bounds.width - 8, right - bounds.width - 12))}px`;
    const below = rect.bottom + 4;
    const above = rect.top - bounds.height - 4;
    popup.style.top = `${Math.max(top, Math.min(availableBottom - bounds.height, below + bounds.height <= availableBottom ? below : above))}px`;
    popup.querySelector<HTMLButtonElement>('[aria-checked="true"]')?.focus({ preventScroll: true });
    setOpen(true);
  }

  function moveFocus(event: KeyboardEvent<HTMLDivElement>) {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    const items = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]')];
    const index = items.indexOf(document.activeElement as HTMLButtonElement);
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1
      : (index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
    event.preventDefault();
    items[next]?.focus();
  }

  return <>
    <button type="button" className="preference-row preference-select" ref={trigger} aria-haspopup="menu"
      aria-controls={id} aria-expanded={open} onClick={show}>
      <PreferenceLabel {...text}/>
      <span className="preference-value">{current?.label}<ChevronDown size={17} aria-hidden="true"/></span>
    </button>
    <dialog id={id} ref={dialog} className="preference-popup ui-surface" aria-label={text.title}
      onClick={event => { if (event.target === event.currentTarget) close(); }}
      onClose={() => { setOpen(false); trigger.current?.focus({ preventScroll: true }); }}>
      <div role="menu" aria-label={text.title} onKeyDown={moveFocus}>
        {options.map(option => <button key={option.value} role="menuitemradio" type="button"
          aria-checked={option.value === value} onClick={() => { close(); onChange(option.value); }}>
          {option.label}{option.value === value && <Check size={19} aria-hidden="true"/>}
        </button>)}
      </div>
    </dialog>
  </>;
}

export function PreferenceSwitch({ style, checked, onChange, ...text }: PreferenceText & {
  style: UiStyle;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  if (style === 'material-3') {
    return <div className="preference-row">
      <PreferenceLabel {...text}/>
      {createElement('md-switch', {
        'aria-label': text.title,
        selected: checked,
        icons: true,
        'show-only-selected-icon': true,
        onChange: (event: Event) => onChange((event.currentTarget as MdSwitch).selected),
      })}
    </div>;
  }
  return <label className="preference-row preference-toggle">
    <PreferenceLabel {...text}/>
    <input type="checkbox" role="switch" aria-label={text.title} checked={checked}
      onChange={event => onChange(event.currentTarget.checked)}/>
  </label>;
}

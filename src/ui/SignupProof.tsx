/// <reference types="vite/client" />
import { useEffect, useRef } from 'react';
import 'altcha/external';
import 'altcha/altcha.css';
import 'altcha/i18n/zh-cn';
import type {} from 'altcha/types/react';
import Pbkdf2Worker from 'altcha/workers/pbkdf2?worker';

$altcha.algorithms.set('PBKDF2/SHA-256', () => new Pbkdf2Worker());

export default function SignupProof({ onVerify }: { onVerify: (proof: string) => void }) {
  const widget = useRef<HTMLElement>(null);
  useEffect(() => {
    const node = widget.current!;
    const verified = (event: Event) => {
      onVerify((event as CustomEvent<{ payload: string }>).detail.payload);
    };
    const stateChange = (event: Event) => {
      if ((event as CustomEvent<{ state: string }>).detail.state !== 'verified') onVerify('');
    };
    node.addEventListener('verified', verified);
    node.addEventListener('statechange', stateChange);
    return () => {
      node.removeEventListener('verified', verified);
      node.removeEventListener('statechange', stateChange);
    };
  }, [onVerify]);
  return <altcha-widget ref={widget} challenge="/api/v1/auth/register/challenge" language="zh-cn" workers={1} auto="off"/>;
}

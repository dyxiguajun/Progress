import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { entryFocus, type Page } from './navigation';

// WAAPI and React retention timers mirror the XiGua CSS durations.
export const motionTokens = {
  sharedOpen: 360, sharedClose: 360, contentCover: 70, wizardSlide: 280, blurIn: 360, surfaceResize: 280,
  easeOut: 'cubic-bezier(.22,.61,.36,1)', easeFlow: 'cubic-bezier(.25,.72,.28,1)',
};
export const EXIT_DURATION = 160;
export function useReducedMotion() {
  const [reduced, setReduced] = useState(() => typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  useEffect(() => { const media = window.matchMedia('(prefers-reduced-motion: reduce)'); const change = () => setReduced(media.matches); media.addEventListener('change', change); return () => media.removeEventListener('change', change); }, []);
  return reduced;
}
export function usePresence(open: boolean) {
  const reduced = useReducedMotion(), [retained, setRetained] = useState(open);
  useEffect(() => { if (open) { setRetained(true); return; } const timer = setTimeout(() => setRetained(false), reduced ? 0 : EXIT_DURATION); return () => clearTimeout(timer); }, [open, reduced]);
  return { present: open || retained, closing: !open };
}
export function useRetained<T>(value: T | null | undefined) { const last = useRef(value); if (value != null) last.current = value; return value ?? last.current; }
export function usePageMotion(page: Page, android: boolean) {
  const ref = useRef<HTMLElement>(null);
  const previous = useRef(page);
  const snapshot = useRef<HTMLElement | null>(null);
  const exit = useRef<Animation | null>(null);
  const enter = useRef<Animation | null>(null);
  const settingsScroll = useRef(0);
  const reduced = useReducedMotion();
  function clearSnapshot() {
    exit.current?.cancel();
    exit.current = null;
    snapshot.current?.remove();
    snapshot.current = null;
  }
  function capture(next: Page) {
    if (page === next) return;
    clearSnapshot();
    if (page.view === 'settings') settingsScroll.current = window.scrollY;
    const node = ref.current?.querySelector<HTMLElement>('.page-content');
    if (reduced || !node) return;
    // Do not translate the main scroll context, sticky toolbar or live drag targets.
    const bounds = node.getBoundingClientRect();
    const copy = node.cloneNode(true) as HTMLElement;
    copy.inert = true;
    copy.setAttribute('aria-hidden', 'true');
    copy.dataset.viewSnapshot = '';
    copy.querySelectorAll('[id],[data-operation-source],[data-operation-trigger]').forEach(child => {
      child.removeAttribute('id');
      child.removeAttribute('data-operation-source');
      child.removeAttribute('data-operation-trigger');
    });
    Object.assign(copy.style, {
      position: 'fixed', left: `${bounds.left}px`, top: `${bounds.top}px`,
      width: `${bounds.width}px`, height: `${bounds.height}px`, margin: '0',
      pointerEvents: 'none', overflow: 'hidden', zIndex: '1',
    });
    ref.current?.parentElement?.append(copy);
    snapshot.current = copy;
    const back = next.direction === 'back';
    exit.current = copy.animate([
      { opacity: 1, translate: '0' },
      { opacity: 0, translate: back ? '42px' : '-16px' },
    ], { duration: back ? motionTokens.sharedClose : motionTokens.wizardSlide, easing: motionTokens.easeFlow });
    exit.current.onfinish = () => { if (snapshot.current === copy) clearSnapshot(); };
  }
  useLayoutEffect(() => {
    if (reduced) { clearSnapshot(); enter.current?.cancel(); }
    if (previous.current === page) return;
    const from = previous.current.view;
    previous.current = page;
    enter.current?.cancel();
    const back = page.direction === 'back';
    const content = ref.current?.querySelector<HTMLElement>('.page-content');
    if (!android) {
      window.scrollTo(0, back && page.view === 'settings' ? settingsScroll.current : 0);
      const target = ref.current?.querySelector<HTMLElement>(entryFocus(from, page));
      const fallback = document.querySelector<HTMLElement>(from === 'settings' ? '.sidebar-settings' : '.lifecycle-nav .folder-main');
      (target?.getClientRects().length ? target : fallback)?.focus({ preventScroll: true });
    }
    if (reduced || !content) return;
    const offset = page.view === 'dashboard' ? '0' : back ? '-16px' : '16px';
    enter.current = content.animate([
      { opacity: 0, translate: offset },
      { opacity: 1, translate: '0' },
    ], { duration: motionTokens.sharedOpen, easing: motionTokens.easeFlow });
  }, [page, android, reduced]);
  useEffect(() => {
    window.addEventListener('resize', clearSnapshot);
    return () => {
      window.removeEventListener('resize', clearSnapshot);
      clearSnapshot();
      enter.current?.cancel();
    };
  }, []);
  return { ref, capture };
}
export function useVeilMotion(ref:RefObject<HTMLDivElement|null>,open:boolean) {
  const reduced=useReducedMotion();
  useLayoutEffect(()=>{
    const node=ref.current;if(!node)return;
    const current=getComputedStyle(node),from={opacity:current.opacity,backdropFilter:current.backdropFilter};
    const blur=getComputedStyle(document.documentElement).getPropertyValue('--context-blur').trim()||'8px';
    const to={opacity:open?1:0,backdropFilter:open?`blur(${blur})`:'blur(0px)'};
    Object.assign(node.style,{opacity:String(to.opacity),backdropFilter:to.backdropFilter});
    const animation=node.animate([from,to],{duration:reduced?1:open?motionTokens.blurIn:EXIT_DURATION,easing:motionTokens.easeOut,fill:'both'});
    return()=>{try{animation.commitStyles();}catch{/* detached or cancelled */}animation.cancel();};
  },[ref,open,reduced]);
}

export function MotionContent({stage,children}:{stage:number|string;children:ReactNode}) {
  const previous=useRef({stage,children}),[outgoing,setOutgoing]=useState<ReactNode>(null),[direction,setDirection]=useState('forward'),reduced=useReducedMotion();
  useLayoutEffect(()=>{
    const old=previous.current;previous.current={stage,children};
    if (reduced) { setOutgoing(null); return; }
    if(old.stage===stage)return;
    setOutgoing(old.children);setDirection(typeof stage==='number'&&typeof old.stage==='number'&&stage<old.stage?'back':'forward');
    const timer=setTimeout(()=>setOutgoing(null),motionTokens.wizardSlide);return()=>clearTimeout(timer);
  },[stage,reduced]);
  useLayoutEffect(()=>{previous.current.children=children;});
  const transitioning = !reduced && !!outgoing;
  return <div className={`motion-content ${transitioning?'is-changing':''} direction-${direction}`}>
    {transitioning&&<div className="motion-outgoing" inert aria-hidden="true">{outgoing}</div>}
    <div key={stage} className="motion-active">{children}</div>
  </div>;
}

export function useToolbarMotion(editing: boolean) {
  type Phase = 'normal' | 'to-edit' | 'editing' | 'to-normal';
  const reduced = useReducedMotion(), [phase, setPhase] = useState<Phase>(editing ? 'editing' : 'normal');
  const phaseRef = useRef(phase); phaseRef.current = phase;
  useEffect(() => {
    if (reduced) { setPhase(editing ? 'editing' : 'normal'); return; }
    const previous = phaseRef.current;
    if (editing && previous === 'editing' || !editing && previous === 'normal') return;
    if (editing && previous === 'to-normal' || !editing && previous === 'to-edit') { setPhase(editing ? 'editing' : 'normal'); return; }
    setPhase(editing ? 'to-edit' : 'to-normal');
    const timer = setTimeout(() => setPhase(editing ? 'editing' : 'normal'), editing ? 280 : 160);
    return () => clearTimeout(timer);
  }, [editing, reduced]);
  return { phase, normal: phase === 'normal' || phase === 'to-edit', done: phase === 'editing' || phase === 'to-normal' };
}

import { useLayoutEffect, useRef, useState } from 'react';
import { continuousPath } from './geometry';
// Keep the focus / grouping stroke outside the card so overflow clipping can't hide it.
export function SurfaceOutline({kind='focus'}:{kind?:'focus'|'group'}={}) {
  const ref=useRef<SVGSVGElement>(null),[size,setSize]=useState({width:0,height:0,radius:0});
  useLayoutEffect(()=>{
    const parent=ref.current?.parentElement;if(!parent)return;
    const observer = new ResizeObserver(([entry]) => {
      const card = parent.querySelector('.progress-card');
      const radius = card && document.documentElement.dataset.platform !== 'android'
        ? parseFloat(getComputedStyle(card).borderTopLeftRadius) : 0;
      setSize({ width: entry.contentRect.width, height: entry.contentRect.height, radius });
    });
    observer.observe(parent);return()=>observer.disconnect();
  },[]);
  const expansion=kind==='group'?20:8,width=size.width+expansion,height=size.height+expansion;
  const inset = kind === 'group' ? 4 : 1.5;
  const radius = (size.radius || 22) + expansion / 2 - inset;
  return <svg ref={ref} className={kind==='group'?'group-ready-outline':'surface-outline'} viewBox={`0 0 ${width} ${height}`} aria-hidden="true" focusable="false">
    {size.width>0&&<path d={continuousPath(width - 2 * inset, height - 2 * inset, radius, size.radius ? 'round' : 'squircle')}
      transform={`translate(${inset} ${inset})`} fill="none" stroke="currentColor" strokeWidth={kind==='group'?8:2}/>}
  </svg>;
}

// Use the measured CSS radius for the stroke outside a rounded card.
export function continuousPath(width: number, height: number, radius: number) {
  const r = Math.min(radius, width / 2, height / 2), points: string[] = [];
  const corners = [[width-r,r,-Math.PI/2,0],[width-r,height-r,0,Math.PI/2],[r,height-r,Math.PI/2,Math.PI],[r,r,Math.PI,Math.PI*1.5]];
  for (const [cx,cy,start,end] of corners) for (let i=0;i<=16;i++) {
    const angle=start+(end-start)*i/16;
    points.push(`${(cx+r*Math.cos(angle)).toFixed(2)} ${(cy+r*Math.sin(angle)).toFixed(2)}`);
  }
  return `M${points.join(' L')} Z`;
}

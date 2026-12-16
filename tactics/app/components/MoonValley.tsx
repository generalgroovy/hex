'use client';

import {useEffect, useRef} from 'react';

// Paint the valley once on a small integer grid. Only embers, water and the fire
// change frames. Anchors use the same proportions as the party on the bank.
function paintValley(canvas: HTMLCanvasElement) {
  const ctx = canvas.getContext('2d')!;
  const w = canvas.width, h = canvas.height;
  let noise = 23771;
  const random = () => (noise = Math.imul(48271, noise) >>> 0) / 4294967296;
  function block(x: number, y: number, width: number, height: number, ink: string) {
    ctx.fillStyle = ink;
    ctx.fillRect(Math.floor(x), Math.floor(y), Math.ceil(width), Math.ceil(height));
  }
  function disk(x: number, y: number, r: number, ink: string) {
    for (let dy = -r; dy <= r; dy++) {
      const dx = Math.floor(Math.sqrt(r*r - dy*dy));
      block(x-dx, y+dy, 2*dx+1, 1, ink);
    }
  }
  const sky = ctx.createLinearGradient(0,0,0,136);
  ['#152341','#324676','#6f6694','#d48689','#ffb77c','#ffe5a0'].forEach((ink,i) => sky.addColorStop(i / 5, ink));
  ctx.fillStyle = sky;
  ctx.fillRect(0,0,w,h);
  for (let i=0; i<114; i++) {
    const x = random()*w, y = random()*80;
    block(x,y,1,1,'#ffecb7a0');
    if (i%16===0) {
      block(x-1,y,3,1,'#ffecb790');
      block(x,y-1,1,3,'#ffecb790');
    }
  }
  const moon = w*.445;
  disk(moon,61,29,'#ffe7ae14');
  disk(moon,61,24,'#ffe7ae29');
  disk(moon,61,20,'#fff0bd');
  for (let i=0; i<27; i++) {
    const x = random()*w, y = 52+random()*54;
    for (let j=0; j<5; j++) block(x+random()*24,y-random()*3,random()*30+4,1,'#ffe0ab60');
  }
  function pine(x: number, y: number, size: number, ink: string, light: string) {
    block(x-1,y-size,2,size,ink);
    for (let j=0; j<7; j++) {
      const level = y-size+j*size*.105;
      const radius = (j+2)*size*.026;
      for (let k=0; k<=radius; k++) {
        const half = Math.floor(k*(.65+random()*.55));
        block(x-half,level+k,2*half+1,1,ink);
        if (k>1 && random()>.5) block(x+half-1,level+k,2,1,light);
      }
    }
  }
  function hills(level: number, amplitude: number, ink: string, front: string) {
    let edge = 0;
    for (let x=0; x<w; x++) {
      edge = edge*.87 + random()*2-1;
      const y = level+Math.sin(x*.039+level)*amplitude + Math.cos(x*.105+level)*3 + edge;
      block(x,y,1,h,ink);
      if (x%3===0) pine(x,y+3,4+random()*8,ink,front);
    }
  }
  hills(106,14,'#916181','#ba7282');
  hills(120,12,'#604c71','#855778');
  // Lean roofs, narrow windows and a signal pennant above the far pass.
  const tower = Math.round(w*.45);
  for (let i=0; i<4; i++) {
    const y = 110-i*12, half = 10-i;
    block(tower-half,y-12,half*2,16,'#3b3856');
    block(tower-half,y-12,3,15,'#865675');
    for (let j=-1;j<2;j++) block(tower+j*5-1,y-7,2,4,'#ffcc7b');
    for (let j=0;j<7;j++) block(tower-3-j*2,y-17+j,6+4*j,1,'#302f50');
    block(tower-15,y-11,30,1,'#ad6872');
  }
  block(tower,44,1,17,'#34334b');
  block(tower+1,44,9,4,'#e86a56');
  block(tower+6,46,8,3,'#bd4347');
  hills(129,9,'#35415e','#514b6c');
  for (let i=0;i<130;i++) pine(random()*w,139,8+random()*16,'#273955','#45556a');
  block(0,140,w,h,'#446078');
  for (let i=0; i<760; i++) {
    const x=random()*w, y=140+random()*48;
    block(x,y,random()*12+1,1,Math.abs(x-moon)<random()*42?'#ffc18d99':'#71859677');
  }
  for (const edge of [0,w]) for (let i=0; i<40; i++) {
    const shift = random()*74;
    pine(edge+(edge===0?shift:-shift),165,32+random()*58-shift*.45,'#1d3345','#39605a');
  }
  for (let x=0; x<w; x++) {
    const y=173 + Math.sin(x*.044)*3 + random()*2;
    block(x,y,1,h,'#132834');
    block(x,y,1,8+random()*6,'#426553');
    block(x,y,1,2+random()*3,'#85a364');
    if (random()>.75) block(x,y-2,1,3,'#96ac67');
    if (random()>.78) block(x,y+13,1,random()*8,'#264448');
  }
  for(let i=0;i<410;i++) {
    const x=random()*w, y=184+random()*56;
    block(x,y,random()*6,1,random()>.5?'#1f3a40':'#102532');
    if(i%8===0) {
      block(x,y-3,1,4,'#547459');
      block(x-1,y-4,2,2,i%3?'#dda558':'#ab8fb3');
    }
  }
  for (const [x,size] of [[5,150],[28,112],[409,176],[389,136],[353,111]]) pine(x,188,size,'#102733','#254a48');
  const fire = Math.round(w*.292);
  for (let i=0;i<12;i++) block(fire-13+i*2,177+Math.sin(i)*2,4,3,'#372e39');
  const scene=ctx.getImageData(0,0,w,h);
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  function draw(frame: number) {
    ctx.putImageData(scene,0,0);
    for(let i=0;i<17;i++) block(moon+Math.sin(i*21+frame*.1)*23,142+i*1.7,3+i%6,1,'#ffe7abac');
    for(let i=0;i<25;i++) {
      const x=18+(i*79)%215 + Math.sin(frame*.09+i)*4;
      const y=105+(i*43)%96 + Math.cos(frame*.07+i)*3;
      if(Math.sin(frame*.16+i)>.1) block(x,y,1,1,'#ffde87');
    }
    const glow = ctx.createRadialGradient(fire,171,2,fire,171,32+Math.sin(frame)*2);
    glow.addColorStop(0,'#ffbd5190');
    glow.addColorStop(1,'#ff923200');
    ctx.fillStyle=glow;
    ctx.fillRect(fire-36,135,72,72);
    for (let dx=-6;dx<=6;dx++) {
      const top=Math.round((7-Math.abs(dx))*(1.9+.65*Math.sin(dx*1.34+frame)));
      block(fire+dx,177-top,1,top,'#e76133');
      block(fire+dx,177-top*.7,1,top*.7,'#ffad38');
      block(fire+dx,177-top*.42,1,top*.42,'#fff5b0');
    }
    for(let i=0;i<6;i++) block(fire+Math.sin(i+frame*.3)*5,166-((frame+i*5)%24),1,1,'#ffbb52');
  }
  let frame=0;
  draw(0);
  const timer = window.setInterval(() => {
    if (!document.hidden && !reduced.matches) draw(++frame);
  },125);
  return () => window.clearInterval(timer);
}

export default function MoonValley() {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => paintValley(canvas.current!), []);
  return <canvas aria-hidden="true" ref={canvas} className="mt-valley" width={420} height={240}/>;
}

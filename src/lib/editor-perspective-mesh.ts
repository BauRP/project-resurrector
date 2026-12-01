/** Bounded single-surface perspective approximation for Canvas 2D.
 * Eight strips, two affine triangles each; no second decoder or pixel readback.
 * The existing preview uses CSS perspective, not a two-source 3D scene. */
export type PerspectiveAxis="x"|"y";
export interface Point{x:number;y:number}
export interface PerspectiveStrip{u:number;v:number;uw:number;vh:number;corners:[Point,Point,Point,Point]}
export function perspectiveStrips(x:number,y:number,w:number,h:number,axis:PerspectiveAxis,angle:number):PerspectiveStrip[]{
 if(![x,y,w,h,angle].every(Number.isFinite)||w<=0||h<=0||Math.abs(angle)>Math.PI/2+1e-8)return [];
 if(Math.abs(Math.cos(angle))<1e-6)return []; // edge-on face
 const distance=Math.max(700,Math.max(w,h)*.75);
 const c=Math.cos(angle),s=Math.sin(angle);
 const project=(u:number,v:number):Point=>{
  const px=(u-.5)*w,py=(v-.5)*h;
  const z=axis==="y"?-px*s:py*s;
  const k=distance/(distance-z);
  return {x:x+w/2+(axis==="y"?px*c:px)*k,y:y+h/2+(axis==="x"?py*c:py)*k};
 };
 return Array.from({length:8},(_,i)=>{
  const u=axis==="y"?i/8:0,v=axis==="x"?i/8:0,uw=axis==="y"?1/8:1,vh=axis==="x"?1/8:1;
  const corners:[Point,Point,Point,Point]=[project(u,v),project(u+uw,v),project(u,v+vh),project(u+uw,v+vh)];
  return {u,v,uw,vh,corners};
 });
}
export function drawPerspectiveVideo(ctx:CanvasRenderingContext2D,video:CanvasImageSource,
 sx:number,sy:number,sw:number,sh:number,x:number,y:number,w:number,h:number,
 axis:PerspectiveAxis,angle:number):void{
 if(Math.abs(angle)<1e-6){ctx.drawImage(video,sx,sy,sw,sh,x,y,w,h);return;}
 for(const strip of perspectiveStrips(x,y,w,h,axis,angle)){
  const [a,b,c,d]=strip.corners;
  const triangle=(p:Point,q:Point,r:Point,reverse:boolean)=>{
   ctx.save();
   try{
    ctx.beginPath();ctx.moveTo(p.x,p.y);ctx.lineTo(q.x,q.y);ctx.lineTo(r.x,r.y);ctx.closePath();ctx.clip();
    // Map local strip UV to the projected triangle. Opposite corner
    // uses UV (1,1),(0,1),(1,0), not a mirrored texture.
    const sign=reverse?-1:1,tx=(q.x-p.x)*sign,ty=(q.y-p.y)*sign,
     ux=(r.x-p.x)*sign,uy=(r.y-p.y)*sign;
    ctx.transform(tx,ty,ux,uy,reverse?p.x-tx-ux:p.x,reverse?p.y-ty-uy:p.y);
    ctx.drawImage(video,sx+sw*strip.u,sy+sh*strip.v,sw*strip.uw,sh*strip.vh,0,0,1,1);
   }finally{ctx.restore();}
  };
  triangle(a,b,c,false);triangle(d,c,b,true);
 }
}

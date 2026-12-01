/** Canvas implementation of existing single-source transitions; perspective uses a bounded affine mesh. */
export const EXTRA_SEQUENTIAL_TRANSITIONS=["slide","wipe","zoom","slideV","wipeV","zoomOut","blur","glitch","spin","shake","invert","rainbow","iris","diamond","doors","doorsV","corner","diagonal","tilt","fold","flip","flipV","cube","swing"] as const;
export interface TransitionGeometry{
 filter:string;dx:number;dy:number;sx:number;sy:number;rotation:number;
 mask?:"wipe"|"wipeV"|"iris"|"diamond"|"doors"|"doorsV"|"corner"|"diagonal";
 amount:number;incoming:boolean;
 perspective?:{axis:"x"|"y";angle:number};
}
export function transitionGeometry(type:string,p:number,time:number):TransitionGeometry{
 const v:TransitionGeometry={filter:"none",dx:0,dy:0,sx:1,sy:1,rotation:0,amount:0,incoming:false};
 if(!Number.isFinite(p)||p<0||p>1)return v;
 const k=Math.max(0,1-Math.abs(2*p-1)),dir=p<.5?-1:1;
 v.amount=k;v.incoming=p>=.5;
 switch(type){
  case "slide":v.dx=dir*k*.4;break;
  case "slideV":v.dy=dir*k*.4;break;
  case "zoom":v.sx=v.sy=1+k*.5;break;
  case "zoomOut":v.sx=v.sy=1-k*.45;break;
  case "blur":v.filter=`blur(${k*14}px)`;break;
  case "glitch":v.filter=`hue-rotate(${k*180}deg) saturate(${1+k*2})`;v.dx=(Math.round(time*30)%2?1:-1)*k*.06;break;
  case "spin":v.rotation=dir*k*Math.PI;v.sx=v.sy=1-k*.3;break;
  case "shake":{const frame=Math.round(time*30);v.dx=(frame%2?1:-1)*k*.05;v.dy=(frame%3?1:-1)*k*.04;break;}
  case "invert":v.filter=`invert(${k})`;break;
  case "rainbow":v.filter=`hue-rotate(${k*360}deg) saturate(${1+k})`;break;
  case "tilt":v.rotation=dir*k*Math.PI/12;v.sx=v.sy=1+k*.25;break;
  case "fold":v.sx=1-k*.95;break;
  case "flip":v.perspective={axis:"y",angle:dir*k*Math.PI/2};break;
  case "flipV":v.perspective={axis:"x",angle:dir*k*Math.PI/2};break;
  case "cube":v.dx=dir*k*.3;v.perspective={axis:"y",angle:dir*k*Math.PI/3};break;
  case "swing":v.rotation=dir*k*Math.PI/30;v.perspective={axis:"y",angle:dir*k*Math.PI/4};break;
  case "wipe":case "wipeV":case "iris":case "diamond":case "doors":case "doorsV":case "corner":case "diagonal":v.mask=type;break;
 }
 return v;
}
/** Mask coordinates refer to the video rectangle, not the entire screen.
 * Caller saves/restores Canvas state so titles never inherit this mask. */
export function clipTransitionGeometry(ctx:CanvasRenderingContext2D,v:TransitionGeometry,x:number,y:number,w:number,h:number):void{
 if(!v.mask||v.amount<=0)return;
 const k=v.amount;
 ctx.beginPath();
 switch(v.mask){
  case "wipe":ctx.rect(x+(v.incoming?k*w:0),y,w*(1-k),h);break;
  case "wipeV":ctx.rect(x,y+(v.incoming?k*h:0),w,h*(1-k));break;
  case "doors":ctx.rect(x+w*k/2,y,w*(1-k),h);break;
  case "doorsV":ctx.rect(x,y+h*k/2,w,h*(1-k));break;
  case "corner":ctx.rect(x,y,w*(1-k),h*(1-k));break;
  case "iris":ctx.arc(x+w/2,y+h/2,(1-k)*.75*Math.hypot(w,h)/Math.SQRT2,0,2*Math.PI);break;
  case "diamond":{const r=1-k;ctx.moveTo(x+w/2,y+h*(.5-r));ctx.lineTo(x+w*(.5+r),y+h/2);ctx.lineTo(x+w/2,y+h*(.5+r));ctx.lineTo(x+w*(.5-r),y+h/2);ctx.closePath();break;}
  case "diagonal":ctx.moveTo(x,y);ctx.lineTo(x+w*(1-k)*2,y);ctx.lineTo(x,y+h*(1-k)*2);ctx.closePath();break;
 }
 ctx.clip();
}

/** Shared editor preview tone curve and bounded real export pixel processing.
 * sRGB stages follow the existing SVG preview; byte rounding may differ. */
const KEYS=["temperature","tint","vibrance","saturation","exposure","brightness","contrast","highlights","shadows","whites","blacks","hue","gamma"] as const;
type Key=typeof KEYS[number];
type Color=Partial<Record<string,number>>;
const clamp=(v:number)=>Math.max(0,Math.min(1,v));
export function validateExportColor(color:Color|undefined):boolean{
 if(color===undefined)return false;
 if(!color||typeof color!=="object"||Array.isArray(color)||Object.entries(color).some(([k,v])=>!KEYS.includes(k as Key)||typeof v!=="number"||!Number.isFinite(v)||Math.abs(v)>100))
  throw Error("Некорректные параметры цветокоррекции.");
 return Object.values(color).some(v=>v!==0);
}
export function editorToneTable(c:Color):number[]{
 const get=(k:Key)=>c[k]??0;
 return Array.from({length:17},(_,k)=>{
  let x=k/16;
  x*=Math.pow(2,get("exposure")/50);
  x+=get("brightness")/200;
  x=(x-.5)*(1+get("contrast")/100)+.5;
  x+=(get("shadows")/250)*(1-x)*(1-x);
  x+=(get("highlights")/250)*x*x;
  x+=(get("blacks")/300)*Math.pow(Math.max(0,1-x),4);
  x+=(get("whites")/300)*Math.pow(Math.max(0,x),4);
  return Number(Math.pow(clamp(x),1/(1+get("gamma")/125)).toFixed(4));
 });
}
export function createExportColorTransform(c:Color):(pixels:Uint8ClampedArray)=>void{
 if(!validateExportColor(c))return ()=>{};
 const get=(k:Key)=>c[k]??0;
 const rGain=1+get("temperature")*.003,gGain=1-get("tint")*.002,bGain=1-get("temperature")*.003;
 const s=Math.max(0,1+get("saturation")/100+get("vibrance")/160);
 const angle=get("hue")*Math.PI/100,co=Math.cos(angle),si=Math.sin(angle);
 const h00=.213+.787*co-.213*si,h01=.715-.715*co-.715*si,h02=.072-.072*co+.928*si;
 const h10=.213-.213*co+.143*si,h11=.715+.285*co+.140*si,h12=.072-.072*co-.283*si;
 const h20=.213-.213*co-.787*si,h21=.715-.715*co+.715*si,h22=.072+.928*co+.072*si;
 const table=editorToneTable(c);
 const lut=Array.from({length:256},(_,i)=>{
  const t=i*16/255,j=Math.min(15,Math.floor(t)),p=t-j;
  return 255*(table[j]!*(1-p)+table[j+1]!*p);
 });
 const tone=(x:number)=>lut[Math.round(clamp(x)*255)]!;
 return pixels=>{
  for(let i=0;i<pixels.length;i+=4){
   const r=clamp(pixels[i]!*rGain/255),g=clamp(pixels[i+1]!*gGain/255),b=clamp(pixels[i+2]!*bGain/255);
   const l=.213*r+.715*g+.072*b;
   const a=clamp(l+s*(r-l)),d=clamp(l+s*(g-l)),e=clamp(l+s*(b-l));
   pixels[i]=tone(h00*a+h01*d+h02*e);
   pixels[i+1]=tone(h10*a+h11*d+h12*e);
   pixels[i+2]=tone(h20*a+h21*d+h22*e);
  }
 };
}
export const WINDOW_COLOR_PIXELS=3840*2160;
const WINDOW_COLOR_RATE=2560*1440*60;
export const COLOR_TILE_PIXELS=262144;
/** Cover every pixel once, using bounded readback instead of a full-frame
 * ImageData allocation. The scratch canvas itself retains full dimensions. */
export function exportColorTiles(width:number,height:number):{x:number;y:number;width:number;height:number}[]{
 if(!Number.isSafeInteger(width)||!Number.isSafeInteger(height)||width<1||height<1||width*height>WINDOW_COLOR_PIXELS)throw Error("Превышен лимит цветокоррекции.");
 const step=Math.max(1,Math.floor(COLOR_TILE_PIXELS/width));
 const tiles=[];
 for(let y=0;y<height;y+=step)tiles.push({x:0,y,width,height:Math.min(step,height-y)});
 return tiles;
}
/** Keep CPU readback limited, explicitly reject unsupported combinations. */
export function assertExportColorBudget(colors:readonly (Color|undefined)[],w:number,h:number,fps:number,windowed=false):void{
 const count=colors.filter(validateExportColor).length;
 if(windowed){
  const pixels=w*h,large=pixels>2560*1440;
  if(count&&(fps>60||pixels>WINDOW_COLOR_PIXELS||
    (large?(count>2||fps>30):count*pixels*fps>WINDOW_COLOR_RATE)))
    throw Error("Оконная цветокоррекция: до 4K/30 FPS на двух цветных слоях; до 2K/30 FPS на двух слоях или Full HD/60 FPS на одном слое в пределах бюджета.");
  return;
 }
 if(count&&(fps>30||w*h*count>1000000))throw Error("Для ручной цветокоррекции выберите до 720p/30 FPS (два цветных слоя — 360p).");
}
type Scratch={canvas:HTMLCanvasElement;ctx:CanvasRenderingContext2D;key:string;transform:(pixels:Uint8ClampedArray)=>void};
const scratches=new WeakMap<CanvasRenderingContext2D,Scratch>();
/** Process the actual cropped decoded video, then composite as before with
 * preset, opacity, transition and titles. No pixel buffers are persisted. */
export function exportColorSource(owner:CanvasRenderingContext2D,video:HTMLVideoElement,c:Color|undefined,sx:number,sy:number,sw:number,sh:number,w:number,h:number,windowed=false):{source:CanvasImageSource;sx:number;sy:number;sw:number;sh:number}{
 if(!validateExportColor(c))return {source:video,sx,sy,sw,sh};
 if(w*h>(windowed?WINDOW_COLOR_PIXELS:1000000)||!(sw>0&&sh>0))throw Error("Превышен лимит цветокоррекции.");
 const key=JSON.stringify(c);
 let scratch=scratches.get(owner);
 if(!scratch){
  const canvas=document.createElement("canvas"),ctx=canvas.getContext("2d");
  if(!ctx)throw Error("Цветокоррекция Canvas недоступна.");
  scratch={canvas,ctx,key,transform:createExportColorTransform(c!)};
  scratches.set(owner,scratch);
 }else if(scratch.key!==key){scratch.key=key;scratch.transform=createExportColorTransform(c!);}
 const scale=Math.min(1,Math.sqrt(w*h/(sw*sh)));
 const cw=Math.max(1,Math.floor(sw*scale)),ch=Math.max(1,Math.floor(sh*scale));
 if(scratch.canvas.width!==cw)scratch.canvas.width=cw;
 if(scratch.canvas.height!==ch)scratch.canvas.height=ch;
 const ctx=scratch.ctx;
 ctx.drawImage(video,sx,sy,sw,sh,0,0,cw,ch);
 if(windowed){
  for(const tile of exportColorTiles(cw,ch)){
   const image=ctx.getImageData(tile.x,tile.y,tile.width,tile.height);
   scratch.transform(image.data);ctx.putImageData(image,tile.x,tile.y);
  }
 }else{
  const image=ctx.getImageData(0,0,cw,ch);
  scratch.transform(image.data);ctx.putImageData(image,0,0);
 }
 return {source:scratch.canvas,sx:0,sy:0,sw:cw,sh:ch};
}
export function releaseExportColor(owner:CanvasRenderingContext2D):void{
 const scratch=scratches.get(owner);
 if(scratch){scratch.canvas.width=1;scratch.canvas.height=1;scratches.delete(owner);}
}

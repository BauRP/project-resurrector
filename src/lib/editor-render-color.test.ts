import {describe,it,expect,vi} from "vitest";
import {assertExportColorBudget,createExportColorTransform,editorToneTable,exportColorSource,validateExportColor,exportColorTiles,COLOR_TILE_PIXELS} from "./editor-render-color";
describe("real editor color export",()=>{
 it("preserves identity and alpha, applies the existing tone curve to real pixels",()=>{
  const neutral=new Uint8ClampedArray([12,128,231,77]);
  createExportColorTransform({})(neutral);expect([...neutral]).toEqual([12,128,231,77]);
  const data=new Uint8ClampedArray([100,100,100,77]);
  createExportColorTransform({brightness:20})(data);expect([...data]).toEqual([126,126,126,77]);
  expect(editorToneTable({brightness:20})[8]).toBe(.6);
 });
 it("uses temperature, saturation and hue on RGB values, refuses poisoned controls and excess workload",()=>{
  const gray=new Uint8ClampedArray([120,120,120,255]);
  createExportColorTransform({temperature:100})(gray);
  expect(gray[0]).toBeGreaterThan(gray[2]!);
  const red=new Uint8ClampedArray([255,0,0,255]);
  createExportColorTransform({saturation:-100})(red);expect(red[0]).toBe(red[1]);expect(red[1]).toBe(red[2]);
  const rotated=new Uint8ClampedArray([255,0,0,255]);
  // SVG hueRotate +90° maps red to (0, .356, 0) after clipping.
  createExportColorTransform({hue:50})(rotated);expect([...rotated]).toEqual([0,91,0,255]);
  expect(()=>validateExportColor({gamma:Infinity})).toThrow();
  expect(()=>validateExportColor({unknown:1})).toThrow();
  expect(()=>assertExportColorBudget([{brightness:20}],1280,720,30)).not.toThrow();
  expect(()=>assertExportColorBudget([{brightness:20}],1920,1080,30)).toThrow();
  expect(()=>assertExportColorBudget([{brightness:20},{tint:10}],1280,720,30)).toThrow();
  expect(()=>assertExportColorBudget([{}],1920,1080,60)).not.toThrow();
 });
 it("keeps untouched video on the original fast path without a scratch canvas",()=>{
  const video={} as HTMLVideoElement,owner={} as CanvasRenderingContext2D;
  expect(exportColorSource(owner,video,{},1,2,3,4,1280,720)).toEqual({source:video,sx:1,sy:2,sw:3,sh:4});
 });
});

it("covers the entire 2K frame in bounded tiles without lowering output resolution",()=>{
 const tiles=exportColorTiles(2560,1440);
 expect(tiles[0]?.y).toBe(0);
 expect(tiles.reduce((n,t)=>n+t.width*t.height,0)).toBe(2560*1440);
 for(let i=0;i<tiles.length;i++){
  const t=tiles[i]!;
  expect(t.width*t.height).toBeLessThanOrEqual(COLOR_TILE_PIXELS);
  if(i)expect(t.y).toBe(tiles[i-1]!.y+tiles[i-1]!.height);
 }
 expect(()=>assertExportColorBudget([{brightness:10},{tint:10}],2560,1440,30,true)).not.toThrow();
 expect(()=>assertExportColorBudget([{brightness:10}],1920,1080,60,true)).not.toThrow();
 expect(()=>assertExportColorBudget([{brightness:10},{tint:10}],1920,1080,60,true)).toThrow();
 expect(()=>assertExportColorBudget([{brightness:10}],3840,2160,30,true)).not.toThrow();
 expect(()=>assertExportColorBudget([{brightness:10},{tint:10}],3840,2160,30,true)).not.toThrow();
 expect(()=>assertExportColorBudget([{brightness:10},{tint:10},{gamma:10}],3840,2160,30,true)).toThrow();
 expect(()=>assertExportColorBudget([{brightness:10}],3840,2160,60,true)).toThrow();
 expect(()=>assertExportColorBudget([{brightness:10}],1920,1080,30)).toThrow();
});

it("tiles landscape and portrait 4K without exceeding a single readback allocation",()=>{
 for(const [width,height] of [[3840,2160],[2160,3840]] as const){
  const tiles=exportColorTiles(width,height);
  expect(tiles.reduce((sum,t)=>sum+t.width*t.height,0)).toBe(width*height);
  expect(tiles[tiles.length-1]!.y+tiles[tiles.length-1]!.height).toBe(height);
  expect(tiles.every(t=>t.width*t.height<=COLOR_TILE_PIXELS)).toBe(true);
 }
});

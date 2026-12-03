import {describe,it,expect} from "vitest";
import {nativePreviewInsideVisibleViewport,nativePreviewPlacement,samePreviewPlacement,nativePreviewSnapshot,foldPreviewTopologySignature} from "./native-preview-placement";
const screen={width:400,height:800};
describe("foldable native preview overlay boundaries",()=>{
 it("accepts a fully visible preview",()=>expect(nativePreviewPlacement({left:10,top:70,width:380,height:240},screen)).toEqual({left:10,top:70,width:380,height:240}));
 it("rejects preview beyond a cover/split window, never cover unrelated buttons",()=>{
  expect(nativePreviewPlacement({left:10,top:-20,width:380,height:240},screen)).toBeNull();
  expect(nativePreviewPlacement({left:10,top:700,width:380,height:240},screen)).toBeNull();
  expect(nativePreviewPlacement({left:20,top:0,width:410,height:220},screen)).toBeNull();
 });
 it("rejects zero, NaN and undersized transitional folds",()=>{
  expect(nativePreviewPlacement({left:0,top:0,width:0,height:200},screen)).toBeNull();
  expect(nativePreviewPlacement({left:0,top:0,width:200,height:200},{width:0,height:800})).toBeNull();
  expect(nativePreviewPlacement({left:NaN,top:0,width:200,height:200},screen)).toBeNull();
 });
 it("never lays the Android texture across a real hinge or between two panels",()=>{
  const panes="0,0,190,800;210,0,190,800";
  expect(nativePreviewPlacement({left:20,top:100,width:160,height:200},screen,panes)).not.toBeNull();
  expect(nativePreviewPlacement({left:100,top:100,width:200,height:200},screen,panes)).toBeNull();
  expect(nativePreviewPlacement({left:220,top:100,width:170,height:200},screen,panes)).not.toBeNull();
 });
 it("keeps direct preview inside a single measured safe cover-display pane",()=>{
  const pane="30,80,320,650";
  expect(nativePreviewPlacement({left:40,top:110,width:280,height:300},screen,pane)).not.toBeNull();
  expect(nativePreviewPlacement({left:0,top:110,width:280,height:300},screen,pane)).toBeNull();
  expect(nativePreviewPlacement({left:40,top:40,width:280,height:300},screen,pane)).toBeNull();
  expect(nativePreviewPlacement({left:40,top:500,width:280,height:300},screen,pane)).toBeNull();
  for(const broken of ["garbage","0,0,0,800","0,0,Infinity,800",
    "0,0,100,800;unknown","0,0,999999999999999999999,800"])
    expect(nativePreviewPlacement({left:40,top:100,width:280,height:300},screen,broken)).toBeNull();
 });
 it("refuses overlapping or overflowing real fold pane coordinates",()=>{
  const rectangle={left:30,top:100,width:160,height:200};
  expect(nativePreviewPlacement(rectangle,screen,"0,0,210,800;180,0,220,800")).toBeNull();
  expect(nativePreviewPlacement(rectangle,screen,"0,0,9007199254740990,800")).toBeNull();
  expect(nativePreviewPlacement(rectangle,screen,"0,0,210,800;210,0,190,800")).not.toBeNull();
 });
 it("rejects an old cover-screen pane larger than the current WebView even if integers are valid",()=>{
  const rect={left:40,top:80,width:160,height:200};
  expect(nativePreviewPlacement(rect,screen,"0,0,450,800")).toBeNull();
  expect(nativePreviewPlacement(rect,screen,"0,0,400,820")).toBeNull();
  expect(nativePreviewPlacement(rect,screen,"0,0,200,800;210,0,200,800")).toBeNull();
  expect(nativePreviewPlacement(rect,screen,"0,0,200,800;210,0,190,800")).not.toBeNull();
 });
 it("rejects malformed multi-pane region metadata rather than covering controls",()=>{
  expect(nativePreviewPlacement({left:10,top:10,width:160,height:200},screen,
    "invalid;geometry")).toBeNull();
 });
 it("does not restart the native surface for subpixel geometry changes",()=>{
  expect(samePreviewPlacement({left:1,top:2,width:300,height:200},{left:1.2,top:2,width:300,height:200})).toBe(true);
  expect(samePreviewPlacement({left:1,top:2,width:300,height:200},{left:4,top:2,width:300,height:200})).toBe(false);
 });
 it("revalidates the resized WebView instead of reusing a stale geometry snapshot",()=>{
  const rectangle={left:220,top:100,width:170,height:200};
  const old=nativePreviewSnapshot(rectangle,{width:400,height:800},"0,0,190,800;210,0,190,800");
  expect(old?.viewport.width).toBe(400);
  // The Activity becomes a 190 CSS-pixel cover window before the async show.
  expect(nativePreviewSnapshot(rectangle,{width:190,height:800},"0,0,190,800")).toBeNull();
  // Another fold can change the usable pane without changing viewport width.
  expect(nativePreviewSnapshot(rectangle,{width:400,height:800},"0,0,390,90;0,110,390,690")).toBeNull();
 });
 it("returns current viewport scaling together with the actual safe target",()=>{
  const result=nativePreviewSnapshot({left:4,top:8,width:160,height:100},
   {width:220,height:520},"0,0,220,520");
  expect(result).toEqual({placement:{left:4,top:8,width:160,height:100},
   viewport:{width:220,height:520}});
 });
 it("treats reordered duplicate WindowManager revisions as unchanged preview geometry",()=>{
  const before={posture:"FLAT",hingeCount:2,layout:"vertical",regionGeometry:"0,0,190,800;210,0,190,800",revision:2};
  expect(foldPreviewTopologySignature(before)).toBe(
    foldPreviewTopologySignature({...before,revision:99}));
  expect(foldPreviewTopologySignature(before)).not.toBe(
    foldPreviewTopologySignature({...before,posture:"HALF_OPENED"}));
  expect(foldPreviewTopologySignature(before)).not.toBe(
    foldPreviewTopologySignature({...before,regionGeometry:"0,0,180,800;220,0,180,800"}));
  expect(foldPreviewTopologySignature(before)).not.toBe("unobserved");
 });

});

describe("native preview after small-window clipping", () => {
 it("clips a negative subpixel origin without shifting its far edge",()=>{
   expect(nativePreviewPlacement({left:-0.5,top:-0.5,width:100,height:100},screen))
      .toEqual({left:0,top:0,width:99.5,height:99.5});
 });
 it("rejects surfaces that are too small after clipping at any edge",()=>{
   for(const rect of [
      {left:-0.5,top:100,width:80,height:100},
      {left:320.5,top:100,width:80,height:100},
      {left:100,top:-0.5,width:100,height:80},
      {left:100,top:720.5,width:100,height:80}
   ]) expect(nativePreviewPlacement(rect,screen)).toBeNull();
 });
});

describe("native surface on tablet or fold with keyboard and pinch",()=>{
 const rect={left:10,top:100,width:300,height:240};
 const full={offsetLeft:0,offsetTop:0,width:400,height:800,scale:1};
 it("hides an obscured or zoomed surface without changing layout coordinates",()=>{
  expect(nativePreviewInsideVisibleViewport(rect,full)).toBe(true);
  expect(nativePreviewInsideVisibleViewport(rect,{...full,height:300})).toBe(false);
  expect(nativePreviewInsideVisibleViewport(rect,{...full,offsetLeft:20})).toBe(false);
  expect(nativePreviewInsideVisibleViewport(rect,{...full,scale:1.5})).toBe(false);
  expect(nativePreviewInsideVisibleViewport(rect,full)).toBe(true);
 });
});

it("produces an atomic safe submission across tablet rotation, keyboard and real fold pane changes",()=>{
 const rect={left:420,top:80,width:280,height:200};
 const wide={width:800,height:600};
 const visible={offsetLeft:0,offsetTop:0,width:800,height:600,scale:1};
 expect(nativePreviewSnapshot(rect,wide,undefined,visible)?.placement).toEqual(rect);
 expect(nativePreviewSnapshot(rect,wide,undefined,{...visible,height:240})).toBeNull();
 expect(nativePreviewSnapshot(rect,{width:600,height:800},undefined,{...visible,width:600,height:800})).toBeNull();
 expect(nativePreviewSnapshot(rect,wide,"0,0,390,600;410,0,390,600",visible)?.placement).toEqual(rect);
 expect(nativePreviewSnapshot({...rect,left:380},wide,"0,0,390,600;410,0,390,600",visible)).toBeNull();
 expect(nativePreviewSnapshot(rect,wide,undefined,visible)?.viewport).toEqual(wide);
});

it("keeps preview fully contained in a tablet split-screen pane after a fold-to-tablet rotation",()=>{
 const viewport={width:960,height:600};
 const visible={offsetLeft:0,offsetTop:0,width:960,height:600,scale:1};
 expect(nativePreviewSnapshot({left:500,top:100,width:420,height:236},viewport,"0,0,470,600;490,0,470,600",visible)).not.toBeNull();
 expect(nativePreviewSnapshot({left:500,top:100,width:420,height:236},{width:600,height:960},undefined,{...visible,width:600,height:960})).toBeNull();
});


it("clips rounding tolerance at actual hinge and cover-safe bounds",()=>{
 const regions="0,0,190,800;210,0,190,800";
 expect(nativePreviewPlacement({left:90,top:80,width:100.5,height:100},screen,regions)).toEqual({left:90,top:80,width:100,height:100});
 expect(nativePreviewPlacement({left:209.5,top:80,width:100.5,height:100},screen,regions)).toEqual({left:210,top:80,width:100,height:100});
 expect(nativePreviewPlacement({left:110.5,top:80,width:80,height:100},screen,regions)).toBeNull();
 expect(nativePreviewPlacement({left:29.5,top:79.5,width:100.5,height:100.5},screen,"30,80,320,650")).toEqual({left:30,top:80,width:100,height:100});
});

it("does not recreate a native preview for a permutation of the same valid fold panes",()=>{
 const value={posture:"FLAT",hingeCount:1,layout:"vertical",regionGeometry:"0,0,190,800;210,0,190,800"};
 expect(foldPreviewTopologySignature(value)).toBe(foldPreviewTopologySignature({...value,regionGeometry:"210,0,190,800;0,0,190,800"}));
 expect(foldPreviewTopologySignature(value)).not.toBe(foldPreviewTopologySignature({...value,regionGeometry:"220,0,180,800;0,0,190,800"}));
});

it("hides native preview on stale larger visible geometry until the new fold or tablet window arrives",()=>{
 const rect={left:10,top:20,width:200,height:200},viewport={width:400,height:800};
 const visible={offsetLeft:0,offsetTop:0,width:800,height:800,scale:1};
 expect(nativePreviewSnapshot(rect,viewport,undefined,visible)).toBeNull();
 expect(nativePreviewSnapshot(rect,viewport,undefined,{...visible,width:400})?.placement).toEqual(rect);
});

it("clips subpixel keyboard and multi-window edges before sending native overlay coordinates",()=>{
 const visible={offsetLeft:10.5,offsetTop:20.5,width:300,height:400,scale:1},viewport={width:400,height:800};
 expect(nativePreviewSnapshot({left:10,top:20,width:200,height:200},viewport,undefined,visible)?.placement).toEqual({left:10.5,top:20.5,width:199.5,height:199.5});
 expect(nativePreviewSnapshot({left:10,top:20,width:80,height:80},viewport,undefined,visible)).toBeNull();
});

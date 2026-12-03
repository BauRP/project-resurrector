import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { validFoldRegionGeometry } from "./fold-recording-evidence";
import { singleFoldCameraLayout, horizontalFoldCameraLayout, verticalFoldCameraLayout, calculateDisplayRegions, fourPaneCameraLayout, clipFoldPaneToCamera, selectSafeFoldWorkspace, foldVisibleContentBounds, shellRelativeDialogBounds, foldEventDetails, shouldPublishFoldObservation, startDisplayAdaptation, hasPlausibleSeparatingHinge, safeViewportDimension, retainedViewportDimension, windowClass, type DisplayTopology } from "./display-topology";

const topology = (features: DisplayTopology["foldingFeatures"]): DisplayTopology => ({
  widthPx: 1200, heightPx: 900, widthDp: 600, heightDp: 450,
  density: 2, revision: 1, posture: "reported", source: "test",
  foldingFeatures: features,
});
const hinge = (left: number, right: number, occlusion = "FULL") => ({
  leftPx: left, rightPx: right, topPx: 0, bottomPx: 900,
  orientation: "VERTICAL", state: "FLAT", occlusion, separating: true,
});

describe("adaptive window classes", () => {
  it("bases classes on usable logical CSS width rather than physical screen pixels", () => {
    expect(windowClass(360)).toBe("compact");
    expect(windowClass(Number.NaN)).toBe("compact");
    expect(windowClass(Number.POSITIVE_INFINITY)).toBe("compact");
    expect(windowClass(0)).toBe("compact");
    expect(windowClass(600)).toBe("medium");
    expect(windowClass(839)).toBe("medium");
    expect(windowClass(840)).toBe("expanded");
    expect(windowClass(1200)).toBe("large");
    expect(windowClass(1600)).toBe("extra-large");
  });
});
describe("multi-hinge topology", () => {
  it("retargets the fold-only observer after a new tab remounts its content",()=>{
    const source=readFileSync("src/lib/display-topology.ts","utf8");
    expect(source).toContain("let observedContent: Element | null = null");
    expect(source).toContain("currentContent === observedContent");
    expect(source).toContain("mutations.disconnect();");
    expect(source).toContain("if (observedContent) mutations.observe(observedContent");
    expect(source).toContain("syncContentObservation();\n    scheduleMeasure();");
  });
  it("does not force expensive layout reads for malformed or out-of-window hinges",()=>{
    const source=readFileSync("src/lib/display-topology.ts","utf8");
    expect(source).toContain("const hasFoldBounds = hasPlausibleSeparatingHinge(lastNative);");
  });
  it("does not observe expensive fold-layout mutations for malformed OEM reports", () => {
    expect(hasPlausibleSeparatingHinge(topology([hinge(590,610)]))).toBe(true);
    expect(hasPlausibleSeparatingHinge(topology([]))).toBe(false);
    expect(hasPlausibleSeparatingHinge(topology([{...hinge(590,610),leftPx:Number.NaN}]))).toBe(false);
    expect(hasPlausibleSeparatingHinge(topology([{...hinge(590,610),rightPx:2000}]))).toBe(false);
    expect(hasPlausibleSeparatingHinge(topology([{...hinge(590,610),separating:false}]))).toBe(false);
    expect(hasPlausibleSeparatingHinge(topology([{...hinge(590,610),topPx:120,bottomPx:180}]))).toBe(false);
    // A real 89%-spanning hinge must still trigger fold layout observation:
    // the pane splitter itself accepts spans >= 85%.
    const crossing=topology([{...hinge(590,610),topPx:50,bottomPx:850}]);
    expect(hasPlausibleSeparatingHinge(crossing)).toBe(true);
    expect(calculateDisplayRegions(crossing,600,450).regions).toHaveLength(2);
    expect(hasPlausibleSeparatingHinge({...topology([hinge(590,610)]), webViewBoundsPx:{
      left:0,top:0,right:550,bottom:900,
    }})).toBe(false);
    expect(hasPlausibleSeparatingHinge(topology([{
      leftPx:0,rightPx:1200,topPx:440,bottomPx:460,
      orientation:"HORIZONTAL",state:"FLAT",occlusion:"FULL",separating:true,
    }]))).toBe(true);
    expect(hasPlausibleSeparatingHinge(topology(Array.from({length:33},()=>hinge(590,610))))).toBe(false);
    expect(hasPlausibleSeparatingHinge({...topology([hinge(590,610)]), source:"android-windowmanager-feature-overflow"})).toBe(false);
    expect(hasPlausibleSeparatingHinge({...topology([hinge(590,610)]), webViewBoundsPx:{
      left:10,top:0,right:1300,bottom:900,
    }})).toBe(false);
    expect(hasPlausibleSeparatingHinge({...topology([hinge(590,610)]), webViewBoundsPx:{
      left:0,top:0,right:1200,bottom:900,
    }})).toBe(true);
  });

  it("moves from a narrow closed-cover viewport to a real opened book without fake hinges",()=>{
    // Android cover displays are often just one small active WindowManager
    // rectangle. Never invent a dividing crease based on device branding.
    const cover:DisplayTopology={...topology([]),
      widthPx:440,heightPx:920,widthDp:440,heightDp:920,source:"android-windowmanager",
      webViewBoundsPx:{left:0,top:0,right:440,bottom:920},revision:1};
    const closed=calculateDisplayRegions(cover,440,920);
    expect(closed.split).toBe("none");
    expect(closed.hinges).toHaveLength(0);
    expect(closed.regions).toEqual([{left:0,top:0,width:440,height:920}]);
    expect(hasPlausibleSeparatingHinge(cover)).toBe(false);
    const open:DisplayTopology={...topology([hinge(590,610)]),
      source:"android-windowmanager",revision:2,
      webViewBoundsPx:{left:0,top:0,right:1200,bottom:900}};
    const opened=calculateDisplayRegions(open,600,450);
    expect(opened.split).toBe("vertical");
    expect(opened.regions).toEqual([
      {left:0,top:0,width:295,height:450},
      {left:305,top:0,width:295,height:450},
    ]);
    expect(opened.occluded).toBe(true);
    expect(foldEventDetails(open,600,450).hingeCount).toBe(1);
    // Return to the real cover window without retaining an invented gap.
    expect(calculateDisplayRegions({...cover,revision:3},440,920)).toEqual(closed);
  });
  it("preserves no fold when Android reports no fold", () => {
    expect(calculateDisplayRegions(topology([]), 600, 450).regions).toHaveLength(1);
  });
  it("separates physical screen gaps without placing content inside hinge pixels", () => {
    const result = calculateDisplayRegions(topology([hinge(590,610)]),600,450);
    expect(result.regions).toHaveLength(2);
    expect(result.regions[0]?.width).toBe(295);
    expect(result.regions[1]?.left).toBe(305);
    expect(result.occluded).toBe(true);
  });
  it("keeps adjacent fractional tri-fold panes nonoverlapping after CSS pixel rounding",()=>{
    const real=topology([hinge(101,101,"NONE"),hinge(202,202,"NONE")]);
    real.widthPx=1000;
    const details=foldEventDetails(real,601,480);
    expect(details.hingeCount).toBe(2);
    expect(details.usableRegions).toBe(3);
    expect(validFoldRegionGeometry(details.regionGeometry)).toBe(true);
    const panes=details.regionGeometry.split(";").map(p=>p.split(",").map(Number));
    expect(panes[0]![0]!+panes[0]![2]!).toBe(panes[1]![0]);
    expect(panes[1]![0]!+panes[1]![2]!).toBe(panes[2]![0]);
  });
  it("rejects an OEM feature flood instead of guessing safe fold panes",()=>{
    const flood=Array.from({length:33},(_,i)=>hinge(i*10,i*10+1));
    const output=calculateDisplayRegions(topology(flood),600,450);
    expect(output.regions).toEqual([]);
    expect(output.hinges).toEqual([]);
    expect(calculateDisplayRegions({...topology([]),source:"android-windowmanager-feature-overflow"},600,450).regions).toEqual([]);
  });
  it("caps anomalous WindowManager cross-hinges at 16 measured panes",()=>{
    // Seven vertical and seven horizontal FULL separating lines can create
    // dozens of fragments; such malformed topology must never allocate
    // unbounded UI panes or invent more reported usable regions.
    const many=[
      ...Array.from({length:7},(_,i)=>({
        ...hinge((i+1)*145,(i+1)*145+1),
      })),
      ...Array.from({length:7},(_,i)=>({
        leftPx:0,rightPx:1200,topPx:(i+1)*105,bottomPx:(i+1)*105+1,
        orientation:"HORIZONTAL",state:"FLAT",occlusion:"FULL",separating:true,
      })),
    ];
    const output=calculateDisplayRegions(topology(many),600,450);
    expect(output.regions.length).toBeLessThanOrEqual(16);
    expect(output.regions.every(r=>r.width>0&&r.height>0)).toBe(true);
    expect(foldEventDetails(topology(many),600,450).usableRegions).toBeLessThanOrEqual(16);
  });
  it("ignores duplicate OEM hinge entries without inventing extra panes", () => {
    const fold = hinge(590,610);
    const one = calculateDisplayRegions(topology([fold]),600,450);
    const duplicated = calculateDisplayRegions(topology([fold,{...fold}]),600,450);
    expect(duplicated.regions).toEqual(one.regions);
    expect(duplicated.hinges).toHaveLength(1);
    expect(foldEventDetails(topology([fold,{...fold}]),600,450).hingeCount).toBe(1);
  });
  it("preserves real book-pane positions across a 90-degree rotation",()=>{
    const book=topology([hinge(590,610)]);
    expect(hasPlausibleSeparatingHinge(book)).toBe(true);
    const before=calculateDisplayRegions(book,600,450);
    expect(before.split).toBe("vertical");
    expect(before.regions).toEqual([
      {left:0,top:0,width:295,height:450},
      {left:305,top:0,width:295,height:450},
    ]);
    // Android's window dimensions and a physical hinge change together.
    // Only computed WebView pixels determine usable panes; no model preset.
    const rotated: DisplayTopology={
      ...topology([{
        leftPx:0,rightPx:900,topPx:590,bottomPx:610,
        orientation:"HORIZONTAL",state:"FLAT",occlusion:"FULL",separating:true,
      }]),
      widthPx:900,heightPx:1200,widthDp:450,heightDp:600,revision:2,
      webViewBoundsPx:{left:0,top:0,right:900,bottom:1200},
    };
    expect(hasPlausibleSeparatingHinge(rotated)).toBe(true);
    const after=calculateDisplayRegions(rotated,450,600);
    expect(after.split).toBe("horizontal");
    expect(after.regions).toEqual([
      {left:0,top:0,width:450,height:295},
      {left:0,top:305,width:450,height:295},
    ]);
    expect(after.hinges).toHaveLength(1);
    expect(foldEventDetails(rotated,450,600).regionGeometry).toBe(
      "0,0,450,295;0,305,450,295");
  });
  it("preserves both outward-fold panes with zero physical occlusion gap", () => {
    // On an outward fold there is no black gap: WindowManager marks the
    // separating crease as NONE and both sides remain visible.
    const outward=topology([{
      leftPx:600,rightPx:600,topPx:0,bottomPx:900,
      orientation:"VERTICAL",state:"FLAT",occlusion:"NONE",separating:true,
    }]);
    expect(hasPlausibleSeparatingHinge(outward)).toBe(true);
    const layout=calculateDisplayRegions(outward,600,450);
    expect(layout.split).toBe("vertical");
    expect(layout.occluded).toBe(false);
    expect(layout.regions).toEqual([
      {left:0,top:0,width:300,height:450},
      {left:300,top:0,width:300,height:450},
    ]);
    expect(layout.hinges).toHaveLength(1);
    // Non-separating surface decorations never manufacture an extra pane.
    const unseparated=topology([{
      leftPx:600,rightPx:600,topPx:0,bottomPx:900,
      orientation:"VERTICAL",state:"FLAT",occlusion:"NONE",separating:false,
    }]);
    expect(calculateDisplayRegions(unseparated,600,450).regions).toHaveLength(1);
    expect(hasPlausibleSeparatingHinge(unseparated)).toBe(false);
  });
  it("supports two actual Android hinge bounds for tri-fold devices", () => {
    const result = calculateDisplayRegions(topology([hinge(390,410), hinge(790,810)]),600,450);
    expect(result.regions).toHaveLength(3);
  });
  it("does not count non-separating short hinge segments as usable pane dividers", () => {
    const short={...hinge(590,610),topPx:100,bottomPx:180};
    const result=calculateDisplayRegions(topology([short]),600,450);
    expect(result.hinges).toHaveLength(0);
    expect(foldEventDetails(topology([short]),600,450).hingeCount).toBe(0);
  });
  it("ignores hinge segments that do not traverse the usable window", () => {
    const short = { ...hinge(590, 610), topPx: 120, bottomPx: 160 };
    expect(calculateDisplayRegions(topology([short]), 600, 450).regions).toHaveLength(1);
  });
  it("normalizes multi-hinge posture order without inventing a new fold", () => {
    const closed = {...hinge(390,410),state:"HALF_OPENED"};
    const open = {...hinge(790,810),state:"FLAT"};
    const before=foldEventDetails(topology([closed,open]),600,450);
    const after=foldEventDetails(topology([open,closed]),600,450);
    expect(before.posture).toBe("HALF_OPENED,FLAT");
    expect(before.posture).toBe(after.posture);
    expect(before.regionGeometry).toBe(after.regionGeometry);
  });
  it("does not invent fold changes when the same two hinges arrive reordered", () => {
    const first=foldEventDetails(topology([hinge(390,410),hinge(790,810)]),600,450);
    const second=foldEventDetails(topology([hinge(790,810),hinge(390,410)]),600,450);
    expect(first.regionGeometry).toBe(second.regionGeometry);
    expect(first.hingeCount).toBe(second.hingeCount);
  });
  it("handles three pane regions even when Android reports hinges in reverse order", () => {
    const state = topology([hinge(790,810), hinge(390,410)]);
    const regions = calculateDisplayRegions(state, 600, 450).regions.sort((a,b)=>a.left-b.left);
    expect(regions).toHaveLength(3);
    expect(regions.map(r=>Math.round(r.width))).toEqual([195,190,195]);
  });
  it("never fabricates extra hinges from a physical three-panel screen resolution", () => {
    const result = calculateDisplayRegions(topology([hinge(390,410)]),600,450);
    expect(result.regions).toHaveLength(2);
  });
  it("does not invent an occlusion gap on a flexible crease", () => {
    const result = calculateDisplayRegions(topology([hinge(600,600, "NONE")]),600,450);
    expect(result.occluded).toBe(false);
    expect(result.regions).toHaveLength(2);
  });
  it("distinguishes the same fold with resized usable panes", () => {
    const fold=topology([hinge(590,610)]);
    const before=foldEventDetails(fold,600,450);
    const after=foldEventDetails(fold,800,450);
    expect(before.hingeCount).toBe(after.hingeCount);
    expect(before.regionGeometry).not.toBe(after.regionGeometry);
  });
  it("reports only real usable hinge regions, not physical panel model names", () => {
    const s = topology([hinge(390,410),hinge(790,810)]);
    expect(foldEventDetails(s,600,450)).toMatchObject({
      revision: 1, hingeCount: 2, usableRegions: 3, layout: "vertical",
    });
    expect(foldEventDetails(topology([]),360,760)).toMatchObject({
      hingeCount: 0, usableRegions: 1, layout: "none",
    });
  });
  it("keeps mixed four-pane fold geometry and layout identical when OEM reverses feature order", () => {
    const vertical=hinge(590,610);
    const horizontal={leftPx:0,rightPx:1200,topPx:440,bottomPx:460,
      orientation:"HORIZONTAL",state:"HALF_OPENED",occlusion:"FULL",separating:true};
    const first=calculateDisplayRegions(topology([vertical,horizontal]),600,450);
    const swapped=calculateDisplayRegions(topology([horizontal,vertical]),600,450);
    expect(first.regions).toEqual(swapped.regions);
    expect(first.split).toBe(swapped.split);
    expect(foldEventDetails(topology([vertical,horizontal]),600,450))
      .toEqual(foldEventDetails(topology([horizontal,vertical]),600,450));
  });
  it("splits multiple real hinge directions without inventing extra full-width panes", () => {
    const vertical = hinge(590, 610);
    const horizontal = {
      leftPx: 0, rightPx: 1200, topPx: 440, bottomPx: 460,
      orientation: "HORIZONTAL", state: "HALF_OPENED", occlusion: "FULL", separating: true,
    };
    const result = calculateDisplayRegions(topology([vertical, horizontal]), 600, 450);
    expect(result.regions).toHaveLength(4);
    expect(result.regions.every(r => r.width > 0 && r.height > 0)).toBe(true);
    expect(result.occluded).toBe(true);
  });
  it("falls back to a real single viewport for invalid extreme native pixel ratios", () => {
    const state=topology([hinge(390,410)]);
    state.widthPx=Number.MIN_VALUE;
    const result=calculateDisplayRegions(state,600,450);
    expect(result.regions).toEqual([]);
    expect(result.hinges).toHaveLength(0);
    expect(result.split).toBe("none");
  });
  it("rejects unknown hinge directions instead of silently treating them as horizontal", () => {
    const wrong = { ...hinge(590,610), orientation: "UNKNOWN" };
    expect(calculateDisplayRegions(topology([wrong]),600,450).regions).toHaveLength(1);
  });
  it("does not divide a zero-sized WebView viewport", () => {
    expect(calculateDisplayRegions(topology([hinge(590,610)]),0,450).regions).toHaveLength(0);
  });
  it("rejects out-of-window or nonsensical Android hinge bounds", () => {
    const invalid = [
      { ...hinge(590, 610), leftPx: Number.NaN },
      { ...hinge(590, 610), leftPx: 700, rightPx: 600 },
      { ...hinge(590, 610), leftPx: 1500, rightPx: 1520 },
      { ...hinge(590, 610), topPx: 1200, bottomPx: 1300 },
    ];
    expect(calculateDisplayRegions(topology(invalid), 600, 450).regions).toHaveLength(1);
  });

});

describe("native window pixels to an inset WebView viewport",()=>{
  it("moves a real book hinge into WebView CSS coordinates without guessing a fold",()=>{
    const state={...topology([hinge(590,610)]),
      webViewBoundsPx:{left:100,top:100,right:1100,bottom:800}};
    const result=calculateDisplayRegions(state,500,350);
    expect(result.regions).toHaveLength(2);
    expect(result.regions[0]?.width).toBe(245);
    expect(result.regions[1]?.left).toBe(255);
  });
  it("keeps two actual hinges in order on a WebView inset from the window",()=>{
    const state={...topology([hinge(390,410),hinge(790,810)]),
      webViewBoundsPx:{left:100,top:100,right:1100,bottom:800}};
    const r=calculateDisplayRegions(state,500,350);
    expect(r.regions).toHaveLength(3);
    expect(r.regions.map(x=>Math.round(x.width))).toEqual([145,190,145]);
  });
  it("ignores a physical hinge entirely outside the embedded WebView",()=>{
    const state={...topology([hinge(590,610)]),
      webViewBoundsPx:{left:700,top:0,right:1200,bottom:900}};
    expect(calculateDisplayRegions(state,500,900).regions).toHaveLength(1);
  });
  it("never substitutes a full-screen pane for a misplaced/infinite native WebView",()=>{
    const state={...topology([hinge(590,610)])};
    for(const bounds of [
      {left:-1,top:0,right:1200,bottom:900},
      {left:0,top:0,right:Infinity,bottom:900},
      {left:500,top:0,right:400,bottom:900},
      {left:0,top:200,right:1200,bottom:100},
    ]){
      expect(calculateDisplayRegions({...state,webViewBoundsPx:bounds},600,450).regions).toEqual([]);
    }
  });
  it("fails safe for impossible native WebView rectangles",()=>{
    const state={...topology([hinge(590,610)]),
      webViewBoundsPx:{left:200,top:10,right:150,bottom:900}};
    const r=calculateDisplayRegions(state,600,450);
    expect(r.regions).toHaveLength(0);
    expect(r.hinges).toHaveLength(0);
  });
});
describe("camera view below persistent header in a two-axis fold",()=>{
  it("clips upper viewfinder to the actual camera screen before placing controls",()=>{
    const original={left:0,top:0,width:295,height:220};
    expect(clipFoldPaneToCamera(original,{left:0,top:60,width:600,height:390}))
      .toEqual({left:0,top:60,width:295,height:160});
    // Do not stretch 220px across the actual hinge at y=220.
    expect(clipFoldPaneToCamera(original,{left:0,top:60,width:600,height:390})!.top+
      clipFoldPaneToCamera(original,{left:0,top:60,width:600,height:390})!.height).toBe(220);
  });
  it("rejects panes wholly outside or invalid within the camera container",()=>{
    expect(clipFoldPaneToCamera({left:0,top:0,width:295,height:100},
      {left:0,top:150,width:600,height:300})).toBeNull();
    expect(clipFoldPaneToCamera({left:0,top:0,width:Number.NaN,height:200},
      {left:0,top:0,width:600,height:450})).toBeNull();
  });
});
describe("visible fold workspace horizontal inset",()=>{
  it("keeps editor within the actual visual viewport on both axes",()=>{
    const shell={left:0,top:0,width:900,height:800};
    const content={left:0,top:60,width:900,height:700};
    expect(foldVisibleContentBounds(shell,content,60,
      {offsetLeft:120,offsetTop:100,width:500,height:460}))
      .toEqual({left:120,top:100,width:500,height:460});
  });
});
describe("visible fold workspace during software keyboard",()=>{
  it("keeps safe area tied to visual viewport vertical scroll position",()=>{
    const shell={left:0,top:0,width:600,height:800};
    const content={left:0,top:60,width:600,height:700};
    expect(foldVisibleContentBounds(shell,content,60,{offsetTop:110,height:430}))
      .toEqual({left:0,top:110,width:600,height:430});
  });

  it("clips tabletop editor below header and above keyboard",()=>{
    const bounds=foldVisibleContentBounds(
      {left:0,top:0,width:600,height:800},
      {left:0,top:60,width:600,height:680},
      60,{offsetTop:0,height:470});
    expect(bounds).toEqual({left:0,top:60,width:600,height:410});
  });
  it("handles a shifted or unavailable visual viewport without inventing a hinge",()=>{
    const shell={left:0,top:0,width:600,height:800};
    const content={left:0,top:60,width:600,height:700};
    expect(foldVisibleContentBounds(shell,content,60,{offsetTop:100,height:450}))
      .toEqual({left:0,top:100,width:600,height:450});
    expect(foldVisibleContentBounds(shell,content,60,{offsetTop:NaN,height:0}))
      .toEqual({left:0,top:60,width:600,height:700});
  });
});
describe("editor and settings use a real safe fold pane",()=>{
  it("selects the lower tabletop region without crossing a horizontal hinge",()=>{
    const regions=[
      {left:0,top:0,width:600,height:215},
      {left:0,top:235,width:600,height:225},
    ];
    expect(selectSafeFoldWorkspace(regions,{left:0,top:60,width:600,height:400}))
      .toEqual({left:0,top:235,width:600,height:225});
  });
  it("uses a real tiny pane under keyboard pressure rather than crossing the physical hinge",()=>{
    const regions=[
      {left:0,top:0,width:250,height:170},
      {left:270,top:0,width:250,height:170},
    ];
    const visible={left:0,top:40,width:520,height:120};
    expect(selectSafeFoldWorkspace(regions,visible)).toBeNull();
    const fallback=selectSafeFoldWorkspace(regions,visible,1,1);
    expect(fallback).toEqual({left:0,top:40,width:250,height:120});
    expect(fallback!.left+fallback!.width).toBeLessThanOrEqual(270);
  });
  it("refuses inaccessible, tiny or invalid panes without fabricating safe space",()=>{
    const regions=[
      {left:0,top:0,width:200,height:200},
      {left:210,top:0,width:200,height:200},
    ];
    expect(selectSafeFoldWorkspace(regions,{left:0,top:0,width:420,height:200})).toBeNull();
    expect(selectSafeFoldWorkspace(regions,{left:0,top:0,width:0,height:200})).toBeNull();
  });
});
describe("real dual-axis four-pane camera workstation",()=>{
  it("maps two perpendicular physical hinges to four separate working panes",()=>{
    const vertical=hinge(590,610);
    const horizontal={leftPx:0,rightPx:1200,topPx:440,bottomPx:460,
      orientation:"HORIZONTAL",state:"HALF_OPENED",occlusion:"FULL",separating:true};
    const regions=calculateDisplayRegions(topology([vertical,horizontal]),600,450).regions;
    const layout=fourPaneCameraLayout(regions);
    expect(layout).not.toBeNull();
    expect(layout?.preview.left).toBe(0);
    expect(layout?.hud.left).toBeGreaterThan(layout!.preview.left);
    expect(layout?.settings.top).toBeGreaterThan(layout!.preview.top);
    expect(layout?.controls.top).toBeGreaterThan(layout!.hud.top);
    expect(fourPaneCameraLayout([...regions].reverse())).toEqual(layout);
  });
  it("refuses four decorative or undersized panes",()=>{
    expect(fourPaneCameraLayout([])).toBeNull();
    expect(fourPaneCameraLayout([
      {left:0,top:0,width:100,height:100},
      {left:100,top:0,width:100,height:100},
      {left:0,top:100,width:100,height:100},
      {left:100,top:100,width:100,height:100}
    ])).toBeNull();
  });
});
describe("fold capture journal chronology", () => {
  it("advances on revision-only updates even when the measured panes do not move", () => {
    expect(shouldPublishFoldObservation("two-panes", 8, "two-panes", 9)).toBe(true);
    expect(shouldPublishFoldObservation("two-panes", 9, "two-panes", 9)).toBe(false);
    expect(shouldPublishFoldObservation("two-panes", 9, "three-panes", 9)).toBe(true);
    expect(shouldPublishFoldObservation("two-panes", 9, "two-panes", 8)).toBe(false);
  });
});
describe("layout owner handoff during rapid tab remount", () => {
  it("rejects invalid fold-time WebView sizes rather than producing invalid CSS", () => {
    expect(safeViewportDimension(Number.NaN)).toBe(null);
    expect(safeViewportDimension(Number.POSITIVE_INFINITY)).toBe(null);
    expect(safeViewportDimension(0)).toBe(null);
    expect(safeViewportDimension(-30)).toBe(null);
    expect(safeViewportDimension(840)).toBe(840);
  });
  it("does not let a former screen remove the active screen's viewport styles", () => {
    const first = startDisplayAdaptation();
    const second = startDisplayAdaptation();
    try {
      expect(document.documentElement.dataset["windowClass"]).toBeDefined();
      expect(document.documentElement.style.getPropertyValue("--app-viewport-height")).not.toBe("");
      first();
      expect(document.documentElement.dataset["windowClass"]).toBeDefined();
      expect(document.documentElement.style.getPropertyValue("--app-viewport-height")).not.toBe("");
    } finally {
      second();
    }
    expect(document.documentElement.dataset["windowClass"]).toBeUndefined();
    expect(document.documentElement.style.getPropertyValue("--app-viewport-height")).toBe("");
  });
});

describe("strict in-window fold bounds",()=>{
  it("rejects outward-extending hinge geometry rather than fabricating panes",()=>{
    const acrossRight={...hinge(590,610),rightPx:1400};
    const belowBottom={...hinge(590,610),bottomPx:1200};
    expect(calculateDisplayRegions(topology([acrossRight]),600,450).regions).toHaveLength(1);
    expect(calculateDisplayRegions(topology([belowBottom]),600,450).regions).toHaveLength(1);
    expect(calculateDisplayRegions(topology([hinge(590,610)]),600,450).regions).toHaveLength(2);
  });
});

describe("transient Activity fold resize dimensions",()=>{
  it("preserves the last valid CSS dimension during an invalid native resize",()=>{
    expect(retainedViewportDimension(0,720)).toBe(720);
    expect(retainedViewportDimension(Number.NaN,720)).toBe(720);
    expect(retainedViewportDimension(820,720)).toBe(820);
    expect(retainedViewportDimension(0,null)).toBe(null);
  });
});

describe("malformed native topology cannot create fake panes", () => {
  it("rejects lookalike orientation and occlusion enum values consistently", () => {
    for (const feature of [
      {...hinge(590,610), orientation:"NOT_VERTICAL"},
      {...hinge(590,610), orientation:"HORIZONTAL_VERTICAL"},
      {...hinge(590,610), occlusion:"NOT_FULL"},
      {...hinge(590,610), occlusion:"UNKNOWN"},
    ]) {
      const state = topology([feature]);
      expect(hasPlausibleSeparatingHinge(state)).toBe(false);
      expect(calculateDisplayRegions(state,600,450)).toEqual({
        regions:[{left:0,top:0,width:600,height:450}],split:"none",occluded:false,hinges:[]
      });
    }
    expect(calculateDisplayRegions(topology([{...hinge(590,610),orientation:"vertical",occlusion:"full"}]),600,450).regions).toHaveLength(2);
  });
});

describe("stable measured fold workspace",()=>{
 it("keeps a usable previous pane across small size changes and never crosses a hinge",()=>{
  const previous={left:0,top:0,width:390,height:700};
  const regions=[{left:0,top:0,width:380,height:700},{left:400,top:0,width:410,height:700}];
  const bounds={left:0,top:0,width:810,height:700};
  expect(selectSafeFoldWorkspace(regions,bounds)).toEqual(regions[1]);
  expect(selectSafeFoldWorkspace(regions,bounds,300,220,previous)).toEqual(regions[0]);
  expect(selectSafeFoldWorkspace(regions,{left:400,top:0,width:410,height:700},300,220,previous)).toEqual(regions[1]);
 });
 it("does not retain a materially smaller or unusable pane",()=>{
  const previous={left:0,top:0,width:320,height:700};
  const regions=[previous,{left:340,top:0,width:500,height:700}];
  expect(selectSafeFoldWorkspace(regions,{left:0,top:0,width:840,height:700},300,220,previous)).toEqual(regions[1]);
 });
});

it("clips adaptive workspace to the real shell even when scroll geometry extends outside it",()=>{
 const shell={left:80,top:40,width:600,height:640};
 const content={left:0,top:0,width:900,height:900};
 expect(foldVisibleContentBounds(shell,content,0,null)).toEqual(shell);
 expect(foldVisibleContentBounds(shell,content,0,{offsetLeft:100,offsetTop:600,width:500,height:250})).toEqual({left:100,top:600,width:500,height:80});
});


it("keeps valid horizontal and vertical viewport restrictions independently during partial resize",()=>{
 const shell={left:80,top:40,width:600,height:640};
 const content={left:0,top:0,width:900,height:900};
 expect(foldVisibleContentBounds(shell,content,0,{offsetLeft:200,width:300,offsetTop:0,height:0})).toEqual({left:200,top:40,width:300,height:640});
 expect(foldVisibleContentBounds(shell,content,0,{offsetLeft:700,width:0,offsetTop:200,height:300})).toEqual({left:80,top:200,width:600,height:300});
 expect(foldVisibleContentBounds(shell,content,0,{offsetLeft:200,width:300,offsetTop:NaN,height:500})).toEqual({left:200,top:40,width:300,height:640});
});


it("positions fixed dialogs relative to the actual centered application shell",()=>{
 const shell={left:200,top:40,width:400,height:700};
 expect(shellRelativeDialogBounds(shell,{left:300,top:100,width:350,height:400})).toEqual({left:100,top:60,width:300,height:400});
 expect(shellRelativeDialogBounds(shell,{left:0,top:0,width:900,height:900})).toEqual({left:0,top:0,width:400,height:700});
 expect(shellRelativeDialogBounds(shell,{left:700,top:0,width:100,height:100}).width).toBe(0);
});


it("uses the actual shell origin for fixed fold dialogs without changing measured pane coordinates",()=>{
 const code=readFileSync("src/lib/display-topology.ts","utf8");
 expect(code).toContain('(workspace?.top??contentBounds.top)-shellTop');
 const pane={left:240,top:320,width:300,height:250};
 expect(shellRelativeDialogBounds({left:80,top:100,width:600,height:640},pane)).toEqual({left:160,top:220,width:300,height:250});
 expect(pane.top).toBe(320);
});

it("keeps empty fold/tablet visible bounds within the shell during disjoint viewport changes",()=>{
 const shell={left:80,top:40,width:600,height:640};
 expect(foldVisibleContentBounds(shell,shell,60,{offsetLeft:900,width:100,offsetTop:900,height:100})).toEqual({left:680,top:680,width:0,height:0});
 expect(shellRelativeDialogBounds(shell,{left:680,top:680,width:0,height:0})).toEqual({left:600,top:640,width:0,height:0});
});

it("uses the visible intersection, not the full shell, when no fold workspace is selected",()=>{
 const shell={left:80,top:40,width:600,height:640};
 expect(foldVisibleContentBounds(shell,shell,60,{offsetLeft:180,width:200,offsetTop:120,height:200})).toEqual({left:180,top:120,width:200,height:200});
 const code=readFileSync("src/lib/display-topology.ts","utf8");
 expect(code).toContain("(workspace?.left??contentBounds.left)-shellLeft");
 expect(code).toContain("(workspace?.width??contentBounds.width)");
});

it("keeps tabletop camera controls inside the actually usable upper and lower panes",()=>{
 const panes=[{left:0,top:0,width:400,height:350},{left:0,top:370,width:400,height:350}];
 expect(horizontalFoldCameraLayout(panes,{left:0,top:50,width:400,height:600})).toMatchObject({kind:"tabletop",preview:{left:0,top:50,width:400,height:300},controls:{left:0,top:370,width:400,height:280}});
 expect(horizontalFoldCameraLayout(panes,{left:0,top:250,width:400,height:400})).toMatchObject({kind:"single",preview:{left:0,top:370,width:400,height:280},controls:{left:0,top:370,width:400,height:280}});
 expect(horizontalFoldCameraLayout(panes,{left:0,top:0,width:400,height:300})).toMatchObject({kind:"single",controls:{top:0,height:300}});
 expect(horizontalFoldCameraLayout(panes,{left:0,top:800,width:400,height:300})).toBeNull();
});
it("keeps recording controls inside measured tri-fold panes as the third pane becomes too narrow",()=>{
 const camera={left:0,top:60,width:900,height:500};
 const panes=[{left:0,top:0,width:300,height:600},{left:310,top:0,width:300,height:600},{left:620,top:0,width:280,height:600}];
 expect(verticalFoldCameraLayout(panes,camera)).toMatchObject({kind:"tri",preview:{left:0,top:60,width:300,height:500},controls:{left:620,top:60,width:280,height:500}});
 expect(verticalFoldCameraLayout(panes,{...camera,width:700})).toMatchObject({kind:"side",controls:{left:310,width:300}});
 expect(verticalFoldCameraLayout(panes,{...camera,left:310,width:300})).toMatchObject({kind:"single",preview:{left:310,width:300},controls:{left:310,width:300}});
 expect(verticalFoldCameraLayout(panes,{...camera,left:1000})).toBeNull();
});
it("moves the preview to an actual remaining pair if the first fold pane is too narrow",()=>{
 const panes=[{left:0,top:0,width:120,height:600},{left:130,top:0,width:300,height:600},{left:440,top:0,width:300,height:600}];
 expect(verticalFoldCameraLayout(panes,{left:0,top:50,width:740,height:500})).toMatchObject({kind:"side",preview:{left:130,width:300},controls:{left:440,width:300}});
});


it("uses real panes for mixed folds when a four-pane workstation no longer fits",()=>{
 const panes=[{left:0,top:0,width:280,height:300},{left:300,top:0,width:160,height:300},{left:0,top:320,width:280,height:250},{left:300,top:320,width:160,height:250}];
 expect(fourPaneCameraLayout(panes)).toBeNull();
 expect(singleFoldCameraLayout(panes,{left:0,top:120,width:460,height:450})).toEqual({kind:"single",preview:panes[2],hud:panes[2],controls:panes[2]});
 expect(singleFoldCameraLayout(panes,{left:280,top:0,width:20,height:570})).toBeNull();
});
it("keeps four-pane roles aligned across subpixel vertical jitter and rejects horizontal overlap",()=>{
 const panes=[{left:0,top:1,width:240,height:200},{left:260,top:0,width:240,height:200},{left:0,top:221,width:240,height:200},{left:260,top:220,width:240,height:200}];
 expect(fourPaneCameraLayout(panes)).toEqual({preview:panes[0],hud:panes[1],settings:panes[2],controls:panes[3]});
 expect(fourPaneCameraLayout([{...panes[0]!,width:280},panes[1]!,{...panes[2]!,width:280},panes[3]!])).toBeNull();
});

it("uses shell-relative navigation coordinates for measured quad and tabletop controls",()=>{
 const code=readFileSync("src/lib/display-topology.ts","utf8");
 const css=readFileSync("src/styles.css","utf8");
 expect(code).toContain("const navPane=quad?.controls??(tabletop?horizontal?.controls:null)");
 expect(code).toContain('Math.max(0,navLeft-shellLeft)+"px"');
 expect(css).toContain('[data-camera-tabletop="true"][data-fold-surface="camera"] .app-shell > .bottom-nav');
});

it("uses the common visible vertical extent of slightly staggered adjacent fold panels",()=>{
 const layout=verticalFoldCameraLayout([{left:0,top:60,width:300,height:500},{left:310,top:62,width:290,height:498},{left:610,top:61,width:290,height:499}],{left:0,top:0,width:900,height:700});
 expect(layout?.kind).toBe("tri");
 expect(layout?.preview).toEqual({left:0,top:62,width:300,height:498});
 expect(layout?.controls).toEqual({left:610,top:62,width:290,height:498});
});

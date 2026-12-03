import { afterEach, describe, expect, it, vi } from "vitest";
import type { DisplayTopology } from "./display-topology";

const native = vi.hoisted(()=>({
 addListener:vi.fn(),startObserving:vi.fn(),stopObserving:vi.fn()
}));
vi.mock("@capacitor/core",()=>({
 Capacitor:{isNativePlatform:()=>true},
 registerPlugin:()=>native,
}));
import { startDisplayAdaptation,roundDisplaySafeBounds } from "./display-topology";

const topology=(width:number,height:number,revision:number,features:DisplayTopology["foldingFeatures"]):DisplayTopology=>({
 widthPx:width,heightPx:height,widthDp:width,heightDp:height,density:1,revision,posture:"reported",source:"test",foldingFeatures:features
});
const vertical=(left:number,height:number)=>({leftPx:left,rightPx:left+10,topPx:0,bottomPx:height,orientation:"VERTICAL",state:"HALF_OPENED",occlusion:"FULL",separating:true});
const horizontal=(top:number,width:number)=>({leftPx:0,rightPx:width,topPx:top,bottomPx:top+20,orientation:"HORIZONTAL",state:"HALF_OPENED",occlusion:"FULL",separating:true});
afterEach(()=>{document.body.innerHTML="";vi.restoreAllMocks();vi.unstubAllGlobals();});
describe("production fold adapter through native callbacks",()=>{
 it("retains one camera node while switching tri, side, single, tabletop and ordinary screens",async()=>{
  document.body.innerHTML='<div class="app-shell"><header class="app-header"></header><div class="app-scroll"><div class="camera-screen"><div class="camera-live-view"></div><div class="camera-hud"></div><div class="camera-record-dock"></div></div></div><nav class="bottom-nav"></nav></div>';
  const shell=document.querySelector(".app-shell")!,camera=document.querySelector(".camera-screen")!;
  const header=document.querySelector(".app-header")!,scroll=document.querySelector(".app-scroll")!;
  const root=document.documentElement;
  let w=900,h=720,cameraWidth=900,cameraHeight=600;
  const rect=(left:number,top:number,width:number,height:number)=>({left,top,width,height,right:left+width,bottom:top+height,x:left,y:top,toJSON:()=>({})});
  vi.spyOn(shell,"getBoundingClientRect").mockImplementation(()=>rect(0,0,w,h));
  vi.spyOn(header,"getBoundingClientRect").mockImplementation(()=>rect(0,0,w,60));
  vi.spyOn(scroll,"getBoundingClientRect").mockImplementation(()=>rect(0,60,w,h-60));
  vi.spyOn(camera,"getBoundingClientRect").mockImplementation(()=>rect(0,60,cameraWidth,cameraHeight));
  const oldW=Object.getOwnPropertyDescriptor(window,"innerWidth"),oldH=Object.getOwnPropertyDescriptor(window,"innerHeight"),oldV=Object.getOwnPropertyDescriptor(window,"visualViewport");
  const viewport={width:900,height:720,offsetTop:0,offsetLeft:0,scale:1,addEventListener:vi.fn(),removeEventListener:vi.fn()};
  const setWindow=()=>{Object.defineProperty(window,"innerWidth",{configurable:true,value:w});Object.defineProperty(window,"innerHeight",{configurable:true,value:h});viewport.width=w;viewport.height=h;};
  let emit:((state:DisplayTopology)=>void)|undefined;
  native.addListener.mockImplementation((_name:string,callback:(state:DisplayTopology)=>void)=>{emit=callback;return Promise.resolve({remove:vi.fn().mockResolvedValue(undefined)});});
  native.startObserving.mockResolvedValue(topology(w,h,1,[vertical(300,h),vertical(610,h)]));
  native.stopObserving.mockResolvedValue(undefined);
  let dispose:(()=>void)|undefined;
  try{
   setWindow();Object.defineProperty(window,"visualViewport",{configurable:true,value:viewport});
   root.dataset["activeMulticamTab"]="camera";
   dispose=startDisplayAdaptation();
   await vi.waitFor(()=>expect(root.dataset["cameraSplit"]).toBe("tri"));
   expect(root.style.getPropertyValue("--camera-control-pane-left")).toBe("620px");
   expect(root.dataset["compactControls"]).toBe("true");
   expect(root.style.getPropertyValue("--help-safe-left")).toBe("620px");
   expect(root.style.getPropertyValue("--help-safe-width")).toBe("280px");
   cameraWidth=600;emit!(topology(w,h,2,[vertical(300,h),vertical(610,h)]));
   expect(root.dataset["cameraSplit"]).toBe("side");
   expect(root.style.getPropertyValue("--camera-control-pane-width")).toBe("290px");
   cameraWidth=300;emit!(topology(w,h,3,[vertical(300,h),vertical(610,h)]));
   expect(root.dataset["cameraSplit"]).toBe("single");
   expect(root.style.getPropertyValue("--camera-left-pane-width")).toBe("300px");
   w=400;cameraWidth=400;setWindow();emit!(topology(w,h,4,[horizontal(350,w)]));
   expect(root.dataset["cameraTabletop"]).toBe("true");
   expect(root.style.getPropertyValue("--camera-upper-height")).toBe("290px");
   expect(root.style.getPropertyValue("--camera-lower-top")).toBe("310px");
   viewport.height=500;emit!(topology(w,h,5,[horizontal(350,w)]));
   expect(root.dataset["cameraTabletop"]).toBe("false");
   expect(root.dataset["cameraSplit"]).toBe("single");
   expect(root.style.getPropertyValue("--camera-single-height")).toBe("290px");
   expect(root.style.getPropertyValue("--camera-lower-height")).toBe("");
   viewport.height=h;emit!(topology(w,h,6,[]));
   expect(root.dataset["cameraSplit"]).toBe("none");
   expect(root.style.getPropertyValue("--camera-single-height")).toBe("");
   expect(root.dataset["compactControls"]).toBeUndefined();
   expect(root.style.getPropertyValue("--help-safe-width")).toBe("400px");
   // Actual active cover window, not an inferred device model or extra pane.
   w=300;h=400;cameraWidth=300;cameraHeight=280;setWindow();
   emit!({...topology(w,h,7,[]),webViewBoundsPx:{left:0,top:0,right:w,bottom:h}});
   expect(root.dataset["foldRegions"]).toBe("1");
   expect(root.dataset["cameraSplit"]).toBe("none");
   expect(root.dataset["compactControls"]).toBe("true");
   expect(root.style.getPropertyValue("--help-safe-width")).toBe("300px");
   expect(root.style.getPropertyValue("--camera-control-pane-width")).toBe("");
   expect(root.dataset["stackedCaptureControls"]).toBeUndefined();
   // An ultra-narrow active cover uses a stacked dock without losing the
   // existing camera node; a later wider window must clear the flag.
   w=180;cameraWidth=180;setWindow();
   emit!({...topology(w,h,8,[]),webViewBoundsPx:{left:0,top:0,right:w,bottom:h}});
   expect(root.dataset["compactControls"]).toBe("true");
   expect(root.dataset["stackedCaptureControls"]).toBe("true");
   expect(document.querySelector(".camera-screen")).toBe(camera);
   // OEM exposes two real panes; the third is outside the active window.
   w=600;h=720;cameraWidth=600;cameraHeight=600;setWindow();
   emit!({...topology(900,h,9,[vertical(300,h),vertical(610,h)]),
     webViewBoundsPx:{left:0,top:0,right:600,bottom:h}});
   expect(root.dataset["foldRegions"]).toBe("2");
   expect(root.dataset["cameraSplit"]).toBe("side");
   expect(root.style.getPropertyValue("--camera-control-pane-width")).toBe("290px");
   expect(root.dataset["stackedCaptureControls"]).toBeUndefined();
   // A third region is allowed only when Android actually exposes it.
   w=900;cameraWidth=900;setWindow();
   emit!({...topology(w,h,10,[vertical(300,h),vertical(610,h)]),
     webViewBoundsPx:{left:0,top:0,right:w,bottom:h}});
   expect(root.dataset["foldRegions"]).toBe("3");
   expect(root.dataset["cameraSplit"]).toBe("tri");
   expect(document.querySelector(".camera-screen")).toBe(camera);
  }finally{
   dispose?.();delete root.dataset["activeMulticamTab"];
   if(oldW)Object.defineProperty(window,"innerWidth",oldW);
   if(oldH)Object.defineProperty(window,"innerHeight",oldH);
   if(oldV)Object.defineProperty(window,"visualViewport",oldV);else Reflect.deleteProperty(window,"visualViewport");
  }
 });
});

 it("uses shell-relative tablet controls across portrait, wide landscape, shifted viewport and fold",async()=>{
  document.body.innerHTML='<div class="app-shell"><header class="app-header"></header><div class="app-scroll"><div class="settings-fold-workspace"><main><section><button>Camera</button></section><section><button>Audio</button></section></main></div></div><nav class="bottom-nav"></nav></div>';
  const root=document.documentElement,shell=document.querySelector(".app-shell")!,scroll=document.querySelector(".app-scroll")!,header=document.querySelector(".app-header")!,settings=document.querySelector(".settings-fold-workspace")!;
  let w=700,h=1000,sw=700,sl=0;
  const rect=(left:number,top:number,width:number,height:number)=>({left,top,width,height,right:left+width,bottom:top+height,x:left,y:top,toJSON:()=>({})});
  vi.spyOn(shell,"getBoundingClientRect").mockImplementation(()=>rect(sl,0,sw,h));
  vi.spyOn(header,"getBoundingClientRect").mockImplementation(()=>rect(sl,0,sw,60));
  vi.spyOn(scroll,"getBoundingClientRect").mockImplementation(()=>rect(sl,60,sw,h-120));
  vi.spyOn(settings,"getBoundingClientRect").mockImplementation(()=>rect(sl,60,sw,h-120));
  const oldW=Object.getOwnPropertyDescriptor(window,"innerWidth"),oldH=Object.getOwnPropertyDescriptor(window,"innerHeight"),oldV=Object.getOwnPropertyDescriptor(window,"visualViewport");
  const viewport={width:w,height:h,offsetTop:0,offsetLeft:0,scale:1,addEventListener:vi.fn(),removeEventListener:vi.fn()};
  const setWindow=()=>{Object.defineProperty(window,"innerWidth",{configurable:true,value:w});Object.defineProperty(window,"innerHeight",{configurable:true,value:h});viewport.width=w;viewport.height=h;viewport.offsetLeft=0;};
  let emit:((state:DisplayTopology)=>void)|undefined;
  native.addListener.mockImplementation((_name:string,callback:(state:DisplayTopology)=>void)=>{emit=callback;return Promise.resolve({remove:vi.fn().mockResolvedValue(undefined)});});
  native.startObserving.mockResolvedValue(topology(w,h,1,[]));
  native.stopObserving.mockResolvedValue(undefined);
  const css=(name:string)=>root.style.getPropertyValue(name);
  let dispose:(()=>void)|undefined;
  try{
   setWindow();Object.defineProperty(window,"visualViewport",{configurable:true,value:viewport});
   root.dataset["activeMulticamTab"]="settings";
   dispose=startDisplayAdaptation();
   await vi.waitFor(()=>expect(root.dataset["tabletLayout"]).toBe("portrait"));
   expect(css("--tablet-settings-columns")).toBe("minmax(0, 1fr)");
   expect(css("--tablet-settings-left")).toBe("0px");
   expect(css("--tablet-nav-width")).toBe("700px");
   w=1920;h=1080;sw=1600;sl=160;setWindow();emit!(topology(w,h,2,[]));
   await vi.waitFor(()=>expect(root.dataset["tabletLayout"]).toBe("landscape"));
   expect(css("--tablet-settings-left")).toBe("240px");
   expect(css("--tablet-settings-width")).toBe("1120px");
   expect(css("--tablet-nav-left")).toBe("380px");
   expect(css("--tablet-settings-columns")).toBe("repeat(2, minmax(0, 1fr))");
   viewport.offsetLeft=400;viewport.width=1400;emit!(topology(w,h,3,[]));
   await vi.waitFor(()=>expect(css("--tablet-settings-left")).toBe("360px"));
   expect(css("--tablet-nav-left")).toBe("500px");
   w=900;h=800;sw=900;sl=0;setWindow();emit!(topology(w,h,4,[vertical(440,h)]));
   await vi.waitFor(()=>expect(root.dataset["foldWorkspace"]).toBe("pane"));
   expect(css("--tablet-settings-left")).toBe("");
   expect(css("--tablet-nav-width")).toBe("");
   expect(css("--fold-work-width")).toBe("450px");
   expect(document.querySelector(".settings-fold-workspace")).toBe(settings);
   emit!(topology(w,h,5,[]));
   await vi.waitFor(()=>expect(root.dataset["foldWorkspace"]).toBe("normal"));
   expect(css("--fold-work-width")).toBe("");
   expect(document.querySelector(".settings-fold-workspace")).toBe(settings);
  }finally{
   dispose?.();delete root.dataset["activeMulticamTab"];
   if(oldW)Object.defineProperty(window,"innerWidth",oldW);
   if(oldH)Object.defineProperty(window,"innerHeight",oldH);
   if(oldV)Object.defineProperty(window,"visualViewport",oldV);else Reflect.deleteProperty(window,"visualViewport");
  }
 });

 it("keeps editor and Settings navigation inside the selected horizontal pane and clears offsets on flat windows",async()=>{
  document.body.innerHTML='<div class="app-shell"><header class="app-header"></header><div class="app-scroll"><div class="settings-fold-workspace"><button>Settings</button></div></div><nav class="bottom-nav"><button>Camera</button></nav></div>';
  const root=document.documentElement,shell=document.querySelector(".app-shell")!,header=document.querySelector(".app-header")!,scroll=document.querySelector(".app-scroll")!,nav=document.querySelector(".bottom-nav")!,settings=document.querySelector(".settings-fold-workspace")!;
  const rect=(left:number,top:number,width:number,height:number)=>({left,top,width,height,right:left+width,bottom:top+height,x:left,y:top,toJSON:()=>({})});
  vi.spyOn(shell,"getBoundingClientRect").mockImplementation(()=>rect(0,0,800,1000));
  vi.spyOn(header,"getBoundingClientRect").mockImplementation(()=>rect(0,0,800,60));
  vi.spyOn(scroll,"getBoundingClientRect").mockImplementation(()=>rect(0,60,800,876));
  vi.spyOn(nav,"getBoundingClientRect").mockImplementation(()=>rect(0,936,800,64));
  vi.spyOn(settings,"getBoundingClientRect").mockImplementation(()=>rect(0,60,800,876));
  const oldW=Object.getOwnPropertyDescriptor(window,"innerWidth"),oldH=Object.getOwnPropertyDescriptor(window,"innerHeight"),oldV=Object.getOwnPropertyDescriptor(window,"visualViewport");
  const viewport={width:800,height:1000,offsetTop:0,offsetLeft:0,scale:1,addEventListener:vi.fn(),removeEventListener:vi.fn()};
  let emit:((state:DisplayTopology)=>void)|undefined;
  native.addListener.mockImplementation((_name:string,callback:(state:DisplayTopology)=>void)=>{emit=callback;return Promise.resolve({remove:vi.fn().mockResolvedValue(undefined)});});
  native.startObserving.mockResolvedValue(topology(800,1000,1,[horizontal(650,800)]));
  native.stopObserving.mockResolvedValue(undefined);
  const css=(name:string)=>root.style.getPropertyValue(name);
  let dispose:(()=>void)|undefined;
  try{
   Object.defineProperty(window,"innerWidth",{configurable:true,value:800});
   Object.defineProperty(window,"innerHeight",{configurable:true,value:1000});
   Object.defineProperty(window,"visualViewport",{configurable:true,value:viewport});
   root.dataset["activeMulticamTab"]="settings";
   dispose=startDisplayAdaptation();
   await vi.waitFor(()=>expect(css("--fold-nav-bottom")).toBe("350px"));
   expect(css("--fold-nav-height")).toBe("64px");
   expect(css("--fold-content-height")).toBe("526px");
   expect(css("--fold-work-height")).toBe("590px");
   // Move the hinge up so the lower panel is the larger safe workspace.
   emit!(topology(800,1000,2,[horizontal(250,800)]));
   expect(css("--fold-nav-bottom")).toBe("0px");
   expect(css("--fold-content-height")).toBe("666px");
   // Keyboard now covers the lower panel: dock follows visible bounds.
   viewport.height=220;emit!(topology(800,1000,3,[horizontal(250,800)]));
   expect(css("--fold-nav-bottom")).toBe("780px");
   expect(css("--fold-content-height")).toBe("96px");
   expect(document.querySelector(".settings-fold-workspace")).toBe(settings);
   viewport.height=1000;emit!(topology(800,1000,4,[]));
   expect(css("--fold-nav-bottom")).toBe("");
   expect(css("--fold-content-height")).toBe("");
  }finally{
   dispose?.();delete root.dataset["activeMulticamTab"];
   if(oldW)Object.defineProperty(window,"innerWidth",oldW);
   if(oldH)Object.defineProperty(window,"innerHeight",oldH);
   if(oldV)Object.defineProperty(window,"visualViewport",oldV);else Reflect.deleteProperty(window,"visualViewport");
  }
 });

 it("keeps an open camera settings sheet and preview separate inside measured landscape and fold geometry",async()=>{
  document.body.innerHTML='<div class="app-shell"><header class="app-header"></header><div class="app-scroll"><div class="camera-screen"><div class="camera-live-view"><video></video></div><div class="camera-hud"></div><div class="camera-record-dock"></div><div class="camera-settings-sheet"><input value="kept"></div></div></div><nav class="bottom-nav"></nav></div>';
  const root=document.documentElement,shell=document.querySelector(".app-shell")!,camera=document.querySelector(".camera-screen")!,header=document.querySelector(".app-header")!,scroll=document.querySelector(".app-scroll")!,sheet=document.querySelector(".camera-settings-sheet")!,video=document.querySelector("video")!;
  const input=sheet.querySelector("input")!;
  let w=1280,h=800,cw=1200,cl=40;
  const rect=(left:number,top:number,width:number,height:number)=>({left,top,width,height,right:left+width,bottom:top+height,x:left,y:top,toJSON:()=>({})});
  vi.spyOn(shell,"getBoundingClientRect").mockImplementation(()=>rect(0,0,w,h));
  vi.spyOn(header,"getBoundingClientRect").mockImplementation(()=>rect(0,0,w,60));
  vi.spyOn(scroll,"getBoundingClientRect").mockImplementation(()=>rect(0,60,w,h-120));
  vi.spyOn(camera,"getBoundingClientRect").mockImplementation(()=>rect(cl,60,cw,h-120));
  const oldW=Object.getOwnPropertyDescriptor(window,"innerWidth"),oldH=Object.getOwnPropertyDescriptor(window,"innerHeight"),oldV=Object.getOwnPropertyDescriptor(window,"visualViewport");
  const viewport={width:1000,height:740,offsetTop:60,offsetLeft:160,scale:1,addEventListener:vi.fn(),removeEventListener:vi.fn()};
  const setWindow=()=>{Object.defineProperty(window,"innerWidth",{configurable:true,value:w});Object.defineProperty(window,"innerHeight",{configurable:true,value:h});};
  let emit:((state:DisplayTopology)=>void)|undefined;
  native.addListener.mockImplementation((_name:string,callback:(state:DisplayTopology)=>void)=>{emit=callback;return Promise.resolve({remove:vi.fn().mockResolvedValue(undefined)});});
  native.startObserving.mockResolvedValue(topology(w,h,1,[]));
  native.stopObserving.mockResolvedValue(undefined);
  const css=(name:string)=>root.style.getPropertyValue(name);
  let dispose:(()=>void)|undefined;
  try{
   setWindow();Object.defineProperty(window,"visualViewport",{configurable:true,value:viewport});
   root.dataset["activeMulticamTab"]="camera";
   dispose=startDisplayAdaptation();
   await vi.waitFor(()=>expect(root.dataset["tabletLayout"]).toBe("landscape"));
   expect(css("--tablet-camera-preview-left")).toBe("120px");
   expect(css("--tablet-camera-preview-width")).toBe("740px");
   expect(css("--tablet-camera-controls-left")).toBe("860px");
   expect(css("--tablet-measured-rail-width")).toBe("260px");
   expect(root.dataset["compactControls"]).toBe("true");
   expect(css("--help-safe-width")).toBe("1000px");
   expect(css("--tablet-camera-height")).toBe("680px");
   viewport.offsetTop=100;viewport.height=640;emit!(topology(w,h,2,[]));
   expect(css("--tablet-camera-top")).toBe("40px");
   expect(css("--tablet-camera-height")).toBe("640px");
   viewport.offsetTop=0;viewport.offsetLeft=0;viewport.width=w;viewport.height=h;
   emit!(topology(w,h,3,[vertical(635,h)]));
   expect(root.dataset["tabletLayout"]).toBe("none");
   expect(root.dataset["cameraSplit"]).toBe("side");
   expect(css("--tablet-camera-controls-left")).toBe("");
   expect(css("--camera-right-pane-left")).toBe("605px");
   expect(css("--camera-right-pane-width")).toBe("595px");
   expect(document.querySelector(".camera-settings-sheet")).toBe(sheet);
   expect(document.querySelector("video")).toBe(video);
   expect(input.value).toBe("kept");
   cw=550;emit!(topology(w,h,4,[]));
   expect(root.dataset["tabletLayout"]).toBe("none");
   expect(css("--tablet-camera-preview-width")).toBe("");
   cw=1200;emit!(topology(w,h,5,[]));
   expect(root.dataset["tabletLayout"]).toBe("landscape");
   expect(css("--tablet-camera-preview-width")).toBe("888px");
   expect(root.dataset["compactControls"]).toBe("true");
   root.dataset["activeMulticamTab"]="settings";
   emit!(topology(w,h,6,[]));
   expect(root.dataset["compactControls"]).toBeUndefined();
   expect(document.querySelector(".camera-settings-sheet")).toBe(sheet);
  }finally{
   dispose?.();delete root.dataset["activeMulticamTab"];
   if(oldW)Object.defineProperty(window,"innerWidth",oldW);
   if(oldH)Object.defineProperty(window,"innerHeight",oldH);
   if(oldV)Object.defineProperty(window,"visualViewport",oldV);else Reflect.deleteProperty(window,"visualViewport");
  }
 });

it("uses measured circular bounds only for an explicitly round Android display and clears them on handoff",async()=>{
 const root=document.documentElement;
 document.body.innerHTML='<div class="app-shell"><div class="app-scroll"><div class="camera-screen"></div></div><nav class="bottom-nav"></nav></div>';
 const camera=document.querySelector(".camera-screen");
 let emit:((value:DisplayTopology)=>void)|undefined;
 native.addListener.mockImplementation((_name:string,callback:(value:DisplayTopology)=>void)=>{emit=callback;return Promise.resolve({remove:vi.fn().mockResolvedValue(undefined)});});
 native.stopObserving.mockResolvedValue(undefined);
 const square={...topology(400,400,1,[]),webViewBoundsPx:{left:0,top:0,right:400,bottom:400}};
 const round={...square,screenRound:true,revision:2};
 native.startObserving.mockResolvedValue(square);
 const oldW=Object.getOwnPropertyDescriptor(window,"innerWidth"),oldH=Object.getOwnPropertyDescriptor(window,"innerHeight"),oldV=Object.getOwnPropertyDescriptor(window,"visualViewport");
 let dispose:(()=>void)|undefined;
 try{
  Object.defineProperty(window,"innerWidth",{value:400,configurable:true});
  Object.defineProperty(window,"innerHeight",{value:400,configurable:true});
  Object.defineProperty(window,"visualViewport",{value:undefined,configurable:true});
  dispose=startDisplayAdaptation();
  await vi.waitFor(()=>expect(root.dataset["foldWorkspace"]).toBe("normal"));
  expect(root.dataset["roundDisplay"]).toBeUndefined();
  emit!(round);
  const safe=roundDisplaySafeBounds(round,400,400)!;
  expect(safe).toEqual({left:60,top:60,width:280,height:280});
  for(const x of [safe.left,safe.left+safe.width])for(const y of [safe.top,safe.top+safe.height])expect(Math.hypot(x-200,y-200)).toBeLessThan(200);
  expect(root.dataset["roundDisplay"]).toBe("true");
  expect(root.style.getPropertyValue("--round-safe-width")).toBe("280px");
  expect(root.style.getPropertyValue("--help-safe-left")).toBe("60px");
  expect(root.style.getPropertyValue("--help-safe-width")).toBe("280px");
  expect(root.dataset["compactControls"]).toBe("true");
  expect(root.dataset["tabletLayout"]).toBe("none");
  expect(document.querySelector(".camera-screen")).toBe(camera);
  const inset={...round,webViewBoundsPx:{left:20,top:40,right:380,bottom:360}};
  expect(roundDisplaySafeBounds(inset,360,320)).toEqual({left:40,top:20,width:280,height:280});
  expect(roundDisplaySafeBounds({...round,webViewBoundsPx:{left:0,top:0,right:500,bottom:400}},400,400)).toBeNull();
  emit!({...square,revision:3,screenRound:false});
  expect(root.dataset["roundDisplay"]).toBeUndefined();
  expect(root.style.getPropertyValue("--round-safe-width")).toBe("");
  expect(root.dataset["compactControls"]).toBeUndefined();
  expect(root.style.getPropertyValue("--help-safe-width")).toBe("400px");
  emit!({...round,revision:4});
  dispose();dispose=undefined;
  expect(root.dataset["roundDisplay"]).toBeUndefined();
  expect(root.style.getPropertyValue("--round-safe-width")).toBe("");
  expect(root.dataset["compactControls"]).toBeUndefined();
  expect(root.style.getPropertyValue("--help-safe-width")).toBe("");
 }finally{
  dispose?.();
  if(oldW)Object.defineProperty(window,"innerWidth",oldW);
  if(oldH)Object.defineProperty(window,"innerHeight",oldH);
  if(oldV)Object.defineProperty(window,"visualViewport",oldV);else Reflect.deleteProperty(window,"visualViewport");
 }
});

it("reflows for actual Android font scale without replacing the camera or keeping stale accessibility layout",async()=>{
 const root=document.documentElement;
 document.body.innerHTML='<div class="app-shell"><div class="app-scroll"><div class="camera-screen"><input value="preserved"></div></div></div>';
 const camera=document.querySelector(".camera-screen"),input=document.querySelector("input");
 let emit:((value:DisplayTopology)=>void)|undefined;
 native.addListener.mockImplementation((_name:string,callback:(value:DisplayTopology)=>void)=>{emit=callback;return Promise.resolve({remove:vi.fn().mockResolvedValue(undefined)});});
 native.stopObserving.mockResolvedValue(undefined);
 const initial={...topology(800,1000,1,[]),fontScale:1};
 native.startObserving.mockResolvedValue(initial);
 const oldW=Object.getOwnPropertyDescriptor(window,"innerWidth"),oldH=Object.getOwnPropertyDescriptor(window,"innerHeight"),oldV=Object.getOwnPropertyDescriptor(window,"visualViewport");
 let dispose:(()=>void)|undefined;
 try{
  Object.defineProperty(window,"innerWidth",{value:800,configurable:true});
  Object.defineProperty(window,"innerHeight",{value:1000,configurable:true});
  Object.defineProperty(window,"visualViewport",{value:undefined,configurable:true});
  dispose=startDisplayAdaptation();
  await vi.waitFor(()=>expect(root.dataset["foldWorkspace"]).toBe("normal"));
  expect(root.dataset["largeText"]).toBeUndefined();
  emit!({...initial,fontScale:2,revision:2});
  expect(root.dataset["largeText"]).toBe("true");
  expect(root.dataset["tabletLayout"]).toBe("portrait");
  expect(document.querySelector(".camera-screen")).toBe(camera);
  expect(input?.value).toBe("preserved");
  emit!({...initial,fontScale:1,revision:1});
  expect(root.dataset["largeText"]).toBe("true");
  emit!({...initial,fontScale:NaN,revision:3});
  expect(root.dataset["largeText"]).toBeUndefined();
  emit!({...initial,fontScale:1.5,revision:4});
  expect(root.dataset["largeText"]).toBe("true");
  emit!({...initial,fontScale:1,revision:5});
  expect(root.dataset["largeText"]).toBeUndefined();
  emit!({...initial,fontScale:2,revision:6});
  dispose();dispose=undefined;
  expect(root.dataset["largeText"]).toBeUndefined();
 }finally{
  dispose?.();
  if(oldW)Object.defineProperty(window,"innerWidth",oldW);
  if(oldH)Object.defineProperty(window,"innerHeight",oldH);
  if(oldV)Object.defineProperty(window,"visualViewport",oldV);else Reflect.deleteProperty(window,"visualViewport");
 }
});

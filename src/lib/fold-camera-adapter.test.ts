import { afterEach, describe, expect, it, vi } from "vitest";
import type { DisplayTopology } from "./display-topology";

const native = vi.hoisted(()=>({
 addListener:vi.fn(),startObserving:vi.fn(),stopObserving:vi.fn()
}));
vi.mock("@capacitor/core",()=>({
 Capacitor:{isNativePlatform:()=>true},
 registerPlugin:()=>native,
}));
import { startDisplayAdaptation } from "./display-topology";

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
   expect(document.querySelector(".camera-screen")).toBe(camera);
  }finally{
   dispose?.();delete root.dataset["activeMulticamTab"];
   if(oldW)Object.defineProperty(window,"innerWidth",oldW);
   if(oldH)Object.defineProperty(window,"innerHeight",oldH);
   if(oldV)Object.defineProperty(window,"visualViewport",oldV);else Reflect.deleteProperty(window,"visualViewport");
  }
 });
});

import {describe,it,expect} from "vitest";
import {stabilizationTrialPlan,stabilizationTrialKey,selectStabilizationTrials,prioritizePreviewTrials,availablePreviewTrials,previewTrialCoverage,groupPreviewTrials,quickPreviewTrial} from "./stabilization-trial-plan";
import type {NativeCameraProfile} from "./native";
import type {StabilizationProbeResult} from "./stabilization-probe";
const c={cameraId:"rear",sizes:["1280x720","1920x1080"],fpsRanges:["15-30","30-60"],videoOutputSizes:[{width:1920,height:1080,theoreticalMaxFps:30}]} as NativeCameraProfile;
const saved:StabilizationProbeResult={cameraId:"rear",width:1280,height:720,fpsRequested:30,source:"camera2-capture-result",selected:"eis",state:"capture-result-confirmed",eisDeclared:true,oisDeclared:false,previewDeclared:false,recordedFileVerified:false,message:"",framesObserved:3,confirmations:3,captureResultEis:1,fpsRangeApplied:true,fpsRangeMin:15,fpsRangeMax:30};
describe("resumable stabilization trials",()=>{
 it("skips saved exact modes and avoids unsupported 1080p60",()=>{
  expect(stabilizationTrialPlan([c,c],[saved])).toEqual([{cameraId:"rear",width:1920,height:1080,fps:30},{cameraId:"rear",width:1280,height:720,fps:60}]);
 });
 it("does not skip a different lens or legacy unconfirmed FPS evidence",()=>{
  expect(stabilizationTrialPlan([{...c,cameraId:"front"}],[saved])).toHaveLength(3);
  expect(stabilizationTrialPlan([c],[{...saved,fpsRangeApplied:false}])).toHaveLength(3);
 });
});

it("uses disclosed YUV sizes even on a lens without recording-sized HD streams",()=>{
 const small={...c,cameraId:"secondary",sizes:[],previewYuvSizes:["640x480"],fpsRanges:["15-30"]};
 expect(stabilizationTrialPlan([small],[])).toEqual([{cameraId:"secondary",width:640,height:480,fps:30}]);
 expect(stabilizationTrialPlan([{...small,previewYuvSizes:[]}],[])).toEqual([]);
});
it("retries a legacy declaration-only result but skips a measured baseline session",()=>{
 const small={...c,sizes:[],previewYuvSizes:["640x480"]};
 const declaration:StabilizationProbeResult={...saved,width:640,height:480,state:"declared-unavailable",selected:"none",eisDeclared:false,previewDeclared:false,oisDeclared:false,fpsRangeApplied:false};
 expect(stabilizationTrialPlan([small],[declaration]).map(t=>t.fps)).toEqual([30,60]);
 expect(stabilizationTrialPlan([small],[{...declaration,fpsRangeApplied:true}]).map(t=>t.fps)).toEqual([60]);
});

it("continues only modes without a matched actual YUV image when explicitly requested",()=>{
 const image={...saved,imageObservation:{received:3,matched:2}};
 expect(stabilizationTrialPlan([c],[saved],true)).toHaveLength(3);
 expect(stabilizationTrialPlan([c],[image],true)).toHaveLength(2);
 expect(stabilizationTrialPlan([c],[{...image,imageObservation:{received:3,matched:0}}],true)).toHaveLength(3);
 expect(stabilizationTrialPlan([c],[{...image,imageObservation:{received:1,matched:2}}],true)).toHaveLength(3);
 expect(stabilizationTrialPlan([c],[saved])).toHaveLength(2);
});

it("includes declared 24/25/50 fps YUV modes without assuming legacy video sizes support them",()=>{
 const lens={...c,previewYuvSizes:["1280x720"],fpsRanges:["15-24","15-25","25-50"]};
 expect(stabilizationTrialPlan([lens],[])).toEqual([24,25,50].map(fps=>({cameraId:"rear",width:1280,height:720,fps})));
 const confirmed={...saved,fpsRequested:25,fpsRangeMax:25,imageObservation:{received:3,matched:2}};
 expect(stabilizationTrialPlan([lens],[confirmed],true).map(t=>t.fps)).toEqual([24,50]);
 expect(stabilizationTrialPlan([{...c,fpsRanges:["15-24"]}],[])).toEqual([]);
});

it("selects only the exact declared camera and preview configuration, never substitutes a stale selection",()=>{
 const all=stabilizationTrialPlan([c,{...c,cameraId:"front"}],[]);
 const key=stabilizationTrialKey({cameraId:"front",width:1280,height:720,fps:60});
 expect(selectStabilizationTrials(all,key)).toEqual([{cameraId:"front",width:1280,height:720,fps:60}]);
 expect(selectStabilizationTrials(stabilizationTrialPlan([c],[]),key)).toEqual([]);
 expect(selectStabilizationTrials(all,"")).toEqual(all);
});

it("adds genuine lower-resolution preview modes even when HD is also declared",()=>{
 const lens={...c,previewYuvSizes:["1280x720","640x480","960x540"],fpsRanges:["15-30","30-60"]};
 const trials=stabilizationTrialPlan([lens],[]);
 expect(trials.map(t=>[t.width,t.height,t.fps])).toEqual([[1280,720,30],[1280,720,60],[640,480,30],[640,480,60],[960,540,30],[960,540,60]]);
 expect(stabilizationTrialPlan([lens],[{...saved,width:640,height:480}]).some(t=>t.width===640&&t.fps===30)).toBe(false);
});

it("continues to other pending configurations instead of getting stuck on a failed first mode",()=>{
 const trials=stabilizationTrialPlan([c,{...c,cameraId:"front"}],[]);
 const attempts=new Map([[stabilizationTrialKey(trials[0]!),2],[stabilizationTrialKey(trials[1]!),1]]);
 expect(prioritizePreviewTrials(trials,attempts).slice(-2)).toEqual([trials[1],trials[0]]);
 expect(prioritizePreviewTrials(trials.slice(0,1),attempts)).toEqual(trials.slice(0,1));
 expect(trials[0]?.cameraId).toBe("rear");
});

it("skips currently unavailable lenses without treating them as verified and keeps unknown availability eligible",()=>{
 const trials=stabilizationTrialPlan([c,{...c,cameraId:"front"}],[]);
 expect(availablePreviewTrials(trials,{rear:false}).map(t=>t.cameraId)).toEqual(["front","front","front"]);
 expect(availablePreviewTrials(trials,{rear:true})).toEqual(trials);
 expect(availablePreviewTrials(trials.slice(0,1),{rear:false})).toEqual([]);
 const sensor=stabilizationTrialPlan([c,{...c,cameraId:"front"}],[saved]);
 const image=stabilizationTrialPlan([c,{...c,cameraId:"front"}],[saved],true);
 expect(previewTrialCoverage(trials,sensor,image).get("rear")).toEqual({total:3,sensor:1,image:0});
 expect(previewTrialCoverage(trials,sensor,image).get("front")).toEqual({total:3,sensor:0,image:0});
});

it("covers declared low-light AE modes without guessing legacy or unadvertised configurations",()=>{
 const lens={...c,previewYuvSizes:["640x480","1280x720"],fpsRanges:["5-10","10-15","15-20","15-30"]};
 const trials=stabilizationTrialPlan([lens],[]);
 expect(trials.map(t=>[t.width,t.height,t.fps])).toEqual([[1280,720,30],[640,480,30],[640,480,10],[640,480,15],[640,480,20],[1280,720,10],[1280,720,15],[1280,720,20]]);
 expect(stabilizationTrialPlan([{...c,fpsRanges:["5-10"]}],[])).toEqual([]);
 expect(stabilizationTrialPlan([lens],[{...saved,width:640,height:480,fpsRequested:15,fpsRangeMax:15}]).some(t=>t.width===640&&t.fps===15)).toBe(false);
});

it("includes exact non-widescreen sensor formats and keeps evidence tied to the full mode",()=>{
 const lens={...c,previewYuvSizes:["1280x720","1024x768","1440x1080","1080x1080"],fpsRanges:["15-30"]};
 const all=stabilizationTrialPlan([lens],[]);
 expect(all.map(t=>[t.width,t.height])).toEqual([[1280,720],[1024,768],[1440,1080],[1080,1080]]);
 const proof={...saved,width:1024,height:768,imageObservation:{received:3,matched:2}};
 expect(stabilizationTrialPlan([lens],[proof],true).map(t=>t.width)).toEqual([1280,1440,1080]);
 expect(stabilizationTrialPlan([lens],[{...proof,cameraId:"other"}],true)).toEqual(all);
 expect(stabilizationTrialPlan([{...c,sizes:["1024x768"]}],[])).toEqual([]);
});

it("interleaves equally attempted modes across different lenses instead of exhausting the first lens",()=>{
 const all=stabilizationTrialPlan([c,{...c,cameraId:"front"},{...c,cameraId:"side"}],[]);
 const ordered=prioritizePreviewTrials(all,new Map());
 expect(ordered.slice(0,3).map(t=>t.cameraId)).toEqual(["rear","front","side"]);
 expect(ordered.slice(0,3).map(t=>t.fps)).toEqual([30,30,30]);
 expect(new Set(ordered.map(stabilizationTrialKey)).size).toBe(all.length);
});

it("adds exact vendor preview sizes and rates without guessing or exceeding the FHD budget",()=>{
 const lens={...c,previewYuvSizes:["1280x720","1000x750","1536x864","2048x1152","999x777","bad"],fpsRanges:["15-30","20-48","60-120"]};
 const all=stabilizationTrialPlan([lens],[]);
 expect(all.map(t=>[t.width,t.height,t.fps])).toEqual([[1280,720,30],[1000,750,30],[1000,750,48],[1280,720,48],[1536,864,30],[1536,864,48]]);
 const proof={...saved,width:1000,height:750};
 expect(stabilizationTrialPlan([lens],[proof]).some(t=>t.width===1000&&t.fps===30)).toBe(false);
 expect(stabilizationTrialPlan([lens],[proof],true)).toEqual(all);
});
it("groups real modes by image evidence without altering their exact identities",()=>{
 const all=stabilizationTrialPlan([c],[]),key=stabilizationTrialKey(all[0]!);
 const groups=groupPreviewTrials(all,new Set(all.slice(1).map(stabilizationTrialKey)));
 expect(groups[0]?.trials).toEqual(all.slice(1));
 expect(groups[1]?.trials.map(stabilizationTrialKey)).toEqual([key]);
});

it("chooses a pending declared mode for a specific lens without inventing HD or substituting an exact request",()=>{
 const modes=[{cameraId:"rear",width:640,height:480,fps:25},{cameraId:"rear",width:800,height:600,fps:30},{cameraId:"front",width:1280,height:720,fps:30}];
 expect(quickPreviewTrial(modes,modes.slice(1),"rear","")).toEqual(modes[1]);
 expect(quickPreviewTrial(modes,[],"rear","")).toEqual(modes[0]);
 expect(quickPreviewTrial(modes,modes,"rear",stabilizationTrialKey(modes[2]!))).toBeUndefined();
 expect(quickPreviewTrial(modes,modes,"missing","")).toBeUndefined();
});

import {describe,expect,it} from "vitest";
import {nativeResolutionCandidates,nativeRecorderModeAllowed} from "./native-mode-selection";
import {nativeFpsCandidates,validNativeSelection,declaredAvcRecordingSupport,declaredHighSpeedCandidates,highSpeedRecordingOptions,retainNativeCameraSelection,declaredPhysicalCameraMembers,nativeCaptureSelectionIsCurrent,uniquePublicCameraProfiles,cameraCatalogSummary} from "./native-mode-selection";
const camera={sizes:["1280x720","1920x1080"],fpsRanges:["15-30","30-60"],
 videoOutputSizes:[{width:1280,height:720,theoreticalMaxFps:60},{width:1920,height:1080,theoreticalMaxFps:30}]};
it("exposes only actual unique normal modes including supported two-digit sizes",()=>{
 const profile={...camera,sizes:["96x96","96x96","9999x9999","1280x720","640x480"],videoOutputSizes:[...camera.videoOutputSizes,{width:96,height:96,theoreticalMaxFps:30},{width:9999,height:9999,theoreticalMaxFps:30}]};
 expect(nativeResolutionCandidates(profile)).toEqual(["96x96","1280x720"]);
 expect(validNativeSelection(profile,"96x96",25)).toMatchObject({size:"96x96",fps:25});
 expect(nativeResolutionCandidates(undefined)).toEqual([]);
});
describe("native per-lens candidate selection",()=>{
 it("respects output timing before offering 60 FPS",()=>{
  expect(nativeFpsCandidates(camera,"1920x1080")).toEqual([24,25,30]);
  expect(nativeFpsCandidates(camera,"1280x720")).toEqual([24,25,30,60]);
 });
 it("does not guess when the mode or its FPS ranges are absent",()=>{
  expect(nativeFpsCandidates(camera,"3840x2160")).toEqual([]);
  expect(nativeFpsCandidates({...camera,fpsRanges:[]},"1920x1080")).toEqual([]);
 });
 it("restores a safe candidate after changing physical lens",()=>{
  expect(validNativeSelection(camera,"3840x2160",60)).toEqual({size:"1920x1080",fps:30,choices:[24,25,30]});
 });
 it("falls back to a declared size that has an actual FPS range",()=>{
  const profile={...camera,sizes:["3840x2160","1280x720"],videoOutputSizes:[
    {width:3840,height:2160,theoreticalMaxFps:12},
    {width:1280,height:720,theoreticalMaxFps:60},
  ]};
  expect(validNativeSelection(profile,"3840x2160",30)).toEqual({
    size:"1280x720",fps:30,choices:[24,25,30,60],
  });
 });
 it("does not invent a recordable size when every sensor option is unknown",()=>{
  const profile={...camera,fpsRanges:[]};
  expect(validNativeSelection(profile,"1920x1080",30)).toEqual({size:"",fps:0,choices:[]});
 });
});

describe("declared H264 recorder compatibility",()=>{
 it("rejects only explicit AVC encoder rejection",()=>{
  expect(declaredAvcRecordingSupport([{mime:"video/avc",declaredSizeRate:false}])).toBe("unsupported");
  expect(declaredAvcRecordingSupport([{mime:"video/hevc",declaredSizeRate:true}])).toBe("unknown");
 });
 it("accepts a stated candidate but does not claim a working MP4",()=>{
  expect(declaredAvcRecordingSupport([{mime:"video/avc",declaredSizeRate:false},
   {mime:"video/avc",declaredSizeRate:true}])).toBe("declared");
  expect(declaredAvcRecordingSupport(null)).toBe("unknown");
 });
});

describe("constrained high-speed is declaration-only",()=>{
 it("separates 120/240fps high-speed from ordinary native recording modes",()=>{
   const profile={...camera,highSpeed:[{size:"1920x1080",fps:[120,240]},{size:"1280x720",fps:[60,120]}]};
   expect(nativeFpsCandidates(profile,"1920x1080")).toEqual([24,25,30]);
   expect(declaredHighSpeedCandidates(profile)).toEqual([
     {size:"1920x1080",fps:120,evidence:"camera2-declared-only"},
     {size:"1920x1080",fps:240,evidence:"camera2-declared-only"},
     {size:"1280x720",fps:60,evidence:"camera2-declared-only"},
     {size:"1280x720",fps:120,evidence:"camera2-declared-only"},
   ]);
 });
 it("rejects invalid vendor dimensions, phantom frame rates and duplicates",()=>{
   const input={highSpeed:[
     {size:"1920x1080",fps:[120,120,-1,NaN,Infinity,961,119.5]},
     {size:"bad",fps:[240]}, {size:"100x200",fps:[240]},
     {size:"1920x1080",fps:[120,240]},
     {size:"10000x9000",fps:[120]},
   ]};
   expect(declaredHighSpeedCandidates(input)).toEqual([
     {size:"1920x1080",fps:120,evidence:"camera2-declared-only"},
     {size:"100x200",fps:240,evidence:"camera2-declared-only"},
     {size:"1920x1080",fps:240,evidence:"camera2-declared-only"},
   ]);
   expect(declaredHighSpeedCandidates(null)).toEqual([]);
 });
 it("bounds malformed OEM mode catalogs and never claims video was recorded",()=>{
   const groups=Array.from({length:500},(_,i)=>({size:(1280+i)+"x720",fps:[120,240,480]}));
   const modes=declaredHighSpeedCandidates({highSpeed:groups});
   expect(modes).toHaveLength(32);
   expect(modes.every(x=>x.evidence==="camera2-declared-only")).toBe(true);
 });
});

it("snapshots the actual high-speed mode independently of later lens removal or duplicate declarations",()=>{
 const profiles=[{cameraId:"rear",highSpeed:[{size:"1280x720",fps:[120,120,60,NaN]}]}];
 const selected=highSpeedRecordingOptions(profiles)[0]!;
 expect(selected).toEqual({key:JSON.stringify(["rear","1280x720",120]),cameraId:"rear",size:"1280x720",fps:120});
 profiles.splice(0,1);
 expect(highSpeedRecordingOptions(profiles)).toEqual([]);
 expect(selected.cameraId).toBe("rear");expect(selected.fps).toBe(120);
});

it("keeps a missing selected lens explicit and never opens a different lens by default",()=>{
 expect(retainNativeCameraSelection("",[{cameraId:"rear"},{cameraId:"front"}])).toBe("rear");
 expect(retainNativeCameraSelection("tele",[{cameraId:"rear"},{cameraId:"front"}])).toBe("tele");
 expect(retainNativeCameraSelection("tele",[])).toBe("tele");
 expect(retainNativeCameraSelection("tele",[{cameraId:"tele"}])).toBe("tele");
});
it("distinguishes logical-camera physical members from independently enumerated IDs",()=>{
 const logical={cameraId:"rear",physicalCameraIds:["wide","tele","wide","rear",""]};
 expect(declaredPhysicalCameraMembers(logical,[{cameraId:"rear"},{cameraId:"wide"}])).toEqual([
  {id:"wide",publicId:true},{id:"tele",publicId:false},
 ]);
 expect(declaredPhysicalCameraMembers(undefined,[])).toEqual([]);
});

it("revalidates the exact requested camera and mode after Android permission UI",()=>{
 const requested={camera:"rear",resolution:"1920x1080",fps:30};
 const profiles=[{...camera,cameraId:"rear"},{...camera,cameraId:"front"}];
 expect(nativeCaptureSelectionIsCurrent(requested,{...requested},profiles,true)).toBe(true);
 expect(nativeCaptureSelectionIsCurrent(requested,{...requested,camera:"front"},profiles,true)).toBe(false);
 expect(nativeCaptureSelectionIsCurrent(requested,{...requested,fps:25},profiles,true)).toBe(false);
 expect(nativeCaptureSelectionIsCurrent(requested,requested,[profiles[1]!],false)).toBe(false);
 expect(nativeCaptureSelectionIsCurrent(requested,requested,[profiles[0]!,profiles[0]!],false)).toBe(false);
 const changed=[{...profiles[0]!,fpsRanges:["15-24"]}];
 expect(nativeCaptureSelectionIsCurrent(requested,requested,changed,true)).toBe(false);
 expect(nativeCaptureSelectionIsCurrent(requested,requested,changed,false)).toBe(true);
});

it("counts public camera identifiers and physical members separately, without double-counting shared sensors",()=>{
 const rear={cameraId:"rear",physicalCameraIds:["wide","tele","wide","rear",""]};
 const wide={cameraId:"wide",physicalCameraIds:[]};
 const other={cameraId:"other",physicalCameraIds:["tele","ultra"]};
 const profiles=[rear,wide,other,{cameraId:"duplicate"},{cameraId:"duplicate"}];
 expect(cameraCatalogSummary(profiles)).toEqual({publicIdCount:4,unambiguousPublicCount:3,ambiguousPublicIdCount:1,logicalGroupsWithMembers:2,declaredPhysicalIdCount:3,separatelyListedPhysicalIdCount:1,physicalOnlyIdCount:2});
 expect(uniquePublicCameraProfiles(profiles)).toEqual([rear,wide,other]);
 expect(cameraCatalogSummary([]).publicIdCount).toBe(0);
});
it("never offers a high-speed mode from contradictory repeated public camera profiles",()=>{
 const profile={cameraId:"rear",highSpeed:[{size:"1280x720",fps:[120]}]};
 const other={cameraId:"front",highSpeed:[{size:"1280x720",fps:[240]}]};
 expect(highSpeedRecordingOptions([profile,{...profile,highSpeed:[]},other])).toEqual([{key:JSON.stringify(["front","1280x720",240]),cameraId:"front",size:"1280x720",fps:240}]);
});


it("rejects malformed OEM modes and intersects conflicting size timing without inventing a recordable mode",()=>{
 const profile={...camera,videoOutputSizes:[...camera.videoOutputSizes,{width:1280,height:720,theoreticalMaxFps:30}]};
 expect(nativeFpsCandidates(profile,"1280x720")).toEqual([24,25,30]);
 expect(nativeFpsCandidates({...profile,videoOutputSizes:[...profile.videoOutputSizes,{width:1280,height:720,theoreticalMaxFps:NaN}]},"1280x720")).toEqual([]);
 const corrupt={...camera,fpsRanges:[null,"broken","15-30"]} as unknown as typeof camera;
 expect(nativeFpsCandidates(corrupt,"1920x1080")).toEqual([24,25,30]);
 expect(nativeFpsCandidates({...camera,videoOutputSizes:null} as unknown as typeof camera,"1920x1080")).toEqual([]);
 expect(retainNativeCameraSelection("",[{cameraId:"rear"},{cameraId:"rear"},{cameraId:"front"}])).toBe("front");
 expect(retainNativeCameraSelection("",[{cameraId:"rear"},{cameraId:"rear"}])).toBe("");
 expect(retainNativeCameraSelection("rear",[{cameraId:"front"}])).toBe("rear");
});

it("does not mark a duplicated physical member ID as independently openable",()=>{
 const logical={cameraId:"rear",physicalCameraIds:["tele","wide"]};
 expect(declaredPhysicalCameraMembers(logical,[logical,{cameraId:"tele"},{cameraId:"tele"},{cameraId:"wide"}])).toEqual([{id:"tele",publicId:false},{id:"wide",publicId:true}]);
});


it("isolates corrupt native encoder and camera rows without authorizing another camera",()=>{
 const malformed=[null,{mime:12},{mime:"video/avc",declaredSizeRate:false}] as unknown as Parameters<typeof declaredAvcRecordingSupport>[0];
 expect(declaredAvcRecordingSupport(malformed)).toBe("unsupported");
 expect(declaredAvcRecordingSupport({} as unknown as Parameters<typeof declaredAvcRecordingSupport>[0])).toBe("unknown");
 const requested={camera:"rear",resolution:"1920x1080",fps:30};
 const profiles=[null,{...camera,cameraId:"rear"}] as unknown as Parameters<typeof nativeCaptureSelectionIsCurrent>[2];
 expect(nativeCaptureSelectionIsCurrent(requested,requested,profiles,false)).toBe(true);
 expect(nativeCaptureSelectionIsCurrent({...requested,camera:"missing"},{...requested,camera:"missing"},profiles,false)).toBe(false);
});

it("does not display invalid oversized physical identifiers as real discovered members",()=>{
 const long="x".repeat(513),logical={cameraId:"rear",physicalCameraIds:[long,"wide","rear",""]};
 expect(declaredPhysicalCameraMembers(logical,[logical,{cameraId:long},{cameraId:"wide"}])).toEqual([{id:"wide",publicId:true}]);
});

it("keeps small genuinely declared camera output sizes selectable without inventing modes",()=>{
 const low={sizes:["96x96","20x20"],fpsRanges:["15-30"],videoOutputSizes:[{width:96,height:96,theoreticalMaxFps:30},{width:20,height:20,theoreticalMaxFps:30}]};
 expect(validNativeSelection(low,"96x96",25)).toEqual({size:"96x96",fps:25,choices:[24,25,30]});
 expect(validNativeSelection({...low,sizes:["20x20"]},"20x20",30)).toEqual({size:"",fps:0,choices:[]});
});

it("uses the same supported dimensions for candidate discovery and recording revalidation",()=>{
 const p={cameraId:"rear",sizes:["20x20","9999x9999","96x96"],fpsRanges:["15-30"],videoOutputSizes:[{width:20,height:20},{width:9999,height:9999},{width:96,height:96}]};
 for(const resolution of ["20x20","9999x9999"]){const selection={camera:"rear",resolution,fps:30};expect(nativeFpsCandidates(p,resolution)).toEqual([]);expect(nativeCaptureSelectionIsCurrent(selection,selection,[p],true)).toBe(false);}
 expect(nativeFpsCandidates(p,"96x96")).toEqual([24,25,30]);
});

it("rejects noncanonical high-speed size aliases that could appear as duplicate physical modes",()=>{
 expect(declaredHighSpeedCandidates({highSpeed:[{size:"01280x720",fps:[120]},{size:"1280x0720",fps:[120]},{size:"1280x720",fps:[120]}]})).toEqual([{size:"1280x720",fps:120,evidence:"camera2-declared-only"}]);
});

it("does not advertise independently selectable physical members outside the bounded public catalog",()=>{
 const logical={cameraId:"rear",physicalCameraIds:["tele"]},profiles=[logical,...Array.from({length:63},(_,i)=>({cameraId:"camera-"+i})),{cameraId:"tele"}];
 expect(declaredPhysicalCameraMembers(logical,profiles)).toEqual([{id:"tele",publicId:false}]);
});

it("revalidates capture against the same bounded selectable public camera catalog",()=>{
 const p={...camera,cameraId:"tele"},profiles=[...Array.from({length:64},(_,i)=>({...p,cameraId:"camera-"+i})),p];
 const requested={camera:"tele",resolution:"1920x1080",fps:30};
 expect(nativeCaptureSelectionIsCurrent(requested,requested,profiles,false)).toBe(false);
 expect(nativeCaptureSelectionIsCurrent(requested,requested,[p,...profiles.slice(0,64)],false)).toBe(true);
});

it("accepts readonly physical declarations and filters malformed members before the bound",()=>{
 const members:readonly string[]=[...Array.from({length:70},()=>""),"wide","tele","wide"];
 const logical={cameraId:"rear",physicalCameraIds:members};
 expect(declaredPhysicalCameraMembers(logical,[logical,{cameraId:"wide"}])).toEqual([{id:"wide",publicId:true},{id:"tele",publicId:false}]);
 expect(cameraCatalogSummary([logical,{cameraId:"wide"}])).toMatchObject({logicalGroupsWithMembers:1,declaredPhysicalIdCount:2,separatelyListedPhysicalIdCount:1,physicalOnlyIdCount:1});
});

it("stops checking vendor output timing once sixty unique selectable sizes have been found",()=>{
 const sizes=Array.from({length:90},(_,i)=>(320+i*2)+"x240");
 const outputs=sizes.map((_,i)=>({width:320+i*2,height:240,theoreticalMaxFps:30}));
 let reads=0;
 const profile={sizes,fpsRanges:["24-30"],get videoOutputSizes(){reads++;return outputs;}};
 expect(nativeResolutionCandidates(profile)).toEqual(sizes.slice(0,60));
 // nativeFpsCandidates reads the output array twice per accepted size.
 expect(reads).toBe(120);
});

it("keeps declared sensor sizes visible but rejects unsupported native recorder starts",()=>{
 const p={cameraId:"rear",sizes:["96x96","2160x3840","1920x1080"],fpsRanges:["24-30"],videoOutputSizes:[{width:96,height:96},{width:2160,height:3840},{width:1920,height:1080}]};
 expect(nativeResolutionCandidates(p)).toEqual(p.sizes);
 for(const resolution of p.sizes){
  const selection={camera:"rear",resolution,fps:30};
  expect(nativeCaptureSelectionIsCurrent(selection,selection,[p],true)).toBe(resolution==="1920x1080");
  expect(nativeCaptureSelectionIsCurrent(selection,selection,[p],false)).toBe(true);
 }
 expect(nativeRecorderModeAllowed("3840x2160",60)).toBe(true);
 expect(nativeRecorderModeAllowed("3840x2160",120)).toBe(false);
});

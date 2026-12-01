import {describe,it,expect} from "vitest";
import {previewSensorObservation,previewSensorSampleFps,previewPhysicalObservation,currentPreviewPhysicalObservation,previewImageObservation,physicalPreviewCoverage} from "./preview-sensor-observation";
import type {StabilizationProbeResult} from "./stabilization-probe";
const proof:StabilizationProbeResult={cameraId:"rear",width:1280,height:720,fpsRequested:30,source:"camera2-capture-result",selected:"eis",state:"capture-result-confirmed",eisDeclared:true,oisDeclared:false,previewDeclared:false,recordedFileVerified:false,message:"",framesObserved:3,confirmations:3,captureResultEis:1,fpsRangeApplied:true,fpsRangeMin:15,fpsRangeMax:30,sensorObservation:{iso:200,exposureNs:10000000,focusDiopters:0,afState:2,aeState:2,awbState:2}};
describe("actual Camera2 preview sensor metadata",()=>{
 it("keeps measured valid values including infinity focus and filters extra fields",()=>{
  const s={...proof.sensorObservation,secret:"private",iso:200,focusDiopters:0};
  expect(previewSensorObservation({...proof,sensorObservation:s})).toEqual(proof.sensorObservation);
 });
 it("does not infer readings from a declaration or malformed result",()=>{
  expect(previewSensorObservation({...proof,fpsRangeApplied:false})).toBeUndefined();
  expect(previewSensorObservation({...proof,sensorObservation:{iso:NaN,exposureNs:-1,focusDiopters:Infinity,afState:9,aeState:99,awbState:-1}})).toBeUndefined();
 });
});

it("calculates sampled sensor FPS only from valid consecutive-frame timing",()=>{
 const timing={...proof,sensorObservation:{sensorIntervals:2,sensorSpanNs:66666667,frameDurationNs:33333333}};
 expect(previewSensorSampleFps(timing)).toBe(30);
 expect(previewSensorSampleFps({...timing,sensorObservation:{sensorIntervals:1,sensorSpanNs:33333333}})).toBeNull();
 expect(previewSensorSampleFps({...timing,sensorObservation:{sensorIntervals:2,sensorSpanNs:0}})).toBeNull();
 expect(previewSensorSampleFps({...timing,sensorObservation:{sensorIntervals:2,sensorSpanNs:1}})).toBeNull();
 expect(previewSensorSampleFps({...timing,fpsRangeApplied:false})).toBeNull();
});

it("allows observed sensor values when system stabilization is explicitly unavailable, not on metadata alone",()=>{
 const baseline:StabilizationProbeResult={...proof,selected:"none",state:"declared-unavailable",eisDeclared:false,oisDeclared:false,previewDeclared:false};
 expect(previewSensorObservation(baseline)).toEqual(proof.sensorObservation);
 expect(previewSensorObservation({...baseline,fpsRangeApplied:false})).toBeUndefined();
 expect(previewSensorObservation({...baseline,confirmations:0})).toBeUndefined();
});

it("keeps only exact real matching physical-member frame counts, including missing OEM results",()=>{
 const value={...proof,physicalObservation:{members:[{id:"wide",frames:2},{id:"tele",frames:1}],unknownFrames:0}};
 expect(previewPhysicalObservation(value)).toEqual(value.physicalObservation);
 expect(currentPreviewPhysicalObservation(value,["wide"])).toEqual({members:[{id:"wide",frames:2}],unknownFrames:1});
 expect(currentPreviewPhysicalObservation(value,[])).toBeUndefined();
 expect(previewPhysicalObservation({...value,physicalObservation:{members:[{id:"wide",frames:2}],unknownFrames:0}})).toBeUndefined();
 expect(previewPhysicalObservation({...value,physicalObservation:{members:[{id:"wide",frames:2},{id:"wide",frames:1}],unknownFrames:0}})).toBeUndefined();
 expect(previewPhysicalObservation({...value,physicalObservation:{members:[{id:"rear",frames:3}],unknownFrames:0}})).toBeUndefined();
 expect(previewPhysicalObservation({...value,fpsRangeApplied:false})).toBeUndefined();
 expect(previewPhysicalObservation({...value,physicalObservation:{members:[],unknownFrames:3}})).toEqual({members:[],unknownFrames:3});
});

it("distinguishes actual YUV image buffers from CaptureResult-only evidence",()=>{
 expect(previewImageObservation(proof)).toBeUndefined();
 expect(previewImageObservation({...proof,imageObservation:{received:4,matched:3}})).toEqual({received:4,matched:3});
 expect(previewImageObservation({...proof,imageObservation:{received:2,matched:0}})).toEqual({received:2,matched:0});
 for(const imageObservation of [{received:1,matched:2},{received:4,matched:4},{received:25,matched:1},{received:-1,matched:0}])
  expect(previewImageObservation({...proof,imageObservation})).toBeUndefined();
 expect(previewImageObservation({...proof,fpsRangeApplied:false,imageObservation:{received:3,matched:3}})).toBeUndefined();
});

it("counts distinct actual modes for each currently declared physical member, never another logical camera",()=>{
 const actual={...proof,physicalObservation:{members:[{id:"wide",frames:2},{id:"tele",frames:1}],unknownFrames:0}};
 expect(physicalPreviewCoverage("rear",["wide","tele","ultra","wide"],[actual,actual,{...actual,width:1920,height:1080},{...actual,cameraId:"front"},{...actual,width:640,height:480,fpsRangeApplied:false}])).toEqual([
  {id:"wide",observedModes:2},{id:"tele",observedModes:2},{id:"ultra",observedModes:0}
 ]);
 expect(physicalPreviewCoverage("rear",["ultra"],[actual])).toEqual([{id:"ultra",observedModes:0}]);
});

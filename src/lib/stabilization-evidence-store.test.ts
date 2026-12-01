import {afterEach,beforeEach,describe,expect,it,vi} from "vitest";
import {loadStabilizationEvidence,saveStabilizationEvidence,STABILIZATION_EVIDENCE_LIMIT} from "./stabilization-evidence-store";
import type {StabilizationProbeResult} from "./stabilization-probe";
const values=new Map<string,string>();
const proof:StabilizationProbeResult={cameraId:"rear",width:1280,height:720,fpsRequested:30,source:"camera2-capture-result",selected:"eis",state:"capture-result-confirmed",fpsRangeApplied:true,fpsRangeMin:15,fpsRangeMax:30,eisDeclared:true,previewDeclared:false,oisDeclared:false,framesObserved:5,confirmations:4,captureResultEis:1,recordedFileVerified:false,message:"PRIVATE"};
beforeEach(()=>{values.clear();vi.stubGlobal("localStorage",{getItem:(k:string)=>values.get(k)??null,setItem:(k:string,v:string)=>values.set(k,v)});});
afterEach(()=>vi.unstubAllGlobals());
describe("durable native stabilization evidence",()=>{
 it("keeps successful exact-mode evidence after reopening and rejects a later failed probe",()=>{
  expect(saveStabilizationEvidence(proof,100)).toBe(true);
  expect(saveStabilizationEvidence({...proof,state:"unknown"},200)).toBe(false);
  expect(loadStabilizationEvidence()).toHaveLength(1);
  expect(loadStabilizationEvidence()[0]).toMatchObject({cameraId:"rear",captureResultEis:1,recordedFileVerified:false});
  expect(JSON.stringify([...values.values()])).not.toContain("PRIVATE");
  expect(saveStabilizationEvidence({...proof,cameraId:"front"},300)).toBe(true);
  expect(loadStabilizationEvidence()).toHaveLength(2);
 });
 it("does not accept a claimed confirmation without three measured frames",()=>{
  expect(saveStabilizationEvidence({...proof,framesObserved:2},100)).toBe(false);
  expect(loadStabilizationEvidence()).toEqual([]);
 });
});

it("retains local active physical member evidence but rejects inconsistent observation payloads",()=>{
 const member={...proof,physicalObservation:{members:[{id:"wide",frames:3}],unknownFrames:1}};
 expect(saveStabilizationEvidence(member,100)).toBe(true);
 expect(loadStabilizationEvidence()[0]?.physicalObservation).toEqual(member.physicalObservation);
 const bad={...proof,cameraId:"front",physicalObservation:{members:[{id:"bad",frames:5}],unknownFrames:0}};
 expect(saveStabilizationEvidence(bad,200)).toBe(true);
 expect(loadStabilizationEvidence().find(x=>x.cameraId==="front")?.physicalObservation).toBeUndefined();
});

it("saves bounded actual image evidence separately from sensor metadata",()=>{
 expect(saveStabilizationEvidence({...proof,imageObservation:{received:5,matched:4}},100)).toBe(true);
 expect(loadStabilizationEvidence()[0]?.imageObservation).toEqual({received:5,matched:4});
 expect(saveStabilizationEvidence({...proof,cameraId:"front",imageObservation:{received:2,matched:4}},200)).toBe(true);
 expect(loadStabilizationEvidence().find(x=>x.cameraId==="front")?.imageObservation).toBeUndefined();
});

it("does not erase earlier matched image evidence after a weaker repeat probe",()=>{
 expect(saveStabilizationEvidence({...proof,imageObservation:{received:4,matched:3}},100)).toBe(true);
 expect(saveStabilizationEvidence({...proof,imageObservation:{received:4,matched:0}},200)).toBe(false);
 expect(loadStabilizationEvidence()[0]?.imageObservation).toEqual({received:4,matched:3});
});

it("keeps expanded multi-lens evidence beyond the old 64-row limit across reloads",()=>{
 for(let i=0;i<80;i++)expect(saveStabilizationEvidence({...proof,cameraId:"lens-"+i},100+i)).toBe(true);
 const restored=loadStabilizationEvidence();
 expect(restored).toHaveLength(80);
 expect(restored[0]?.cameraId).toBe("lens-0");
 expect(restored[79]?.cameraId).toBe("lens-79");
});

it("retains measured image evidence under expanded catalogue pressure before evicting weaker sensor-only rows",()=>{
 expect(saveStabilizationEvidence({...proof,cameraId:"strong",imageObservation:{received:5,matched:4}},1)).toBe(true);
 for(let i=0;i<STABILIZATION_EVIDENCE_LIMIT;i++)expect(saveStabilizationEvidence({...proof,cameraId:"lens-"+i},i+2)).toBe(true);
 const restored=loadStabilizationEvidence();
 expect(restored).toHaveLength(STABILIZATION_EVIDENCE_LIMIT);
 expect(restored.some(p=>p.cameraId==="strong"&&p.imageObservation?.matched===4)).toBe(true);
 expect(restored.some(p=>p.cameraId==="lens-0")).toBe(false);
});

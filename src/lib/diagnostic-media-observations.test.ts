import {afterEach,describe,expect,it,vi} from "vitest";
import {
 EDITOR_OBSERVATION_KEY,EXPORT_OBSERVATION_KEY,
 readDiagnosticEditorObservations,readDiagnosticExportObservations,consistentDiagnosticEditors,consistentDiagnosticExports,validExportObservation,diagnosticExportCandidate,recordDiagnosticExportSampling,recordDiagnosticDownloadVerification,sameDiagnosticExportFile,
 type DiagnosticEditorObservation,type DiagnosticExportObservation,
} from "./diagnostic-media-observations";
const editor=(overrides:Partial<DiagnosticEditorObservation>={}):DiagnosticEditorObservation=>({
 captureId:7,cameraId:"rear",width:1920,height:1080,fps:30,bytes:120000,
 decodedWidth:1920,decodedHeight:1080,durationSeconds:4,checkedAt:100,...overrides,
});
const exported=(overrides:Partial<DiagnosticExportObservation>={}):DiagnosticExportObservation=>({
 captureId:7,cameraId:"rear",width:1920,height:1080,fps:30,
 outputWidth:1280,outputHeight:720,outputBytes:64000,durationSeconds:2,checkedAt:110,...overrides,
});
function installStorage(rows:Record<string,unknown[]>){
 const values=new Map(Object.entries(rows).map(([key,value])=>[key,JSON.stringify(value)]));
 vi.stubGlobal("localStorage",{getItem:(key:string)=>values.get(key)??null,setItem:(key:string,value:string)=>values.set(key,value)});
}
afterEach(()=>vi.unstubAllGlobals());
describe("diagnostic observation history integrity",()=>{
 it("counts a repeated editor capture ID once and keeps its newest matching row",()=>{
  installStorage({[EDITOR_OBSERVATION_KEY]:[editor(),editor({checkedAt:120}),editor({captureId:8,checkedAt:130})]});
  expect(readDiagnosticEditorObservations()).toEqual([editor({checkedAt:120}),editor({captureId:8,checkedAt:130})]);
 });
 it("discards a capture ID reused for a different camera or mode",()=>{
  installStorage({[EDITOR_OBSERVATION_KEY]:[editor(),editor({checkedAt:120,cameraId:"front"}),editor({checkedAt:140})]});
  expect(readDiagnosticEditorObservations()).toEqual([]);
 });
 it("does not count duplicate exports as additional coverage",()=>{
  installStorage({[EXPORT_OBSERVATION_KEY]:[exported(),exported({checkedAt:130})]});
  expect(readDiagnosticExportObservations()).toEqual([exported({checkedAt:130})]);
 });
 it("selects the latest valid editor observation for a saved capture",()=>{
  installStorage({[EDITOR_OBSERVATION_KEY]:[editor({checkedAt:120}),editor({checkedAt:140,durationSeconds:null}),editor({checkedAt:130})]});
  expect(diagnosticExportCandidate(7)).toEqual(editor({checkedAt:130}));
  expect(diagnosticExportCandidate(999)).toBeNull();
 });
 it("rejects a conflicting capture even if the conflicting row is not exportable",()=>{
  installStorage({[EDITOR_OBSERVATION_KEY]:[editor(),editor({cameraId:"front",durationSeconds:12,checkedAt:130}),editor({checkedAt:140})]});
  expect(diagnosticExportCandidate(7)).toBeNull();
 });
 it("keeps the latest general observation while selecting a usable export observation",()=>{
  const usable=editor({checkedAt:120}),latest=editor({checkedAt:140,durationSeconds:null});
  installStorage({[EDITOR_OBSERVATION_KEY]:[usable,latest]});
  expect(readDiagnosticEditorObservations()).toEqual([latest]);
  expect(diagnosticExportCandidate(7)).toEqual(usable);
 });
 it("ignores malformed records and invalid capture IDs",()=>{
  installStorage({[EDITOR_OBSERVATION_KEY]:[null,{},editor({captureId:0}),editor({captureId:9}),editor({captureId:9,checkedAt:160})]});
  expect(readDiagnosticEditorObservations()).toEqual([editor({captureId:9,checkedAt:160})]);
 });
});

it("upgrades only the exact retained WebM and preserves its Downloads receipt",()=>{
 const original=exported({outputClipId:"native-diagnostic-export-7-110",downloadsVerifiedAt:120});
 installStorage({[EXPORT_OBSERVATION_KEY]:[original]});
 expect(recordDiagnosticExportSampling({...original,outputBytes:1})).toBeNull();
 expect(recordDiagnosticExportSampling({...original,checkedAt:111})).toBeNull();
 expect(recordDiagnosticExportSampling(original)).toEqual({...original,verifiedSeekFrames:2});
 expect(readDiagnosticExportObservations()).toEqual([{...original,verifiedSeekFrames:2}]);
});

it("rejects conflicting evidence for the same saved export even across a newer independent render",()=>{
 const first=exported({outputClipId:"native-diagnostic-export-7-110"});
 const second=exported({outputClipId:"native-diagnostic-export-7-130",checkedAt:130,outputBytes:65000});
 installStorage({[EXPORT_OBSERVATION_KEY]:[first,second]});
 expect(readDiagnosticExportObservations()).toEqual([first,second]);
 installStorage({[EXPORT_OBSERVATION_KEY]:[first,second,{...first,outputBytes:62000},exported({captureId:8,checkedAt:150})]});
 expect(readDiagnosticExportObservations()).toEqual([exported({captureId:8,checkedAt:150})]);
 installStorage({[EXPORT_OBSERVATION_KEY]:[first,{...first,verifiedSeekFrames:2,downloadsVerifiedAt:140}]});
 expect(readDiagnosticExportObservations()).toEqual([{...first,verifiedSeekFrames:2,downloadsVerifiedAt:140}]);
});

it("accepts display rotation of the exact MP4 but excludes unrelated decoded dimensions",()=>{
 const rotated=editor({decodedWidth:1080,decodedHeight:1920});
 installStorage({[EDITOR_OBSERVATION_KEY]:[rotated,editor({captureId:8,decodedWidth:640,decodedHeight:480})]});
 expect(readDiagnosticEditorObservations()).toEqual([rotated]);
 expect(diagnosticExportCandidate(8)).toBeNull();
});

it("binds full decode, sampling and Downloads proof to the same measured output duration",()=>{
 const original=exported({outputClipId:"native-diagnostic-export-7-110"});
 const changed={...original,durationSeconds:1.9};
 installStorage({[EXPORT_OBSERVATION_KEY]:[original]});
 expect(sameDiagnosticExportFile(original,changed)).toBe(false);
 expect(recordDiagnosticExportSampling(changed)).toBeNull();
 expect(recordDiagnosticDownloadVerification(changed,130)).toBe(false);
 expect(recordDiagnosticDownloadVerification(original,130)).toBe(true);
 installStorage({[EXPORT_OBSERVATION_KEY]:[original,changed,exported({captureId:8})]});
 expect(readDiagnosticExportObservations()).toEqual([exported({captureId:8})]);
});

it("rejects contradictory known source durations even behind unknown or intermediate archive rows",()=>{
 const original=editor(),unknown=editor({checkedAt:110,durationSeconds:null});
 const intermediate=editor({checkedAt:120,durationSeconds:4.2}),changed=editor({checkedAt:130,durationSeconds:4.4});
 const unrelated=editor({captureId:8,checkedAt:140});
 for(const rows of [[original,unknown,changed,unrelated],[original,intermediate,changed,unrelated],[changed,unknown,original,unrelated],[original,editor({durationSeconds:12}),unrelated]]){
  installStorage({[EDITOR_OBSERVATION_KEY]:rows});
  expect(readDiagnosticEditorObservations()).toEqual([unrelated]);
  expect(diagnosticExportCandidate(7)).toBeNull();
  expect(consistentDiagnosticEditors(rows)).toEqual([unrelated]);
 }
 const valid=[original,unknown,intermediate,unrelated];
 installStorage({[EDITOR_OBSERVATION_KEY]:valid});
 expect(diagnosticExportCandidate(7)).toEqual(intermediate);
 expect(consistentDiagnosticEditors(valid)).toEqual(valid);
});


it("offers an unknown-duration original only for explicit duration recovery, preferring an already usable observation",()=>{
 const unknown=editor({durationSeconds:null,checkedAt:140});
 installStorage({[EDITOR_OBSERVATION_KEY]:[unknown]});
 expect(diagnosticExportCandidate(7)).toBeNull();
 expect(diagnosticExportCandidate(7,true)).toEqual(unknown);
 expect(diagnosticExportCandidate(8,true)).toBeNull();
 const known=editor({checkedAt:120});
 installStorage({[EDITOR_OBSERVATION_KEY]:[known,unknown]});
 expect(diagnosticExportCandidate(7,true)).toEqual(known);
 installStorage({[EDITOR_OBSERVATION_KEY]:[editor({durationSeconds:12})]});
 expect(diagnosticExportCandidate(7,true)).toBeNull();
 installStorage({[EDITOR_OBSERVATION_KEY]:[unknown,editor({cameraId:"front"})]});
 expect(diagnosticExportCandidate(7,true)).toBeNull();
});


it("retains distinct output identities across sampling and Downloads updates without duplicating one file",()=>{
 const older=exported({outputClipId:"native-diagnostic-export-7-110"});
 const newer=exported({outputClipId:"native-diagnostic-export-7-130",checkedAt:130});
 installStorage({[EXPORT_OBSERVATION_KEY]:[older,newer,{...newer}]});
 expect(readDiagnosticExportObservations()).toEqual([older,newer]);
 const sampled=recordDiagnosticExportSampling(older);
 expect(sampled).toEqual({...older,verifiedSeekFrames:2});
 expect(recordDiagnosticDownloadVerification(older,150)).toBe(true);
 expect(readDiagnosticExportObservations()).toEqual([{...older,verifiedSeekFrames:2,downloadsVerifiedAt:150},newer]);
 expect(recordDiagnosticDownloadVerification({...newer,outputBytes:1},160)).toBe(false);
});


it("indexed export consistency preserves the previous bounded pairwise result",()=>{
 // Retain the old implementation as the oracle, including legacy rows,
 // duplicate files, changes to mutable evidence, conflicts and row order.
 const reference=(rows:readonly DiagnosticExportObservation[])=>{
  const valid=rows.slice(-64).filter(validExportObservation);
  return valid.filter(row=>!valid.some(other=>other.captureId===row.captureId&&(
   row.cameraId!==other.cameraId||row.width!==other.width||row.height!==other.height||row.fps!==other.fps||
   (!!other.outputClipId&&valid.some(copy=>copy.captureId===other.captureId&&copy.outputClipId===other.outputClipId&&!sameDiagnosticExportFile(other,copy)))
  )));
 };
 const a=exported({outputClipId:"native-diagnostic-export-7-110"});
 const b=exported({captureId:8,outputClipId:"native-diagnostic-export-8-110"});
 const cases=[
  [a,{...a,verifiedSeekFrames:2,downloadsVerifiedAt:130},b],
  [a,{...a,outputBytes:64001},b],
  [a,{...a,durationSeconds:null},b],
  [a,exported({cameraId:"front"}),b],
  [exported(),a,{...a,outputClipId:"native-diagnostic-export-7-130",checkedAt:130},b],
  [a,{...a,outputBytes:64001},...Array.from({length:64},()=>b)],
 ];
 for(const rows of cases){
  expect(consistentDiagnosticExports(rows)).toEqual(reference(rows));
  expect(consistentDiagnosticExports([...rows].reverse())).toEqual(reference([...rows].reverse()));
 }
 let seed=0x12345678;
 const random=(n:number)=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed%n;};
 for(let iteration=0;iteration<120;iteration++){
  const rows=Array.from({length:random(90)},()=>{
   const captureId=7+random(9),file=100+random(5);
   return exported({captureId,cameraId:random(8)===0?"front":"rear",
    outputClipId:random(5)===0?undefined:"native-diagnostic-export-"+captureId+"-"+file,
    checkedAt:file,outputBytes:64000+random(2),durationSeconds:random(6)===0?null:2,
    verifiedSeekFrames:random(3)});
  });
  expect(consistentDiagnosticExports(rows)).toEqual(reference(rows));
 }
});

import {afterEach,it,expect,vi} from "vitest";
import {emptyPreviewAttempts,readPreviewAttempts,savePreviewAttempts,recordPreviewAttempt,previewEvidencePage} from "./preview-trial-history";
import {stabilizationTrialKey,prioritizePreviewTrials} from "./stabilization-trial-plan";
import type {StabilizationProbeResult} from "./stabilization-probe";
afterEach(()=>vi.unstubAllGlobals());
it("retains scheduling attempts across screen recreation separately from image evidence",()=>{
 let raw="";
 vi.stubGlobal("localStorage",{getItem:()=>raw,setItem:(_:string,v:string)=>{raw=v;}});
 const a={cameraId:"rear",width:1280,height:720,fps:30},b={...a,cameraId:"front"};
 const history=emptyPreviewAttempts();
 recordPreviewAttempt(history,a,false);recordPreviewAttempt(history,b,true);
 savePreviewAttempts(history);
 const restored=readPreviewAttempts();
 expect(restored.sensor.get(stabilizationTrialKey(a))).toBe(1);
 expect(restored.image.get(stabilizationTrialKey(a))).toBeUndefined();
 expect(prioritizePreviewTrials([a,b],restored.sensor)).toEqual([b,a]);
 expect(prioritizePreviewTrials([a,b],restored.image)).toEqual([a,b]);
 expect(raw).not.toContain("capture-result-confirmed");
 savePreviewAttempts(emptyPreviewAttempts());expect(readPreviewAttempts().sensor.size).toBe(0);
});
it("paginates every retained observation and clamps stale pages after catalogue changes",()=>{
 const all=Array.from({length:14},(_,i)=>({cameraId:String(i)} as StabilizationProbeResult));
 const first=previewEvidencePage(all,0),second=previewEvidencePage(all,1),last=previewEvidencePage(all,99);
 expect(first.rows.map(r=>r.cameraId)).toEqual(["13","12","11","10","9","8"]);
 expect(last.page).toBe(2);expect(last.pages).toBe(3);
 expect([...first.rows,...second.rows,...last.rows]).toEqual([...all].reverse());
 expect(previewEvidencePage([],9)).toEqual({page:0,pages:1,rows:[]});
 expect(all[0]?.cameraId).toBe("0");
});

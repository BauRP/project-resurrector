import {afterEach,it,expect,vi} from "vitest";
import {readPreviewSelection,savePreviewSelection,previewSelectionMissing,sanitizePreviewSelection} from "./preview-trial-selection";
import {stabilizationTrialKey} from "./stabilization-trial-plan";
afterEach(()=>vi.unstubAllGlobals());
it("restores exact local camera and mode choices without persisting execution",()=>{
 let raw="";
 vi.stubGlobal("localStorage",{getItem:()=>raw,setItem:(_:string,v:string)=>{raw=v;}});
 const mode={cameraId:"rear",width:1280,height:720,fps:30};
 const selection={cameraId:"rear",modeKey:stabilizationTrialKey(mode)};
 savePreviewSelection({...selection,recording:true} as typeof selection);
 expect(readPreviewSelection()).toEqual(selection);expect(raw).not.toContain("recording");
 expect(previewSelectionMissing(selection,["rear"],[mode])).toBe(false);
 expect(previewSelectionMissing(selection,["front"],[mode])).toBe(true);
 expect(previewSelectionMissing(selection,["rear"],[{...mode,fps:60}])).toBe(true);
});
it("never substitutes a different lens or widens a malformed exact mode",()=>{
 const bad=sanitizePreviewSelection({cameraId:"rear",modeKey:'["front",1280,720,30]'});
 expect(bad).toEqual({cameraId:"rear",modeKey:"invalid"});
 expect(previewSelectionMissing(bad,["rear"],[])).toBe(true);
 expect(previewSelectionMissing({cameraId:"",modeKey:""},[],[])).toBe(false);
});

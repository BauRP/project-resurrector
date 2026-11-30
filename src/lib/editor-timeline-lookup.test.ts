import {describe,expect,it} from "vitest";
import {readFileSync} from "node:fs";
import {selectedVideoItemId,detachedAudioMediaIds,transitionAfterSelected,timelineKeyboardTime} from "./editor-timeline-lookup";
describe("large timeline lookups preserve selection, audio and playback",()=>{
 const video=(id:string,mediaId=id)=>({id,mediaId,kind:"video" as const});
 const audio=(id:string,mediaId=id)=>({id,mediaId,kind:"audio" as const});
 it("selecting sound or empty space never suppresses visible video",()=>{
   const items=[video("v1"),video("v2"),audio("a1","v1")];
   expect(selectedVideoItemId(items,null)).toBeNull();
   expect(selectedVideoItemId(items,"a1")).toBeNull();
   expect(selectedVideoItemId(items,"v1")).toBe("v1");
   expect(selectedVideoItemId(items,"unknown")).toBeNull();
 });
 it("detached sound mutes only its source video's embedded audio",()=>{
   const items=[video("v1"),video("v2"),audio("a1","v1")];
   const detached=detachedAudioMediaIds(items);
   expect(detached.has("v1")).toBe(true);
   expect(detached.has("v2")).toBe(false);
   expect(detached.size).toBe(1);
 });
 it("keeps lookup cost linear for 2000 timeline clips rather than nested scans",()=>{
   const items=Array.from({length:2000},(_,i)=>i%3===0?
      audio("a"+i,"v"+(i-1)):video("v"+i));
   expect(selectedVideoItemId(items,"v1999")).toBe("v1999");
   const detached=detachedAudioMediaIds(items);
   expect(detached.size).toBeGreaterThan(100);
   const editor=readFileSync("src/components/multicam/EditorPro.tsx","utf8");
   expect(editor).toContain("const selectedVideoId = useMemo(");
   expect(editor).toContain("const detachedAudioIds = useMemo(");
   expect(editor).toContain("!detachedAudioIds.has(i.mediaId)");
   expect(editor).not.toContain("!items.some((a) => a.kind === \"audio\"");
   expect(editor).not.toContain("!items.some(x=>x.id === selected");
 });
});

it("targets only the next adjoining video on the chosen lane",()=>{
 const a={id:"a",mediaId:"a",kind:"video" as const,track:1,start:0,in:0,out:4,speed:2};
 const b={...a,id:"b",start:2}; const c={...b,id:"c",track:2};
 expect(transitionAfterSelected([b,c,a],"a")).toEqual([a,b]);
 expect(transitionAfterSelected([a,c],"a")).toBeNull();
 expect(transitionAfterSelected([a,{...b,start:2.5}],"a")).toBeNull();
 expect(transitionAfterSelected([a,b,{...b,id:"overlap",start:2.1}],"a")).toBeNull();
 expect(transitionAfterSelected([a,b],"b")).toBeNull();
 expect(transitionAfterSelected([a,a,b],"a")).toBeNull();
});
it("keyboard seeking stays within the actual timeline and ignores unrelated keys",()=>{
 expect(timelineKeyboardTime("ArrowRight",2,5,.04)).toBeCloseTo(2.04);
 expect(timelineKeyboardTime("ArrowLeft",0,5,.04)).toBe(0);
 expect(timelineKeyboardTime("Home",2,5,.04)).toBe(0);
 expect(timelineKeyboardTime("End",2,5,.04)).toBe(5);
 expect(timelineKeyboardTime("PageUp",4.5,5,.04)).toBe(5);
 expect(timelineKeyboardTime("Delete",2,5,.04)).toBeNull();
});

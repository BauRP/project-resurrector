import {describe,expect,it,vi} from "vitest";
import {readFileSync} from "node:fs";
import {sanitizeEditorProject,saveEditorProject,loadEditorProject,queueEditorProjectSave,flushQueuedEditorProject} from "./editor-project-recovery";
const item={id:"one",mediaId:"stored-video",kind:"video",track:1,start:0,in:0,out:10,
 speed:1,reverse:false,scale:100,posX:0,opacity:100,look:"Без цвета"};
describe("fold-safe editor project persistence",()=>{
 it("restores Lovable track counts even if the extra lanes are empty",()=>{
   const p=sanitizeEditorProject({items:[item],overlays:[],transitions:[],
     hidden:{},muted:{},vTracks:4,aTracks:3});
   expect(p.vTracks).toBe(4);
   expect(p.aTracks).toBe(3);
   expect(sanitizeEditorProject({items:[{...item,track:5}],vTracks:1}).vTracks).toBe(5);
 });
 it("loads site legacy projects without overwriting original media or metadata",()=>{
   const map=new Map<string,string>();
   map.set("multicam-pov-project-layout",JSON.stringify({items:[item],overlays:[],
     transitions:[],hidden:{},muted:{},vTracks:3,aTracks:2}));
   vi.stubGlobal("localStorage",{getItem:(key:string)=>map.get(key)??null,setItem:(key:string,v:string)=>map.set(key,v)});
   try {
     const p=loadEditorProject();
     expect(p.items).toHaveLength(1);
     expect(p.vTracks).toBe(3);
     expect(p.aTracks).toBe(2);
     expect(map.get("multicam-pov-project-layout")).toBeTruthy();
   } finally {vi.unstubAllGlobals();}
 });
 it("preserves clip layout without storing media blobs or recorder state",()=>{
  const state=sanitizeEditorProject({items:[item],overlays:[],transitions:[],
    hidden:{v1:true},muted:{a1:false},recording:true,cameraId:"private"});
  expect(state.items).toHaveLength(1);
  expect(state.hidden["v1"]).toBe(true);
  expect(JSON.stringify(state)).not.toContain("recording");
  expect(JSON.stringify(state)).not.toContain("cameraId");
 });
 it("rejects invalid or malformed imported timeline entries",()=>{
  const p=sanitizeEditorProject({items:[{...item,out:0},item],overlays:[],
    transitions:[],muted:{weird:true,a1:true},hidden:{"__proto__":true}});
  expect(p.items).toHaveLength(1);
  expect(p.muted).toEqual({a1:true});
 });
 it("parses saved editor metadata only once per mount",()=>{
  const code=readFileSync("src/components/multicam/EditorPro.tsx","utf8");
  expect(code).toContain("const [initialEditorProject] = useState(() => loadEditorProject())");
  expect(code.match(/loadEditorProject\(\)/g)).toHaveLength(1);
  for(const field of ["items","overlays","transitions","hidden","muted"]) {
    expect(code).toContain("initialEditorProject."+field);
  }
 });
 it("does not synchronously serialize project state on every editor change",()=>{
  const code=readFileSync("src/components/multicam/EditorPro.tsx","utf8");
  expect(code).toContain("projectWriteTimer.current = window.setTimeout(flushEditorProject, 400)");
  expect(code).toContain("projectDirty.current = true");
  expect(code).toContain("window.addEventListener(\"pagehide\", flushEditorProject)");
  expect(code).toContain("flushEditorProject();");
  expect(code).not.toContain("document.removeEventListener(\"visibilitychange\",onHidden);flush();");
 });
 it("keeps an unmounted editor snapshot available without blocking the tab transition",()=>{
  vi.useFakeTimers();
  const map=new Map<string,string>();
  const setItem=vi.fn((k:string,v:string)=>{map.set(k,v);});
  vi.stubGlobal("localStorage",{getItem:(k:string)=>map.get(k)??null,setItem});
  try{
   queueEditorProjectSave({items:[item],overlays:[],transitions:[],hidden:{v1:true},muted:{}});
   expect(setItem).not.toHaveBeenCalled();
   expect(loadEditorProject().items).toHaveLength(1);
   expect(loadEditorProject().hidden["v1"]).toBe(true);
   vi.runAllTimers();
   expect(setItem).toHaveBeenCalledOnce();
   expect(JSON.parse(map.get("multicam-editor-project-v1")??"{}").items).toHaveLength(1);
  }finally{flushQueuedEditorProject();vi.unstubAllGlobals();vi.useRealTimers();}
 });
 it("retains the newest pending editor snapshot during rapid tab handoffs",()=>{
  vi.useFakeTimers();
  const map=new Map<string,string>();
  const setItem=vi.fn((k:string,v:string)=>{map.set(k,v);});
  vi.stubGlobal("localStorage",{getItem:(k:string)=>map.get(k)??null,setItem});
  try{
   queueEditorProjectSave({items:[item],overlays:[],transitions:[],hidden:{},muted:{}});
   queueEditorProjectSave({items:[{...item,id:"latest"}],overlays:[],transitions:[],hidden:{},muted:{}});
   expect(loadEditorProject().items[0]?.["id"]).toBe("latest");
   expect(setItem).not.toHaveBeenCalled();
   window.dispatchEvent(new Event("pagehide"));
   expect(JSON.parse(map.get("multicam-editor-project-v1")??"{}").items[0].id).toBe("latest");
   expect(setItem).toHaveBeenCalledOnce();
  }finally{flushQueuedEditorProject();vi.unstubAllGlobals();vi.useRealTimers();}
 });
 it("survives local-only save/load with a simulated WebView",()=>{
  const map=new Map<string,string>();
  vi.stubGlobal("localStorage",{getItem:(k:string)=>map.get(k)??null,setItem:(k:string,v:string)=>{map.set(k,v);}});
  try{
   expect(saveEditorProject({items:[item],overlays:[],transitions:[],hidden:{},muted:{}})).toBe(true);
   expect(loadEditorProject().items).toHaveLength(1);
  }finally{vi.unstubAllGlobals();}
 });
});

// Snapshot persistence remains behind at least one renderer frame. This is
// important even after the editor has unmounted during navigation.


describe("restore selected timeline clip across fold and tablet Activity recreation",()=>{
 it("restores only a unique surviving item and never guesses a replacement",()=>{
  const items=[item,{...item,id:"second"}];
  expect(sanitizeEditorProject({items,selectedItemId:"second"}).selectedItemId).toBe("second");
  expect(sanitizeEditorProject({items:[item],selectedItemId:"second"}).selectedItemId).toBeUndefined();
  expect(sanitizeEditorProject({items:[item,item],selectedItemId:"one"}).selectedItemId).toBeUndefined();
  expect(sanitizeEditorProject({items,selectedItemId:null}).selectedItemId).toBeUndefined();
  expect(sanitizeEditorProject({items,selectedItemId:"x".repeat(129)}).selectedItemId).toBeUndefined();
 });
 it("retains selection through queued remount and disk restore, then honors explicit deselection",()=>{
  vi.useFakeTimers();
  const map=new Map<string,string>();
  vi.stubGlobal("localStorage",{getItem:(k:string)=>map.get(k)??null,setItem:(k:string,v:string)=>map.set(k,v)});
  try{
   const project={items:[item,{...item,id:"second"}],overlays:[],transitions:[],hidden:{},muted:{}};
   queueEditorProjectSave({...project,selectedItemId:"second"});
   expect(loadEditorProject().selectedItemId).toBe("second");
   expect(map.size).toBe(0);
   expect(flushQueuedEditorProject()).toBe(true);
   expect(loadEditorProject().selectedItemId).toBe("second");
   queueEditorProjectSave({...project,selectedItemId:null});
   expect(loadEditorProject().selectedItemId).toBeUndefined();
   expect(flushQueuedEditorProject()).toBe(true);
   expect(loadEditorProject().selectedItemId).toBeUndefined();
   const code=readFileSync("src/components/multicam/EditorPro.tsx","utf8");
   expect(code).toContain("initialEditorProject.selectedItemId ?? null");
   expect(code).toContain("selectedItemId:selected");
  }finally{flushQueuedEditorProject();vi.unstubAllGlobals();vi.useRealTimers();}
 });
});

it("a newer successful direct save supersedes an older queued remount snapshot",()=>{
 vi.useFakeTimers();
 const map=new Map<string,string>();
 vi.stubGlobal("localStorage",{getItem:(k:string)=>map.get(k)??null,setItem:(k:string,v:string)=>{map.set(k,v);}});
 try{
  const project={items:[item],overlays:[],transitions:[],hidden:{},muted:{}};
  queueEditorProjectSave({...project,selectedItemId:"one"});
  expect(saveEditorProject({...project,items:[{...item,id:"new"}],selectedItemId:"new"})).toBe(true);
  expect(loadEditorProject().selectedItemId).toBe("new");
  vi.runAllTimers();
  expect(flushQueuedEditorProject()).toBe(true);
  expect(loadEditorProject().items[0]?.["id"]).toBe("new");
 }finally{flushQueuedEditorProject();vi.unstubAllGlobals();vi.useRealTimers();}
});

it("restores bounded manual timeline scale and the last editor tool panel with the project",()=>{
 vi.useFakeTimers();
 const map=new Map<string,string>();
 vi.stubGlobal("localStorage",{getItem:(k:string)=>map.get(k)??null,setItem:(k:string,v:string)=>{map.set(k,v);}});
 try{
  const project={items:[item],overlays:[],transitions:[],hidden:{},muted:{},timelineZoom:32,editorPanel:"color"};
  queueEditorProjectSave(project);
  expect(loadEditorProject()).toMatchObject({timelineZoom:32,editorPanel:"color"});
  expect(flushQueuedEditorProject()).toBe(true);
  expect(loadEditorProject()).toMatchObject({timelineZoom:32,editorPanel:"color"});
  expect(sanitizeEditorProject({...project,timelineZoom:Infinity,editorPanel:"unknown"}).timelineZoom).toBeUndefined();
  expect(sanitizeEditorProject({...project,timelineZoom:601,editorPanel:"unknown"}).editorPanel).toBeUndefined();
  expect(saveEditorProject({...project,timelineZoom:null,editorPanel:null})).toBe(true);
  expect(loadEditorProject().timelineZoom).toBeUndefined();
  expect(loadEditorProject().editorPanel).toBeUndefined();
 }finally{flushQueuedEditorProject();vi.unstubAllGlobals();vi.useRealTimers();}
});

it("restores exact selected transition and title across fold recreation without selecting deleted or ambiguous entries",()=>{
 const transition={id:"t",aId:"one",bId:"two",track:1,type:"fade",dur:.5};
 const overlay={id:"o",text:"Title",x:50,y:50,size:24,start:0,end:2};
 const project={items:[item,{...item,id:"two",start:10}],transitions:[transition],overlays:[overlay],hidden:{},muted:{},selectedTransitionId:"t",selectedOverlayId:"o"};
 expect(sanitizeEditorProject(project)).toMatchObject({selectedTransitionId:"t",selectedOverlayId:"o"});
 expect(sanitizeEditorProject({...project,transitions:[transition,transition]}).selectedTransitionId).toBeUndefined();
 expect(sanitizeEditorProject({...project,overlays:[]}).selectedOverlayId).toBeUndefined();
 expect(sanitizeEditorProject({...project,selectedItemId:"one"}).selectedTransitionId).toBeUndefined();
});

it("restores monitor and timeline pin preferences without storing actual display or recording geometry",()=>{
 const project={items:[item],overlays:[],transitions:[],muted:{},hidden:{},pinMonitor:true,pinTimeline:false,recording:true,foldHeight:90};
 expect(sanitizeEditorProject(project)).toMatchObject({pinMonitor:true,pinTimeline:false});
 expect(sanitizeEditorProject({...project,pinMonitor:"true"}).pinMonitor).toBeUndefined();
 expect(JSON.stringify(sanitizeEditorProject(project))).not.toContain("foldHeight");
 const code=readFileSync("src/components/multicam/EditorPro.tsx","utf8");
 expect(code).toContain("pinMonitor:pinMon,pinTimeline:pinTl");
 expect(code).toContain("initialEditorProject.pinMonitor??false");
});

it("preserves an unapplied crop and transition category on remount without changing the committed crop",()=>{
 const video={...item,crop:{x:0,y:0,w:100,h:100}};
 const draft={itemId:"one",x:15,y:20,w:70,h:60};
 const project={items:[video],overlays:[],transitions:[],hidden:{},muted:{},cropDraft:draft,transitionCategory:"motion"};
 expect(sanitizeEditorProject(project)).toMatchObject({cropDraft:draft,transitionCategory:"motion",items:[video]});
 for(const invalid of [{...draft,w:90},{...draft,x:NaN},{...draft,itemId:"missing"},{...draft,h:0}]){
  expect(sanitizeEditorProject({...project,cropDraft:invalid}).cropDraft).toBeUndefined();
 }
 expect(sanitizeEditorProject({...project,items:[video,video]}).cropDraft).toBeUndefined();
 expect(sanitizeEditorProject({...project,items:[{...video,kind:"audio"}]}).cropDraft).toBeUndefined();
 expect(sanitizeEditorProject({...project,cropDraft:null,transitionCategory:"unknown"}).cropDraft).toBeUndefined();
});

it("retains the newest unsaved project in memory after storage fails and retries without replacing original media",()=>{
 const map=new Map<string,string>();
 let fail=false;
 vi.stubGlobal("localStorage",{getItem:(k:string)=>map.get(k)??null,setItem:(k:string,v:string)=>{if(fail)throw Error("quota");map.set(k,v);}});
 try{
  const project={items:[item],overlays:[],transitions:[],hidden:{},muted:{}};
  expect(saveEditorProject(project)).toBe(true);
  fail=true;
  const newer={...project,items:[{...item,id:"new"}],cropDraft:{itemId:"new",x:10,y:10,w:80,h:80}};
  expect(saveEditorProject(newer)).toBe(false);
  expect(loadEditorProject().items[0]?.["id"]).toBe("new");
  expect(loadEditorProject().cropDraft).toEqual(newer.cropDraft);
  expect(JSON.parse(map.get("multicam-editor-project-v1")??"{}").items[0].id).toBe("one");
  fail=false;
  expect(flushQueuedEditorProject()).toBe(true);
  expect(JSON.parse(map.get("multicam-editor-project-v1")??"{}").items[0].id).toBe("new");
 }finally{fail=false;flushQueuedEditorProject();vi.unstubAllGlobals();}
});

it("keeps valid committed crop metadata and excludes non-renderable recovered crop geometry",()=>{
 const project={items:[{...item,crop:{x:20,y:10,w:60,h:80}}]};
 expect(sanitizeEditorProject(project).items[0]?.["crop"]).toEqual({x:20,y:10,w:60,h:80});
 for(const crop of [{x:0,y:0,w:0,h:10},{x:90,y:0,w:20,h:10},{x:0,y:0,w:NaN,h:20},{x:0,y:0,w:20}]){
  const restored=sanitizeEditorProject({items:[{...item,crop}]}).items[0];
  expect(restored?.["id"]).toBe("one");
  expect(restored?.["crop"]).toBeUndefined();
 }
});

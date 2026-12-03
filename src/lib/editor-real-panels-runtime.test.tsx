import {afterEach,beforeEach,describe,expect,it,vi} from "vitest";
import {cleanup,fireEvent,render,screen,waitFor} from "@testing-library/react";
import {MulticamStoreProvider} from "@/lib/multicam-store";
import {EditorPro} from "@/components/multicam/EditorPro";
import {SettingsTab} from "@/components/multicam/SettingsTab";
import {loadEditorProject,saveEditorProject,flushQueuedEditorProject} from "./editor-project-recovery";

beforeEach(()=>vi.stubGlobal("ResizeObserver",class {
 observe(){} unobserve(){} disconnect(){}
}));
afterEach(()=>{cleanup();localStorage.clear();vi.unstubAllGlobals();});
describe("real transition and audio panels remain responsive without recorded clips",()=>{
 it("mounts actual editor, switches transition/audio panels repeatedly",async()=>{
   localStorage.clear();
   const ui=render(<MulticamStoreProvider><EditorPro audio={<button type="button">Звуковой инструмент работает</button>} /></MulticamStoreProvider>);
   const tr=screen.getByRole("tab",{name:"Переходы"});
   const audio=screen.getByRole("tab",{name:"Звук"});
   for(let i=0;i<6;i++){
     fireEvent.click(tr);
     await waitFor(()=>expect(screen.getByText(/Перетащите переход на стык/)).toBeInTheDocument());
     expect(tr).toHaveAttribute("aria-selected","true");
     expect(screen.getByRole("tabpanel",{name:"Переходы"})).toHaveAttribute("id",tr.getAttribute("aria-controls"));
     fireEvent.click(audio);
     await waitFor(()=>expect(screen.getByRole("button",{name:"Звуковой инструмент работает"})).toBeInTheDocument());
     expect(audio).toHaveAttribute("aria-selected","true");
     expect(screen.getByRole("tabpanel",{name:"Звук"})).toHaveAttribute("id",audio.getAttribute("aria-controls"));
   }
   ui.unmount();
 },20000);
});

it("restores the same accessible crop draft after editor recreation and commits only on Apply",async()=>{
 const item={id:"crop-video",mediaId:"stored-video",kind:"video",track:1,start:0,in:0,out:10,speed:1,reverse:false,scale:100,posX:0,opacity:100,look:"Без цвета"};
 const project={items:[item],overlays:[],transitions:[],hidden:{},muted:{},selectedItemId:item.id,cropDraft:{itemId:item.id,x:10,y:15,w:80,h:70}};
 expect(saveEditorProject(project)).toBe(true);
 const mount=()=>render(<MulticamStoreProvider><EditorPro audio={<button type="button">Звук</button>} /></MulticamStoreProvider>);
 const first=mount();
 const width=screen.getByRole("slider",{name:"Ширина обрезки"});
 expect(width).toHaveValue("80");
 fireEvent.change(width,{target:{value:"60"}});
 expect(width).toHaveValue("60");
 window.dispatchEvent(new Event("pagehide"));
 expect(loadEditorProject().cropDraft?.w).toBe(60);
 expect(loadEditorProject().items[0]?.["crop"]).toBeUndefined();
 first.unmount();flushQueuedEditorProject();
 const second=mount();
 expect(screen.getByRole("slider",{name:"Ширина обрезки"})).toHaveValue("60");
 fireEvent.click(screen.getByRole("button",{name:"Применить обрезку"}));
 window.dispatchEvent(new Event("pagehide"));
 expect(loadEditorProject().cropDraft).toBeUndefined();
 expect(loadEditorProject().items[0]?.["crop"]).toEqual({x:10,y:15,w:60,h:70});
 second.unmount();flushQueuedEditorProject();
},20000);

it("moves editor tool focus and selection with arrows, Home and End",()=>{
 const view=render(<MulticamStoreProvider><EditorPro audio={<button type="button">Звук</button>} /></MulticamStoreProvider>);
 const tr=screen.getByRole("tab",{name:"Переходы"}),audio=screen.getByRole("tab",{name:"Звук"}),color=screen.getByRole("tab",{name:"Цвет"});
 tr.focus();fireEvent.keyDown(tr,{key:"End"});
 expect(audio).toHaveAttribute("aria-selected","true");expect(document.activeElement).toBe(audio);
 fireEvent.keyDown(audio,{key:"ArrowLeft"});expect(color).toHaveAttribute("aria-selected","true");expect(document.activeElement).toBe(color);
 fireEvent.keyDown(color,{key:"Home"});expect(tr).toHaveAttribute("aria-selected","true");expect(document.activeElement).toBe(tr);
 view.unmount();
});

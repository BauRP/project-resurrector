import {afterEach,describe,expect,it,vi} from "vitest";
import {activateAccessibleDialog} from "./accessible-dialog";
let teardown:(()=>void)|undefined;
afterEach(()=>{teardown?.();teardown=undefined;document.body.replaceChildren();});
function example(){
 const trigger=document.createElement("button");trigger.textContent="open";
 const dialog=document.createElement("div");dialog.tabIndex=-1;
 for(const name of ["close","option","save"]){const b=document.createElement("button");b.textContent=name;dialog.append(b);}
 document.body.append(trigger,dialog);
 trigger.focus();
 // jsdom has no layout: expose measured rectangles for keyboard focusables.
 for(const child of Array.from(dialog.children))
   Object.defineProperty(child,"getClientRects",{value:()=>[{width:20,height:20}]});
 return {trigger,dialog,items:Array.from(dialog.querySelectorAll("button"))};
}
function key(k:string,shiftKey=false){
 const e=new KeyboardEvent("keydown",{key:k,shiftKey,bubbles:true,cancelable:true});
 document.dispatchEvent(e);return e;
}
describe("fold/keyboard/dialog accessibility",()=>{
 it("opens into a dialog and returns to the opener when it closes",()=>{
  const {trigger,dialog,items}=example();
  teardown=activateAccessibleDialog(dialog,()=>{});
  expect(document.activeElement).toBe(items[0]);
  teardown();teardown=undefined;
  expect(document.activeElement).toBe(trigger);
 });
 it("contains Tab and Shift+Tab without leaving the measured pane dialog",()=>{
  const {dialog,items}=example();
  teardown=activateAccessibleDialog(dialog,()=>{});
  items[2]!.focus();expect(key("Tab").defaultPrevented).toBe(true);
  expect(document.activeElement).toBe(items[0]);
  items[0]!.focus();expect(key("Tab",true).defaultPrevented).toBe(true);
  expect(document.activeElement).toBe(items[2]);
 });
 it("Escape calls close and detaches the keyboard handler on teardown",()=>{
  const {dialog}=example(),close=vi.fn();
  teardown=activateAccessibleDialog(dialog,close);
  expect(key("Escape").defaultPrevented).toBe(true);
  expect(close).toHaveBeenCalledOnce();
  teardown();teardown=undefined;
  key("Escape");expect(close).toHaveBeenCalledOnce();
 });
 it("ignores disabled controls and still keeps focus within available actions",()=>{
  const {dialog,items}=example();
  items[0]!.disabled=true;
  teardown=activateAccessibleDialog(dialog,()=>{});
  expect(document.activeElement).toBe(items[1]);
 });
});

it("excludes controls hidden by their ancestor or disabled fieldset",()=>{
 const {dialog,items}=example();
 const hidden=document.createElement("div");hidden.setAttribute("aria-hidden","true");
 hidden.append(items[0]!);dialog.prepend(hidden);
 const fieldset=document.createElement("fieldset");fieldset.disabled=true;fieldset.append(items[1]!);dialog.append(fieldset);
 teardown=activateAccessibleDialog(dialog,()=>{});
 expect(document.activeElement).toBe(items[2]);
 expect(key("Tab").defaultPrevented).toBe(true);
 expect(document.activeElement).toBe(items[2]);
});
it("recovers keyboard focus when a dynamic dialog replaces its active control",()=>{
 const {dialog,items}=example();teardown=activateAccessibleDialog(dialog,()=>{});
 dialog.focus();expect(key("Tab",true).defaultPrevented).toBe(true);
 expect(document.activeElement).toBe(items[2]);
 dialog.focus();expect(key("Tab").defaultPrevented).toBe(true);
 expect(document.activeElement).toBe(items[0]);
});

it("only closes the top dialog and restores parent focus",()=>{
 const {trigger,dialog,items}=example();
 const closeParent=vi.fn(),closeChild=vi.fn();
 teardown=activateAccessibleDialog(dialog,closeParent);
 items[1]!.focus();
 const child=document.createElement("div");child.tabIndex=-1;
 const action=document.createElement("button");child.append(action);document.body.append(child);
 Object.defineProperty(action,"getClientRects",{value:()=>[{width:20,height:20}]});
 const close=activateAccessibleDialog(child,closeChild);
 try{
  expect(document.activeElement).toBe(action);
  expect(key("Escape").defaultPrevented).toBe(true);
  expect(closeChild).toHaveBeenCalledOnce();expect(closeParent).not.toHaveBeenCalled();
  trigger.focus();expect(document.activeElement).toBe(action);
 }finally{close();child.remove();}
 expect(document.activeElement).toBe(items[1]);
 key("Escape");expect(closeParent).toHaveBeenCalledOnce();
});
it("recaptures background focus while a dialog is open",()=>{
 const {dialog,items,trigger}=example();teardown=activateAccessibleDialog(dialog,()=>{});
 trigger.focus();expect(document.activeElement).toBe(items[0]);
 teardown();teardown=undefined;expect(document.activeElement).toBe(trigger);
});


it("isolates background accessibility without hiding an ancestor of the active dialog",()=>{
 const {trigger,dialog,items}=example();
 const ancestor=document.createElement("main");
 const other=document.createElement("section");other.setAttribute("aria-hidden","false");
 document.body.append(ancestor,other);ancestor.append(trigger,dialog);
 // Moving a focused node in the DOM blurs it; simulate opening after move.
 trigger.focus();
 teardown=activateAccessibleDialog(dialog,()=>{});
 expect(trigger.getAttribute("aria-hidden")).toBe("true");
 expect(trigger.hasAttribute("inert")).toBe(true);
 expect(other.getAttribute("aria-hidden")).toBe("true");
 expect(ancestor.hasAttribute("aria-hidden")).toBe(false);
 expect(dialog.hasAttribute("aria-hidden")).toBe(false);
 expect(document.activeElement).toBe(items[0]);
 teardown();teardown=undefined;
 expect(trigger.hasAttribute("inert")).toBe(false);
 expect(trigger.hasAttribute("aria-hidden")).toBe(false);
 expect(other.getAttribute("aria-hidden")).toBe("false");
 expect(document.activeElement).toBe(trigger);
});
it("updates the accessibility boundary for newly mounted siblings and restores the parent dialog",async()=>{
 const {dialog,items}=example();teardown=activateAccessibleDialog(dialog,()=>{});
 const child=document.createElement("div");child.tabIndex=-1;document.body.append(child);
 const close=activateAccessibleDialog(child,()=>{});
 try{
  expect(dialog.getAttribute("aria-hidden")).toBe("true");
  expect(child.hasAttribute("aria-hidden")).toBe(false);
  const late=document.createElement("aside");document.body.append(late);
  await Promise.resolve();
  expect(late.getAttribute("aria-hidden")).toBe("true");
 }finally{close();child.remove();}
 expect(dialog.hasAttribute("aria-hidden")).toBe(false);
 expect(document.activeElement).toBe(items[0]);
});

it("recovers focus when a responsive dialog removes its focused control",async()=>{
 const {dialog,items}=example();
 teardown=activateAccessibleDialog(dialog,()=>{});
 items[0]!.remove();
 await Promise.resolve();
 expect(document.activeElement).toBe(items[1]);
});

it("moves focus away from a control disabled in place without leaving the dialog",async()=>{
 const {dialog,items}=example();teardown=activateAccessibleDialog(dialog,()=>{});
 expect(document.activeElement).toBe(items[0]);
 items[0]!.disabled=true;await Promise.resolve();
 expect(document.activeElement).toBe(items[1]);
 items[1]!.setAttribute("aria-disabled","true");await Promise.resolve();
 expect(document.activeElement).toBe(items[2]);
});
it("skips invisible focus targets and recovers when a focused action is hidden",async()=>{
 const {dialog,items}=example();items[0]!.style.visibility="hidden";
 teardown=activateAccessibleDialog(dialog,()=>{});
 expect(document.activeElement).toBe(items[1]);
 items[1]!.setAttribute("hidden","");await Promise.resolve();
 expect(document.activeElement).toBe(items[2]);
});

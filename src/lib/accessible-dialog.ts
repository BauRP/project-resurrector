/** Keyboard and screen-reader containment for WebView overlay dialogs.
 * Native fullscreen folds can move the pane, but the user must still be
 * able to reach the close button using TalkBack or a physical keyboard.
 */
const SELECTOR='a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';
export function dialogTabStops(container:HTMLElement):HTMLElement[]{
  return Array.from(container.querySelectorAll<HTMLElement>(SELECTOR))
    .filter(element=>element.getAttribute("aria-hidden")!=="true" &&
      element.getAttribute("tabindex")!=="-1" &&
      !element.closest('[hidden],[inert],[aria-hidden="true"]') &&
      !element.matches(":disabled") && element.getAttribute("aria-disabled")!=="true" &&
      element.getClientRects().length>0 &&
      getComputedStyle(element).visibility!=="hidden" &&
      getComputedStyle(element).visibility!=="collapse");
}
const activeDialogs:HTMLElement[]=[];
type MaskState={hidden:string|null;inert:string|null};
const masked=new Map<Element,MaskState>();
let observer:MutationObserver|undefined;
function clearDialogMask(){
 observer?.disconnect();observer=undefined;
 for(const [element,previous] of masked){
  if(element.getAttribute("aria-hidden")==="true"){
   if(previous.hidden===null)element.removeAttribute("aria-hidden");else element.setAttribute("aria-hidden",previous.hidden);
  }
  if(element.getAttribute("inert")===""){
   if(previous.inert===null)element.removeAttribute("inert");else element.setAttribute("inert",previous.inert);
  }
 }
 masked.clear();
}
/** Hide only siblings of the active dialog's ancestor path from TalkBack.
 * Never hide a parent of the dialog, and restore previous accessibility
 * attributes on close. The focus trap remains the fallback on old WebViews. */
function maskDialogBackground(){
 clearDialogMask();
 const top=activeDialogs[activeDialogs.length-1];
 if(!top?.isConnected)return;
 const parents:Element[]=[];
 for(let current:Element=top;current.parentElement&&current!==document.body;){
  const parent=current.parentElement;
  parents.push(parent);
  for(const sibling of Array.from(parent.children)){
   if(sibling===current||["SCRIPT","STYLE","LINK","TEMPLATE"].includes(sibling.tagName))continue;
   masked.set(sibling,{hidden:sibling.getAttribute("aria-hidden"),inert:sibling.getAttribute("inert")});
   sibling.setAttribute("aria-hidden","true");
   sibling.setAttribute("inert","");
  }
  current=parent;
 }
 if(typeof MutationObserver!=="undefined"){
  observer=new MutationObserver(records=>{
   // Only DOM structure changes can add unmasked siblings. Do not rewrite
   // the accessibility mask on every attribute change inside the dialog.
   if(records.some(record=>record.type==="childList"))maskDialogBackground();
   const current=activeDialogs[activeDialogs.length-1];
   if(!current?.isConnected)return;
   const focused=document.activeElement;
   const stops=dialogTabStops(current);
   // A responsive or asynchronous control may become disabled/hidden
   // without being removed. Never leave focus on an unavailable action.
   if(focused!==current&&!stops.includes(focused as HTMLElement))
    (stops[0]??current).focus();
  });
  for(const parent of parents)observer.observe(parent,{childList:true});
  observer.observe(top,{childList:true,subtree:true,attributes:true,
   attributeFilter:["disabled","hidden","aria-hidden","aria-disabled","inert","tabindex","style","class"]});
 }
}
export function activateAccessibleDialog(
  container:HTMLElement,onClose:()=>void,
):()=>void{
  const previous=document.activeElement instanceof HTMLElement?
    document.activeElement:null;
  clearDialogMask();
  activeDialogs.push(container);
  const isTop=()=>activeDialogs[activeDialogs.length-1]===container;
  const focusFirst=()=>{(dialogTabStops(container)[0]??container).focus();};
  focusFirst();
  maskDialogBackground();
  const onKeyDown=(event:KeyboardEvent)=>{
    if(!isTop())return;
    if(event.key==="Escape"){
      event.preventDefault();event.stopPropagation();onClose();return;
    }
    if(event.key!=="Tab")return;
    const items=dialogTabStops(container);
    if(!items.length){event.preventDefault();container.focus();return;}
    const first=items[0]!,last=items[items.length-1]!;
    const focused=document.activeElement;
    if(event.shiftKey && (focused===first || !items.includes(focused as HTMLElement))){
      event.preventDefault();last.focus();
    }else if(!event.shiftKey && (focused===last || !items.includes(focused as HTMLElement))){
      event.preventDefault();first.focus();
    }
  };
  const onFocusIn=(event:FocusEvent)=>{
    if(isTop()&&container.isConnected&&event.target instanceof Node&&!container.contains(event.target))focusFirst();
  };
  document.addEventListener("keydown",onKeyDown);
  document.addEventListener("focusin",onFocusIn);
  let closed=false;
  return ()=>{
    if(closed)return;closed=true;
    const wasTop=isTop(),index=activeDialogs.lastIndexOf(container);
    if(index>=0)activeDialogs.splice(index,1);
    document.removeEventListener("keydown",onKeyDown);
    document.removeEventListener("focusin",onFocusIn);
    if(!wasTop)return;
    clearDialogMask();
    const parent=activeDialogs[activeDialogs.length-1];
    if(previous?.isConnected&&(!parent||parent.contains(previous)))previous.focus();
    else if(parent?.isConnected)(dialogTabStops(parent)[0]??parent).focus();
    maskDialogBackground();
  };
}

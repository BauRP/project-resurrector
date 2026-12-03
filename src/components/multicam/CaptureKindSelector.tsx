type CaptureKind="photo"|"video";
const kinds=["photo","video"] as const;

/** One keyboard tab stop, native click for touch/assistive activation.
 * The selected mode remains controlled by the existing camera store. */
export function CaptureKindSelector({kind,disabled,onChange}:{
 kind:CaptureKind;disabled:boolean;onChange:(kind:CaptureKind)=>void;
}){
 return <div className="segmented-mini" role="radiogroup" aria-label="Фото или видео">
  {kinds.map((value,index)=><button type="button" key={value} role="radio"
   aria-checked={kind===value} tabIndex={kind===value?0:-1} disabled={disabled}
   onClick={()=>{if(!disabled)onChange(value);}}
   onKeyDown={event=>{
    if(disabled)return;
    let next:number;
    if(event.key==="Home")next=0;
    else if(event.key==="End")next=kinds.length-1;
    else if(event.key==="ArrowRight"||event.key==="ArrowDown")next=(index+1)%kinds.length;
    else if(event.key==="ArrowLeft"||event.key==="ArrowUp")next=(index+kinds.length-1)%kinds.length;
    else return;
    event.preventDefault();event.stopPropagation();
    const target=event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="radio"]')[next];
    const selected=kinds[next];
    if(target&&!target.disabled&&selected){target.focus();if(selected!==kind)onChange(selected);}
   }}
   className={kind===value?"active":""}>{value==="photo"?"ФОТО":"ВИДЕО"}</button>)}
 </div>;
}

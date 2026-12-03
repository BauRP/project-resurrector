import {forwardRef,type ReactNode,type MouseEventHandler} from "react";
/** An explicit 16:9 flow spacer works even on Android WebView 69.
 * All real video layers remain mounted and absolutely positioned. */
export function EditorMonitorFrame({children,onClick}:{children:ReactNode;onClick?:MouseEventHandler<HTMLDivElement>}){
 return <div className="studio-monitor relative w-full overflow-hidden rounded-lg bg-letterbox" onClick={onClick}>
  <div aria-hidden="true" className="pointer-events-none" style={{paddingTop:"56.25%"}} />
  {children}
 </div>;
}
export function editorMonitorCanvasSize(ratio:number):{width:string;height:string}{
 const safe=Number.isFinite(ratio)&&ratio>0?ratio:16/9;
 return safe>=16/9?{width:"100%",height:`${(16/9/safe)*100}%`}:{height:"100%",width:`${(safe/(16/9))*100}%`};
}
export const EditorMonitorCanvas=forwardRef<HTMLDivElement,{ratio:number;children:ReactNode}>(function EditorMonitorCanvas({ratio,children},ref){
 return <div ref={ref} className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 overflow-hidden bg-viewfinder" style={editorMonitorCanvasSize(ratio)}>{children}</div>;
});

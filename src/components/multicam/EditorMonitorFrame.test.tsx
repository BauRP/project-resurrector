import {createRef} from "react";
import {it,expect} from "vitest";
import {render,cleanup} from "@testing-library/react";
import {EditorMonitorFrame,EditorMonitorCanvas,editorMonitorCanvasSize} from "./EditorMonitorFrame";
it("keeps a 16:9 monitor and the same mounted video when the project frame changes",()=>{
 const ref=createRef<HTMLDivElement>();
 const frame=(ratio:number)=><EditorMonitorFrame><EditorMonitorCanvas ratio={ratio} ref={ref}><video aria-label="preview" /></EditorMonitorCanvas></EditorMonitorFrame>;
 try{
 const view=render(frame(16/9));const video=view.container.querySelector("video");
 const spacer=view.container.querySelector<HTMLElement>(".studio-monitor > [aria-hidden]");
 expect(spacer?.style.paddingTop).toBe("56.25%");
 expect(ref.current?.style.width).toBe("100%");expect(ref.current?.style.height).toBe("100%");
 view.rerender(frame(9/16));
 expect(view.container.querySelector("video")).toBe(video);
 expect(ref.current?.style.height).toBe("100%");
 expect(parseFloat(ref.current!.style.width)).toBeCloseTo(31.640625);
 view.rerender(frame(21/9));expect(view.container.querySelector("video")).toBe(video);
 expect(ref.current?.style.width).toBe("100%");
 expect(parseFloat(ref.current!.style.height)).toBeCloseTo(76.190476);
 expect(editorMonitorCanvasSize(NaN)).toEqual({width:"100%",height:"100%"});
 }finally{cleanup();}
});

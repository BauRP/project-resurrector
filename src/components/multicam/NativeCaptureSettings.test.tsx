import {useState} from "react";
import {it,expect,vi} from "vitest";
import {render,screen,fireEvent,cleanup} from "@testing-library/react";
import {NativeCaptureSettings} from "./NativeCaptureSettings";
import {nativeCaptureSelectionIsCurrent,type NativeSelectionSnapshot} from "@/lib/native-mode-selection";
import type {NativeCameraProfile} from "@/lib/native";
const profile=(cameraId:string,sizes:string[],rates:number[])=>({cameraId,facing:"back",sizes,fpsRanges:["24-60"],videoOutputSizes:sizes.map((size,i)=>{const [width,height]=size.split("x").map(Number);return {width,height,theoreticalMaxFps:rates[i]};})}) as NativeCameraProfile;
const rear=profile("rear",["1920x1080","1280x720"],[30,60]),front=profile("front",["96x96","1280x720"],[30,30]);
function Harness({profiles,disabled=false,onSelection}:{profiles:NativeCameraProfile[];disabled?:boolean;onSelection:(v:NativeSelectionSnapshot)=>void}){
 const [value,setValue]=useState<NativeSelectionSnapshot>({camera:"rear",resolution:"1920x1080",fps:30});
 return <NativeCaptureSettings profiles={profiles} disabled={disabled} value={value} onChange={next=>{setValue(next);onSelection(next);}}/>;
}
it("keeps each real lens mode independently and never sends a stale or disconnected recording mode",()=>{
 localStorage.clear();const onSelection=vi.fn();
 try{
 const view=render(<Harness profiles={[rear,front]} onSelection={onSelection}/>);
 const lens=screen.getByRole("combobox",{name:"Камера"}),size=screen.getByRole("combobox",{name:"Разрешение"}),fps=screen.getByRole("combobox",{name:"FPS"});
 fireEvent.change(size,{target:{value:"1280x720"}});fireEvent.change(fps,{target:{value:"60"}});
 expect(onSelection).toHaveBeenLastCalledWith({camera:"rear",resolution:"1280x720",fps:60});
 fireEvent.change(lens,{target:{value:"front"}});expect(fps).toHaveValue("30");
 fireEvent.change(size,{target:{value:"96x96"}});fireEvent.change(fps,{target:{value:"25"}});
 expect(onSelection).toHaveBeenLastCalledWith({camera:"front",resolution:"96x96",fps:25});
 fireEvent.change(lens,{target:{value:"rear"}});expect(size).toHaveValue("1280x720");expect(fps).toHaveValue("60");
 const selection={camera:"rear",resolution:"1280x720",fps:60};
 expect(nativeCaptureSelectionIsCurrent(selection,selection,[rear,front],true)).toBe(true);
 view.rerender(<Harness profiles={[front]} onSelection={onSelection}/>);
 expect(lens).toHaveValue("rear");expect(size).toBeDisabled();expect(fps).toBeDisabled();
 expect(nativeCaptureSelectionIsCurrent(selection,selection,[front],true)).toBe(false);
 view.rerender(<Harness profiles={[rear,front]} disabled onSelection={onSelection}/>);
 expect(size).toHaveValue("1280x720");expect(fps).toHaveValue("60");
 const count=onSelection.mock.calls.length;fireEvent.change(fps,{target:{value:"25"}});expect(onSelection).toHaveBeenCalledTimes(count);
 }finally{cleanup();localStorage.clear();}
});

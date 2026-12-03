import {it,expect,vi} from "vitest";
import {render,screen,fireEvent,cleanup} from "@testing-library/react";
import {NativeLensSelect} from "./NativeLensSelect";
import type {NativeCameraProfile} from "@/lib/native";
const profile=(cameraId:string,physicalCameraIds:string[]=[])=>
 ({cameraId,physicalCameraIds,facing:"back",sizes:["1920x1080"],fpsRanges:["24-30"],videoOutputSizes:[{width:1920,height:1080}]}) as NativeCameraProfile;
it("selects only independent public lenses, labels logical groups and never substitutes a disconnected selection",()=>{
 const rear=profile("rear",["wide","tele"]),wide=profile("wide"),ambiguous=profile("duplicate");
 const onSelect=vi.fn(),profiles=[rear,wide,ambiguous,{...ambiguous}];
 try{
 const view=render(<NativeLensSelect profiles={profiles} value="rear" disabled={false} onSelect={onSelect}/>);
 expect(screen.getByRole("option",{name:/rear.*логическая группа/})).toBeInTheDocument();
 expect(screen.queryByRole("option",{name:/tele|duplicate/})).toBeNull();
 const select=screen.getByRole("combobox");
 fireEvent.change(select,{target:{value:"wide"}});expect(onSelect).toHaveBeenCalledWith(wide);
 view.rerender(<NativeLensSelect profiles={[rear]} value="wide" disabled={false} onSelect={onSelect}/>);
 expect(select).toHaveValue("wide");expect(screen.getByRole("option",{name:/wide.*не обнаружена/})).toBeDisabled();
 expect(onSelect).toHaveBeenCalledTimes(1);
 view.rerender(<NativeLensSelect profiles={profiles} value="wide" disabled={true} onSelect={onSelect}/>);
 expect(select).toBeDisabled();
 fireEvent.change(select,{target:{value:"rear"}});expect(onSelect).toHaveBeenCalledTimes(1);
 }finally{cleanup();}
});

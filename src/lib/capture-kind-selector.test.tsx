import {afterEach,it,expect,vi} from "vitest";
import {cleanup,fireEvent,render,screen} from "@testing-library/react";
import {useState} from "react";
import {CaptureKindSelector} from "@/components/multicam/CaptureKindSelector";
afterEach(cleanup);
it("switches the actual capture mode by keyboard and assistive click, with one tab stop",()=>{
 const change=vi.fn();
 function Example(){const [kind,setKind]=useState<"photo"|"video">("video");
  return <CaptureKindSelector kind={kind} disabled={false} onChange={value=>{change(value);setKind(value);}}/>;}
 render(<Example/>);
 const photo=screen.getByRole("radio",{name:"ФОТО"}),video=screen.getByRole("radio",{name:"ВИДЕО"});
 expect(video).toHaveAttribute("tabindex","0");expect(photo).toHaveAttribute("tabindex","-1");
 video.focus();fireEvent.keyDown(video,{key:"ArrowRight"});
 expect(document.activeElement).toBe(photo);expect(photo).toHaveAttribute("aria-checked","true");
 expect(photo).toHaveAttribute("tabindex","0");expect(video).toHaveAttribute("tabindex","-1");
 fireEvent.keyDown(photo,{key:"End"});expect(document.activeElement).toBe(video);
 expect(video).toHaveAttribute("aria-checked","true");
 fireEvent.click(photo,{detail:0});expect(photo).toHaveAttribute("aria-checked","true");
 expect(change.mock.calls).toEqual([["photo"],["video"],["photo"]]);
});
it("cannot change capture mode during recording or an interval sequence",()=>{
 const change=vi.fn();render(<CaptureKindSelector kind="video" disabled onChange={change}/>);
 const photo=screen.getByRole("radio",{name:"ФОТО"}),video=screen.getByRole("radio",{name:"ВИДЕО"});
 expect(photo).toBeDisabled();expect(video).toBeDisabled();
 fireEvent.click(photo);fireEvent.keyDown(video,{key:"ArrowLeft"});
 expect(change).not.toHaveBeenCalled();expect(video).toHaveAttribute("aria-checked","true");
});

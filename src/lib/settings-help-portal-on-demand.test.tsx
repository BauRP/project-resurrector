import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { HelpDot } from "@/components/multicam/Help";
import {ProTipPopover,useLongPress} from "@/components/multicam/ProTip";
import {useState} from "react";
import {MulticamStoreProvider} from "./multicam-store";
import type {TipKey} from "./i18n";

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe("Settings help portals do not compete with the first Android WebView frame", () => {
  it("mounts an accessible help dialog only after explicitly opening it", async () => {
    const view = render(<HelpDot id="language" />);
    expect(screen.getByRole("button", { name: /Справка:/ })).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Справка:/ }));
    expect(await screen.findByRole("dialog")).toBeTruthy();
    expect(screen.getByText("Язык интерфейса; арабский включает письмо справа налево.")).toBeTruthy();
    view.unmount();
  });
});

it("activates a camera tool through keyboard or TalkBack click and suppresses the toggle after long press",()=>{
 vi.useFakeTimers();
 const tap=vi.fn(),long=vi.fn();
 function Tool(){return <button {...useLongPress(long,tap)}>Инструмент камеры</button>;}
 try{
  const view=render(<Tool/>),button=screen.getByRole("button",{name:"Инструмент камеры"});
  fireEvent.click(button,{detail:0});expect(tap).toHaveBeenCalledTimes(1);
  fireEvent.pointerDown(button,{button:0});fireEvent.pointerUp(button);fireEvent.click(button,{detail:1});
  expect(tap).toHaveBeenCalledTimes(2);
  fireEvent.pointerDown(button,{button:0});vi.advanceTimersByTime(500);
  fireEvent.pointerUp(button);fireEvent.click(button,{detail:1});
  expect(long).toHaveBeenCalledTimes(1);expect(tap).toHaveBeenCalledTimes(2);
  fireEvent.pointerDown(button,{button:0});fireEvent.pointerCancel(button);vi.advanceTimersByTime(600);
  expect(long).toHaveBeenCalledTimes(1);
  fireEvent.pointerDown(button,{button:0});view.unmount();vi.advanceTimersByTime(600);
  expect(long).toHaveBeenCalledTimes(1);
 }finally{vi.useRealTimers();}
});

it("names help and returns focus on Escape without exposing the background to TalkBack",async()=>{
 const view=render(<HelpDot id="language"/>);
 const opener=screen.getByRole("button",{name:/Справка:/});
 opener.focus();fireEvent.click(opener);
 const dialog=await screen.findByRole("dialog",{name:"Язык"});
 expect(dialog).toHaveAttribute("aria-modal","true");
 expect(view.container).toHaveAttribute("aria-hidden","true");
 expect(dialog.contains(document.activeElement)).toBe(true);
 fireEvent.keyDown(dialog,{key:"Escape"});
 expect(view.container).not.toHaveAttribute("aria-hidden");
 expect(document.activeElement).toBe(opener);
 view.unmount();
});

it("opens the camera tip on demand, contains focus and restores it after Escape",async()=>{
 function CameraHelp(){
  const [tip,setTip]=useState<TipKey|null>(null);
  return <><button onClick={()=>setTip("shutter")}>Camera help</button>
   <ProTipPopover tipKey={tip} onClose={()=>setTip(null)}/></>;
 }
 const view=render(<MulticamStoreProvider><CameraHelp/></MulticamStoreProvider>);
 const opener=screen.getByRole("button",{name:"Camera help"});
 expect(screen.queryByRole("dialog")).toBeNull();
 opener.focus();fireEvent.click(opener);
 const dialog=await screen.findByRole("dialog");
 expect(dialog).toHaveAttribute("aria-modal","true");
 expect(view.container).toHaveAttribute("aria-hidden","true");
 expect(dialog.contains(document.activeElement)).toBe(true);
 fireEvent.keyDown(dialog,{key:"Escape"});
 expect(view.container).not.toHaveAttribute("aria-hidden");
 expect(document.activeElement).toBe(opener);
 view.unmount();
});

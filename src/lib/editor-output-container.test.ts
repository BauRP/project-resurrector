import {it,expect} from "vitest";
import {editorOutputContainer,hasEditorContainerHeader,verifyEditorOutputContainer} from "./editor-output-container";
it("distinguishes actual MP4 and WebM headers and extensions",()=>{
 const mp4=new Uint8Array([0,0,0,24,102,116,121,112,105,115,111,109,0,0,0,0]);
 const webm=new Uint8Array([0x1a,0x45,0xdf,0xa3]);
 expect(editorOutputContainer("video/mp4;codecs=avc1,mp4a.40.2")).toEqual({type:"video/mp4",extension:"mp4"});
 expect(editorOutputContainer("video/webm;codecs=vp9,opus")).toEqual({type:"video/webm",extension:"webm"});
 expect(hasEditorContainerHeader(mp4,"video/mp4")).toBe(true);
 expect(hasEditorContainerHeader(webm,"video/webm")).toBe(true);
 expect(hasEditorContainerHeader(mp4,"video/webm")).toBe(false);
 expect(hasEditorContainerHeader(webm,"video/mp4")).toBe(false);
 expect(hasEditorContainerHeader(new Uint8Array(32),"video/mp4")).toBe(false);
});
it("rejects a mislabeled container and cancellation before file reading",async()=>{
 const blob=new Blob([new Uint8Array(2048)],{type:"video/mp4"});
 await expect(verifyEditorOutputContainer(blob,"video/mp4","video/webm",new AbortController().signal)).rejects.toThrow("другой контейнер");
 const ctrl=new AbortController();ctrl.abort();
 await expect(verifyEditorOutputContainer(blob,"video/mp4","video/mp4",ctrl.signal)).rejects.toThrow("отменён");
});

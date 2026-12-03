import {describe,it,expect} from "vitest";
import {execFileSync} from "node:child_process";
import {mkdtempSync,rmSync,readFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

describe("actual Camera2 direct preview proportions",()=>{
 it("runs the production native cover and inverse metering geometry on host JVM",()=>{
  const out=mkdtempSync(join(tmpdir(),"multicam-preview-"));
  try{
   execFileSync("javac",["-d",out,
    "android/app/src/main/java/app/lovable/multicampov/DirectPreviewGeometry.java",
    "android/app/src/test/java/app/lovable/multicampov/DirectPreviewGeometryHostTest.java"],{timeout:15000});
   expect(execFileSync("java",["-cp",out,"app.lovable.multicampov.DirectPreviewGeometryHostTest"],{encoding:"utf8",timeout:10000})).toContain("portrait, landscape, fold and touch scenarios passed");
   const plugin=readFileSync("android/app/src/main/java/app/lovable/multicampov/NativeCapturePlugin.java","utf8");
   const service=readFileSync("android/app/src/main/java/app/lovable/multicampov/NativeCaptureService.java","utf8");
   expect(service).toContain("onDirectPreviewBufferSize(texture,selected.getWidth(),selected.getHeight())");
   expect(plugin).toContain("view.getSurfaceTexture()!=texture");
   expect(plugin).toContain("view.setTransform(matrix)");
   expect(plugin).toContain("directGeometry.mapTap(event.getX(),event.getY()");
  }finally{rmSync(out,{recursive:true,force:true});}
 },30000);
});

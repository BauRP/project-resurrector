// Uses the existing jsdom setup; the actual Java subprocess is still a host JVM.
import { describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

describe("production Android foreground recovery command gate",()=>{
  it("runs actual Java state transitions on the host JDK",()=>{
    const out=mkdtempSync(join(tmpdir(),"multicam-recovery-"));
    try{
      // Android CI already installs JDK 21 before Vitest.
      execFileSync("javac",["-d",out,
        "android/app/src/main/java/app/lovable/multicampov/CaptureRecoveryGate.java",
        "android/app/src/test/java/app/lovable/multicampov/CaptureRecoveryGateHostTest.java"],{timeout:15000});
      const result=execFileSync("java",["-cp",out,"app.lovable.multicampov.CaptureRecoveryGateHostTest"],{encoding:"utf8",timeout:10000});
      expect(result).toContain("five lifecycle scenarios passed");
    }finally{rmSync(out,{recursive:true,force:true});}
  },30000);
});

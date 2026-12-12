import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
const banner = readFileSync("src/components/multicam/CameraAuditBanner.tsx", "utf8");
describe("Android camera audit polling", () => {
  it("waits for the real lazy camera panel before automatic permission or coverage work", () => {
    const workspace=readFileSync("src/components/multicam/CameraWorkspace.tsx","utf8");
    expect(workspace).toContain("const [auditReady, setAuditReady] = useState(false)");
    expect(workspace).toContain("<CameraAuditBanner screenReady={auditReady}");
    expect(workspace.split("<CameraPanelCommit onCommit={onPanelCommit} />")).toHaveLength(3);
    for(const panel of ["<CameraTab onOpenNativeMode=", "<NativeRecordingPanel />"]){
      const at=workspace.indexOf(panel);
      const commit=workspace.indexOf("<CameraPanelCommit",at);
      expect(at).toBeGreaterThan(-1);
      expect(commit).toBeGreaterThan(at);
      expect(commit).toBeLessThan(workspace.indexOf("</Suspense>",at));
    }
    expect(banner).toContain("if (!isNative() || !screenReady) return;");
    expect(banner).toContain("}, [attempt,screenReady]);");
    expect(banner).toContain("if(!isNative()||!complete||!screenReady)return;");
  });
  it("does not eagerly load the editor and decoder evidence graph on a first camera mount", () => {
    const imports=banner.slice(0,banner.indexOf("/** Camera-only"));
    for(const module of ["diagnostic-media-observations","native-diagnostic-frame-decode","diagnostic-full-decode-evidence"]){
      expect(imports).not.toContain(module);
      expect(banner).toContain('import("@/lib/'+module+'")');
    }
    expect(imports).toContain('import type { AuditSampledCoverage } from "@/lib/initial-audit-coverage"');
    const refresh=banner.slice(banner.indexOf("const refresh=async"));
    const deferred=refresh.indexOf('import("@/lib/initial-audit-coverage")');
    expect(deferred).toBeGreaterThan(refresh.indexOf("if(!cameraAuditPlanComplete(passport.audit))"));
    expect(refresh.indexOf("if(!alive||document.hidden)return;",deferred)).toBeLessThan(refresh.indexOf("const editors=readDiagnosticEditorObservations()"));
    const light=readFileSync("src/lib/audit-coverage-summary.ts","utf8");
    expect(light).toContain('import type { AuditSampledCoverage }');
    expect(light).toContain('export const AUDIT_EVIDENCE_CHANGED="multicam-audit-evidence-changed"');
  });
  it("only rerenders when the persisted checkpoint changes", () => {
    const step=banner.slice(banner.indexOf("const checkpoint = ["),banner.indexOf("// A vendor CameraService"));
    expect(step).toContain("if (checkpoint !== lastCheckpoint)");
    expect(step).toContain("setAudit(response.audit)");
    // Native may update its timestamp without saving an additional camera.
    // Such a heartbeat must not prolong polling forever.
    expect(step).not.toContain("response.audit.updatedAt");
    expect(step.indexOf("setAudit(response.audit)")).toBeGreaterThan(step.indexOf("if (checkpoint !== lastCheckpoint)"));
  });
  it("resumes planning on previous metadata-only installs",()=>{
    expect(banner).toContain('if (!cameraAuditPlanComplete(current.audit))');
    expect(banner).toContain('const stagesComplete = cameraAuditPlanComplete(response.audit)');
    expect(banner).toContain("planCandidateCount");
    expect(banner).toContain("Камера не открывается, запись не запускается");
  });
  it("stops polling at a saved resource pause without misreporting a frozen renderer", () => {
    expect(banner).toContain('response.audit.state === "retry" || response.audit.codecState === "retry"');
    expect(banner).not.toContain("Android не отвечает на проверку.");
    expect(banner).toContain("startedHere.current && Date.now() - lastChangedAt < 8000");
    expect(banner).toContain('setProblem("")');
  });
});

import {describe,expect,it} from "vitest";
import {readFileSync} from "node:fs";

describe("native WebView compositor and pane geometry stability",()=>{
  it("keeps editor transitions/audio fully functional but does not animate panel height through JS frames",()=>{
    const code=readFileSync("src/components/multicam/EditorPro.tsx","utf8");
    // Accessibility attributes may appear in any order. Scope the existing
    // animation guard to the actual panel opening tag, not adjacent strings.
    const panelTag=code.match(/<motion\.div\s+role="tabpanel"[^\n]*?className="overflow-hidden">/)?.[0];
    expect(panelTag).toBeDefined();
    expect(panelTag).toContain('initial={nativeWebView ? false : { opacity: 0, y: -6 }}');
    expect(panelTag).toContain('animate={nativeWebView ? { opacity: 1 } : { opacity: 1, y: 0 }}');
    expect(panelTag).toContain('exit={nativeWebView ? { opacity: 1 } : { opacity: 0, y: -6 }}');
    expect(panelTag).toContain('duration: nativeWebView ? 0 : .18');
    expect(code).toContain('key={nativeWebView ? "native-editor-panel" : panel}');
    expect(code).toContain('panel === "transitions"');
    expect(code).toContain('panel === "audio" && audio');
    expect(code).not.toContain('animate={{ height: "auto", opacity: 1 }}');
  });
  it("only measures fold-pane rectangles when real separating features are present",()=>{
    const code=readFileSync("src/lib/display-topology.ts","utf8");
    expect(code).toContain("const hasFoldBounds = hasPlausibleSeparatingHinge(lastNative);");
    expect(code).toContain("if (geometry.hinges.length === 0)");
    expect(code).toContain('root.dataset["foldWorkspace"] = "normal"');
    expect(code).toContain("for (const name of ordinaryVars) clearCss(name)");
    expect(code).toContain("rememberActiveFoldSnapshot(token, details");
    expect(code).toContain("selectSafeFoldWorkspace(geometry.regions,contentBounds,300,220,previousWorkspace)");
  });
  it("retains native glass styling but avoids forcing the full app into a hardware compositing layer",()=>{
    const css=readFileSync("src/styles.css","utf8");
    // Preserve fixed-position overlays relative to the app shell.
    expect(css).toContain(".app-shell {");
    expect(css).toContain("--reference-backdrop");
    expect(css).toContain("--reference-surface");
    expect(css).toContain(':root[data-multicam-native-webview="true"] .app-shell::before,');
    expect(css).toContain("content: none !important;");
    // This is visual compositing only; gradients already live in the shell
    // background and no camera or editor features are conditionally removed.
    expect(css).toContain(".app-stage, .app-shell { background:var(--reference-backdrop); }");
  });
});

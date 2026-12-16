import {describe,it,expect} from "vitest";
import {readFileSync} from "node:fs";
describe("fullscreen editor export and privacy in real fold panes",()=>{
  it("bounds independently mounted overlays to measured WindowManager workspace",()=>{
    const editor=readFileSync("src/components/multicam/EditorTab.tsx","utf8");
    const settings=readFileSync("src/components/multicam/SettingsTab.tsx","utf8");
    const css=readFileSync("src/styles.css","utf8");
    expect(editor).toContain("export-fold-overlay fixed inset-0");
    expect(settings).toContain("SettingsPrivacyDialog");
    const privacy=readFileSync("src/components/multicam/SettingsPrivacyDialog.tsx","utf8");
    expect(privacy).toContain("privacy-fold-overlay fixed inset-x-0");
    expect(css).toContain('[data-fold-workspace="pane"] .export-fold-overlay');
    expect(css).toContain('[data-fold-workspace="pane"] .privacy-fold-overlay');
    expect(css).toContain("left: var(--fold-work-left, 0px)");
    expect(css).toContain("top: var(--fold-work-top, 0px)");
    expect(css).toContain("height: var(--fold-work-height, 100dvh)");
    const topology=readFileSync("src/lib/display-topology.ts","utf8");
    expect(topology).toContain('writeCss("--fold-work-top"');
    expect(topology).toContain("if (root.style.getPropertyValue(name) !== value) root.style.setProperty(name, value)");
    expect(topology).toContain('"--fold-work-top","--fold-work-y-offset"');
    expect(css).toContain("width: min(var(--fold-work-width, 100%), 100%)");
    expect(editor).toContain("export-action-grid mb-5 grid gap-2");
    expect(editor).toContain("export-action-grid mt-3 grid gap-2");
    expect(css).toContain("grid-template-columns:repeat(auto-fit,minmax(min(100%,9rem),1fr))");
    expect(css).toContain("white-space:normal;");
    expect(css).toContain('@media (max-width: 280px), (max-height: 280px)');
    expect(css).toContain('height:var(--fold-work-height,100dvh);');
    expect(css).toContain('[data-fold-workspace="pane"] .privacy-fold-overlay {\n    top: var(--fold-work-top, 0px);');
    expect(css).toContain('max-height: min(calc(100dvh - 1rem), var(--fold-work-height, 100dvh));');
  });
});

describe("old Android WebView navigation without :has()", () => {
  it("uses explicit observed camera/editor/settings surfaces for fold layouts", () => {
    const css=readFileSync("src/styles.css","utf8");
    const adapter=readFileSync("src/lib/display-topology.ts","utf8");
    expect(css).not.toContain(":has(");
    expect(css).toContain('[data-fold-surface="editor"] .app-shell .app-header');
    expect(css).toContain('[data-fold-surface="settings"] .app-shell > .bottom-nav');
    expect(css).toContain('[data-fold-surface="camera"] .app-shell > .bottom-nav');
    expect(adapter).toContain('const currentTab = root.dataset["activeMulticamTab"]');
    expect(adapter).toContain('root.dataset["foldSurface"] = currentTab === "camera"');
    const app=readFileSync("src/components/multicam/MulticamApp.tsx","utf8");
    expect(app).toContain('document.documentElement.dataset["activeMulticamTab"] = tab');
    expect(adapter).toContain('"foldWorkspace","foldSurface","cameraSplit"');
  });
});

describe("keyboard-constrained real fold panes", () => {
  it("never expands editor or privacy overlays across a hinge when no safe pane remains", () => {
    const source = readFileSync("src/lib/display-topology.ts", "utf8");
    expect(source).toContain("selectSafeFoldWorkspace(geometry.regions,contentBounds,1,1,previousWorkspace)");
    expect(source).toMatch(/if \(multiPane && !workspace\) \{\s*resetUntrustedLayout\(\);\s*return;/);
  });
});

describe("fold-safe recording and recovery notices", () => {
  it("keeps error, interrupted-recording and recovery controls inside a measured pane", () => {
    const app=readFileSync("src/components/multicam/MulticamApp.tsx","utf8");
    const css=readFileSync("src/styles.css","utf8");
    expect(app).toContain('className="app-navigation-notice absolute');
    expect(css).toContain('[data-fold-workspace="pane"] .app-navigation-notice');
    expect(css).toContain('transform: translateY(-100%)');
    expect(css).toContain('var(--fold-work-top, 0px) + var(--fold-work-height, 100dvh)');
    expect(css).toContain('overflow-y: auto;');
  });
});
describe("repeated invalid fold callbacks", () => {
  it("clears pane offsets on every invalid observation rather than skipping repeat resets", () => {
    const adapter=readFileSync("src/lib/display-topology.ts","utf8");
    expect(adapter).not.toContain('if(root.dataset["foldWorkspace"]==="unknown")return;');
    expect(adapter).toContain('root.dataset["foldWorkspace"]="unknown";');
    expect(adapter).toContain('if (root.style.getPropertyValue(name) !== "") root.style.removeProperty(name)');
  });
});

describe("editor measuring on older Android WebViews", () => {
  it("keeps timeline and pinned monitor measurement functional when ResizeObserver is absent", () => {
    const editor=readFileSync("src/components/multicam/EditorPro.tsx","utf8");
    const geometry=readFileSync("src/lib/editor-geometry-observer.ts","utf8");
    expect(editor).toContain("observeEditorGeometry([el], () => setTlW(el.clientWidth))");
    expect(editor).toContain("observeEditorGeometry([h,m,tl,workspace,scroll],measure)");
    expect(geometry).toContain('typeof ResizeObserver !== "undefined"');
    expect(geometry).toContain('window.addEventListener("resize", schedule)');
    expect(geometry).toContain('window.addEventListener("orientationchange", schedule)');
    expect(geometry).toContain('window.removeEventListener("resize", schedule)');
    expect(geometry).toContain('window.removeEventListener("orientationchange", schedule)');
    expect(editor).not.toContain('new ResizeObserver(() => setTlW(el.clientWidth))');
  });
});

describe("legacy WebView viewport fallback on fold and phone displays", () => {
  it("keeps shell heights and measured fold dialogs usable without 100dvh", () => {
    const css=readFileSync("src/styles.css","utf8");
    const fallback=css.split("@supports not (height: 100dvh) {")[1];
    expect(fallback).toBeDefined();
    expect(fallback).toContain(".app-stage, .app-shell");
    expect(fallback).toContain("var(--app-viewport-height, 100vh)");
    expect(fallback).toContain('height: var(--fold-work-height, var(--app-viewport-height, 100vh))');
    expect(fallback).toContain(".connect-fold-modal");
    expect(fallback).toContain(".export-fold-overlay");
    expect(fallback).toContain(".privacy-fold-overlay");
  });
});

describe("native recorder primary controls on fold and tablet",()=>{
 it("places stop/pause before long recording history and uses a measured landscape-only rail",()=>{
  const panel=readFileSync("src/components/multicam/NativeRecordingPanel.tsx","utf8");
  const css=readFileSync("src/styles.css","utf8");
  expect(panel.indexOf('className="native-recording-actions')).toBeLessThan(panel.indexOf("Показать историю нативных записей"));
  expect(panel).toContain("getActiveFoldBaseline()?.regionGeometry,window.visualViewport");
  expect(css).toContain('[data-tablet-layout="landscape"]:not([data-separating-fold="true"]) .native-recording-primary');
 });
});

it("uses the observed single safe pane for the separate native recorder",()=>{
 const camera=readFileSync("src/components/multicam/CameraWorkspace.tsx","utf8");
 const topology=readFileSync("src/lib/display-topology.ts","utf8");
 const css=readFileSync("src/styles.css","utf8");
 expect(camera).toContain('mode==="native"?"native-camera-fold-workspace');
 expect(topology).toContain(".editor-fold-workspace, .settings-fold-workspace, .native-camera-fold-workspace");
 expect(css).toContain('[data-fold-workspace="pane"] .native-camera-fold-workspace');
});

import {describe,it,expect} from "vitest";
import {readFileSync} from "node:fs";
import {tabletLayoutForWindow as decide,tabletCameraRailWidth,tabletEditorMonitorWidth,tabletNavigationBounds,tabletSettingsBounds} from "./tablet-layout";

it("computes measured 16:9 monitor limits in both orientations and suppresses stale compact geometry",()=>{
 expect(tabletEditorMonitorWidth("landscape",800,600)).toBe(540);
 expect(tabletEditorMonitorWidth("landscape",1280,800)).toBe(720);
 expect(tabletEditorMonitorWidth("portrait",600,800)).toBe(600);
 expect(tabletEditorMonitorWidth("landscape",1920,1200)).toBe(980);
 expect(tabletEditorMonitorWidth("none",800,600)).toBeNull();
 expect(tabletEditorMonitorWidth("landscape",0,600)).toBeNull();
 expect(tabletEditorMonitorWidth("landscape",800,NaN)).toBeNull();
});
describe("sixth direction: Android tablets in both rotations",()=>{
 it("classifies usable app CSS windows, including rotation in both directions",()=>{
  expect(decide({width:800,height:1280,reportedFoldCount:0})).toBe("portrait");
  expect(decide({width:1280,height:800,reportedFoldCount:0})).toBe("landscape");
  expect(decide({width:1200,height:1920,reportedFoldCount:0})).toBe("portrait");
  expect(decide({width:1920,height:1200,reportedFoldCount:0})).toBe("landscape");
  expect(decide({width:600,height:900})).toBe("portrait");
  expect(decide({width:1000,height:600})).toBe("landscape");
  expect(decide({width:600,height:800})).toBe("portrait");
  expect(decide({width:800,height:600})).toBe("landscape");
  expect(decide({width:900,height:650})).toBe("landscape");
  expect(decide({width:800,height:800})).toBe("portrait");
  expect(decide({width:831,height:800})).toBe("portrait");
  expect(decide({width:864,height:800})).toBe("landscape");
  expect(decide({width:740,height:740})).toBe("portrait");
  expect(decide({width:600,height:600})).toBe("none");
 });
 it("never manufactures tablet or hinge layout from a phone, mini-window, keyboard or broken sizes",()=>{
  for(const [width,height] of [[360,780],[780,360],[540,900],[900,540],
   [720,420],[900,580],[0,1000],[-1,900],[NaN,1000],[Infinity,900],
   [15000,700]] as const){
    expect(decide({width,height})).toBe("none");
  }
  expect(decide({width:800,height:1280,reportedFoldCount:1})).toBe("none");
  expect(decide({width:1280,height:800,reportedFoldCount:2})).toBe("none");
  expect(decide({width:800,height:800,reportedFoldCount:1})).toBe("none");
  // A fully unfolded, NON-separating crease is still one usable window.
  // Actual WindowManager separating panes retain their own fold layout.
  expect(decide({width:800,height:600,reportedFoldCount:0})).toBe("landscape");
  expect(decide({width:1280,height:800,reportedFoldCount:33})).toBe("none");
  expect(decide({width:1280,height:800,nativeReportValid:false})).toBe("none");
 });
 it("does not let a soft keyboard or zoom leave unusable camera controls",()=>{
  expect(decide({width:800,height:1280,visibleHeight:1280})).toBe("portrait");
  expect(decide({width:800,height:1280,visibleHeight:790})).toBe("none");
  expect(decide({width:1280,height:800,visibleHeight:540})).toBe("none");
  expect(decide({width:1280,height:800,visibleHeight:754})).toBe("landscape");
  expect(decide({width:1280,height:800,visibleWidth:650})).toBe("none");
  expect(decide({width:1280,height:800,visibleWidth:1240})).toBe("landscape");
  // A zero-size VisualViewport mid-rotation is not evidence of a keyboard.
  expect(decide({width:800,height:1280,visibleHeight:0})).toBe("portrait");
  expect(decide({width:800,height:1280,visibleHeight:NaN})).toBe("portrait");
 });
 it("retains a large single-screen layout but falls back on Android multi-window shrink",()=>{
  expect(decide({width:1280,height:800})).toBe("landscape");
  expect(decide({width:640,height:800})).toBe("portrait");
  expect(decide({width:500,height:800})).toBe("none");
  expect(decide({width:1280,height:800})).toBe("landscape");
 });
 it("reuses the existing single display observer without a second sensor/polling loop",()=>{
  const code=readFileSync("src/lib/display-topology.ts","utf8");
  expect(code).toContain('root.dataset["tabletLayout"] = tabletMode');
  expect(code).toContain('tabletLayoutForWindow({');
  expect(code).toContain('visibleHeight: viewport?.height, visibleWidth: viewport?.width');
  expect(code).toContain('lastNative?.foldingFeatures.filter(f => f?.separating === true).length');
  expect(code).toContain('"tabletLayout"');
  expect(code).not.toContain('window.screen.orientation.lock(');
  const manifest=readFileSync("android/app/src/main/AndroidManifest.xml","utf8");
  expect(manifest).toContain('android:resizeableActivity="true"');
  expect(manifest).toContain('android:configChanges="orientation|');
  expect(manifest).not.toContain('android:screenOrientation="portrait"');
  expect(manifest).not.toContain('android:screenOrientation="landscape"');
 });
 it("preserves camera, editor, settings and navigation for actual tablet layout",()=>{
  const styles=readFileSync("src/styles.css","utf8");
  for(const mode of ['data-tablet-layout="portrait"','data-tablet-layout="landscape"'])
    expect(styles).toContain(mode);
  for(const cls of ['.camera-live-view','.camera-record-dock','.camera-settings-sheet',
    '.editor-fold-workspace .studio-monitor','.settings-fold-workspace > main','.bottom-nav'])
    expect(styles).toContain(cls);
  expect(styles).toContain('not([data-separating-fold="true"])');
  expect(styles).not.toContain('screen.orientation.lock');
  expect(styles).toContain('env(safe-area-inset-bottom)');
  expect(styles).toContain('@media (max-width: 759px)');
  expect(styles).toContain('grid-template-columns: minmax(0, 1fr);');
  expect(styles).toContain('.settings-fold-workspace > main > * + *');
  expect(styles).toContain('margin-block-start: 0;');
  expect(styles).toContain('align-content: start;');
  expect(styles).toContain('min-height: 2.75rem;');
 });
});

describe("minimum visible tablet workspace", () => {
  it("falls back when a small landscape tablet loses usable control space", () => {
    expect(decide({width:800,height:600,visibleHeight:450})).toBe("none");
    expect(decide({width:800,height:600,visibleHeight:550})).toBe("landscape");
    expect(decide({width:800,height:600,visibleHeight:600})).toBe("landscape");
    expect(decide({width:600,height:800,visibleWidth:470})).toBe("none");
    expect(decide({width:600,height:800,visibleWidth:600})).toBe("portrait");
  });
});

describe("tablet and fold touch accessibility",()=>{
 it("keeps Settings controls and Editor tabs at a usable minimum size only in tablet/fold workspaces",()=>{
  const styles=readFileSync("src/styles.css","utf8");
  expect(styles).toContain(':root[data-tablet-layout="portrait"]:not([data-separating-fold="true"]) .settings-fold-workspace :is(button,select,[role="switch"])');
  expect(styles).toContain(':root[data-tablet-layout="landscape"]:not([data-separating-fold="true"]) .settings-fold-workspace :is(button,select,[role="switch"])');
  expect(styles).toContain('[data-fold-workspace="pane"] .settings-fold-workspace :is(button,select,[role="switch"])');
  expect(styles).toContain('.editor-fold-workspace .editor-tab');
  expect(styles).toContain('min-height: 2.75rem;');
  expect(styles).toContain('[data-fold-workspace="pane"] .editor-fold-workspace [role="tablist"]');
  expect(styles).toContain('flex: 1 1 2.75rem;');
  expect(styles).toContain('overflow-wrap: anywhere;');
 });
});

it("keeps the large-screen editor side tools and full-width timeline in the same mounted workspace",()=>{
 const styles=readFileSync("src/styles.css","utf8");
 const editor=readFileSync("src/components/multicam/EditorPro.tsx","utf8");
 const layout=styles.slice(styles.indexOf("/* Large, single-pane landscape workspace:"));
 expect(layout).toContain("@media (min-width: 1100px)");
 expect(layout).toContain(':root[data-tablet-layout="landscape"]:not([data-separating-fold="true"])');
 expect(layout).toContain("grid-template-columns: minmax(0, 1fr) minmax(320px, 36%)");
 expect(layout).toContain("grid-column: 2; grid-row: 1 / 4;");
 expect(layout).toContain("grid-column: 1 / -1;");
 expect(layout).toContain("grid-row: 4;");
 for(const cls of ["editor-adaptive-workspace","editor-monitor-block","editor-transport","editor-zoom-controls","editor-timeline-block","editor-timeline-tools","editor-side-tools"])
  expect(editor).toContain(cls);
 expect(editor.match(/ref=\{monRef\}/g)).toHaveLength(1);
 expect(editor.match(/ref=\{tlRef\}/g)).toHaveLength(1);
});

it("gives advanced diagnostics the full tablet Settings width without creating a second pane or mount",()=>{
 const styles=readFileSync("src/styles.css","utf8");
 const rule=styles.slice(styles.indexOf("/* The diagnostic tools are a workspace"));
 expect(rule).toContain('data-tablet-layout="portrait"]:not([data-separating-fold="true"])');
 expect(rule).toContain('data-tablet-layout="landscape"]:not([data-separating-fold="true"])');
 expect(rule).toContain("grid-column: 1 / -1;");
 expect(rule).toContain("@media (min-width: 760px)");
 expect(rule).toContain("grid-template-columns: repeat(2, minmax(0, 1fr));");
 expect(rule).toContain("flex-wrap: wrap;");
 const settings=readFileSync("src/components/multicam/SettingsTab.tsx","utf8");
 expect(settings.match(/<NativeRecordingPanel /g)).toHaveLength(1);
 expect(settings.match(/<CameraDiagnostics /g)).toHaveLength(1);
});

it("keeps the long diagnostic mode plan two-column only in single-pane tablets",()=>{
 const css=readFileSync("src/styles.css","utf8");
 const rule=css.slice(css.indexOf("/* Long diagnostic mode plans"));
 expect(rule).toContain('data-tablet-layout="portrait"]:not([data-separating-fold="true"])');
 expect(rule).toContain('data-tablet-layout="landscape"]:not([data-separating-fold="true"])');
 expect(rule).toContain("grid-template-columns:repeat(2,minmax(0,1fr))");
 expect(readFileSync("src/components/multicam/NativeRecordingPanel.tsx","utf8")).toContain('className="diagnostic-plan-grid"');
});

it("keeps high-speed diagnostic controls bounded in tablet and fold workspaces",()=>{
 const rule=readFileSync("src/styles.css","utf8").split("/* Long high-speed mode labels")[1]!;
 expect(rule).toContain('[data-fold-workspace="pane"] .high-speed-diagnostic-actions');
 expect(rule).toContain('data-tablet-layout="landscape"]:not([data-separating-fold="true"])');
 expect(rule).toContain("min-height:2.75rem");
 expect(rule).toContain("grid-column:1/-1");
 expect(readFileSync("src/components/multicam/CameraDiagnostics.tsx","utf8")).toContain("high-speed-diagnostic-actions");
});

it("keeps camera catalogue cards in one measured fold pane and two columns only on wider tablets",()=>{
 const css=readFileSync("src/styles.css","utf8").split("/* Camera catalogue cards")[1]!;
 expect(css).toContain('[data-fold-workspace="pane"] .camera-diagnostic-catalog-grid button');
 expect(css).toContain('data-tablet-layout="landscape"]:not([data-separating-fold="true"])');
 expect(css).toContain("grid-template-columns:minmax(0,1fr)");
 expect(css).toContain("grid-template-columns:repeat(2,minmax(0,1fr))");
 expect(readFileSync("src/components/multicam/CameraDiagnostics.tsx","utf8")).toContain('className="camera-diagnostic-catalog-grid"');
});

it("returns to compact controls during pinch zoom and restores tablet layout afterwards",()=>{
 const base={width:1280,height:800,visibleWidth:1100,visibleHeight:690};
 expect(decide({...base,visibleScale:1})).toBe("landscape");
 expect(decide({...base,visibleScale:1.2})).toBe("none");
 expect(decide({...base,visibleScale:NaN})).toBe("landscape");
 expect(decide({...base,visibleScale:1,reportedFoldCount:1})).toBe("none");
});


it("keeps actual camera declaration actions accessible on tablets and within one fold pane",()=>{
 const css=readFileSync("src/styles.css","utf8").split("/* Exact declaration controls")[1]!;
 expect(css).toContain('[data-fold-workspace="pane"] .encoder-declaration-grid');
 expect(css).toContain('grid-template-columns:repeat(2,minmax(0,1fr))');
 expect(css).toContain("min-height:2.75rem");
 expect(css).toContain("overflow-wrap:anywhere");
 expect(readFileSync("src/components/multicam/CameraDiagnostics.tsx","utf8")).toContain('className="encoder-declaration-grid"');
});


it("extends the same editor workspace to mid-size landscape tablets without crossing real fold hinges",()=>{
 const rule=readFileSync("src/styles.css","utf8").split("/* Compact landscape tablets")[1]!;
 expect(rule).toContain("@media (min-width:960px) and (max-width:1099px)");
 expect(rule).toContain('data-tablet-layout="landscape"]:not([data-separating-fold="true"])');
 expect(rule).toContain("minmax(260px,34%)");expect(rule).toContain("grid-row:1/4");
 expect(rule).toContain("grid-column:1/-1");expect(rule).toContain("overflow-y:auto");
});


it("scales the recording controls to actual visible tablet width without claiming a fold pane",()=>{
 expect(tabletCameraRailWidth("landscape",800)).toBe(208);
 expect(tabletCameraRailWidth("landscape",1920)).toBe(360);
 expect(tabletCameraRailWidth("landscape",600)).toBe(200);
 expect(tabletCameraRailWidth("portrait",800)).toBeNull();
 expect(tabletCameraRailWidth("none",400)).toBeNull();
 expect(tabletCameraRailWidth("landscape",NaN)).toBeNull();
});


it("keeps narrow partially obscured landscape windows out of the two-column camera layout",()=>{
 expect(decide({width:800,height:600,visibleWidth:550,visibleHeight:550})).toBe("none");
 expect(decide({width:800,height:600,visibleWidth:600,visibleHeight:550})).toBe("landscape");
 expect(decide({width:800,height:600,visibleWidth:800,visibleHeight:600,reportedFoldCount:1})).toBe("none");
});

it("uses compact controls when a real zoomed-out viewport no longer maps one-to-one to Android coordinates",()=>{
 const base={width:1280,height:800,visibleWidth:1280,visibleHeight:800};
 expect(decide({...base,visibleScale:.7})).toBe("none");expect(decide({...base,visibleScale:1})).toBe("landscape");
 expect(decide({...base,visibleScale:0})).toBe("landscape");
});

it("falls back from portrait or square tablet when the visible pane is too narrow, then recovers",()=>{
 for(const base of [{width:600,height:800},{width:800,height:800}]){
  expect(decide({...base,visibleWidth:550})).toBe("none");
  expect(decide({...base,visibleWidth:600})).toBe("portrait");
 }
});

it("does not retain a wide camera rail during the transition into a narrow visible window",()=>{
 expect(tabletCameraRailWidth("landscape",599)).toBeNull();
 expect(tabletCameraRailWidth("landscape",600)).toBe(200);
});

it("keeps compact controls while a pre-rotation or disjoint viewport report is stale",()=>{
 const base={width:800,height:600,visibleWidth:800,visibleHeight:600,visibleOffsetLeft:0,visibleOffsetTop:0};
 expect(decide({...base,visibleWidth:1280})).toBe("none");expect(decide({...base,visibleOffsetTop:50})).toBe("none");expect(decide(base)).toBe("landscape");
 expect(decide({...base,visibleWidth:700,visibleOffsetLeft:100})).toBe("landscape");
});

it("bounds the tablet editor tools by measured visible height instead of the obscured layout viewport",()=>{
 const css=readFileSync("src/styles.css","utf8");
 expect(css).toContain("max-height:var(--tablet-tools-max-height, 60vh)");
 expect(css).toContain("max-height:var(--tablet-small-tools-max-height, 50vh)");
});

it("uses compact tablet controls for corrupt negative viewport dimensions and recovers",()=>{
 const base={width:800,height:600,visibleWidth:800,visibleHeight:600,visibleScale:1};
 for(const bad of [{visibleWidth:-1},{visibleHeight:-1},{visibleScale:-1}])expect(decide({...base,...bad})).toBe("none");
 expect(decide(base)).toBe("landscape");
 expect(decide({...base,visibleWidth:0})).toBe("landscape");
});

it("centers tablet navigation inside measured visible geometry and restores ordinary controls on compact windows",()=>{
 expect(tabletNavigationBounds("landscape",0,1280)).toEqual({left:220,width:840});
 expect(tabletNavigationBounds("portrait",100,700)).toEqual({left:100,width:700});
 expect(tabletNavigationBounds("landscape",120,960)).toEqual({left:180,width:840});
 expect(tabletNavigationBounds("none",0,800)).toBeNull();
 expect(tabletNavigationBounds("portrait",0,599)).toBeNull();
});

it("contains the full tablet Settings grid and advanced tools within the visible workspace",()=>{
 expect(tabletSettingsBounds("portrait",100,700)).toEqual({left:100,width:700,columns:1});
 expect(tabletSettingsBounds("landscape",120,1000)).toEqual({left:120,width:1000,columns:2});
 expect(tabletSettingsBounds("landscape",0,1920)).toEqual({left:400,width:1120,columns:2});
 expect(tabletSettingsBounds("none",0,800)).toBeNull();
 const css=readFileSync("src/styles.css","utf8");
 expect(css).toContain("width:var(--tablet-settings-width,100%)");
 expect(css).toContain("margin-left:var(--tablet-settings-left,auto)");
 expect(css).toContain("grid-template-columns:var(--tablet-settings-columns,minmax(0,1fr))");
});

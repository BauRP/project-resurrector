import { Capacitor, registerPlugin, type PluginListenerHandle } from "@capacitor/core";
import { FOLD_EVENT, rememberActiveFoldSnapshot, forgetActiveFoldSnapshot } from "./fold-recording-evidence";
import { tabletLayoutForWindow, tabletCameraRailWidth, tabletEditorMonitorWidth, tabletSettingsBounds, tabletNavigationBounds } from "./tablet-layout";
export interface FoldFeature {
  leftPx: number; topPx: number; rightPx: number; bottomPx: number;
  orientation: string; state: string; occlusion: string; separating: boolean;
}
export interface DisplayTopology {
  widthPx: number; heightPx: number; widthDp: number; heightDp: number;
  density: number; revision: number; posture: "reported" | "unknown";
  source: string; foldingFeatures: FoldFeature[];
  /** Explicit Android Configuration.isScreenRound, never inferred from size. */
  screenRound?: boolean;
  /** Native accessibility preference; layout signal only, not a second text zoom. */
  fontScale?: number;
  systemInsetsPx?: { left: number; top: number; right: number; bottom: number };
  /** Measured WebView rectangle in DecorView-relative WINDOW px. Hinges
   * use the same coordinate system. Not dp or CSS pixels. */
  webViewBoundsPx?: { left: number; top: number; right: number; bottom: number };
}
interface NativeBridge {
  getState(): Promise<DisplayTopology>;
  startObserving(options: { ownerId: string }): Promise<DisplayTopology>;
  stopObserving(options: { ownerId: string }): Promise<void>;
  addListener(eventName: "topologyChanged", listener: (info: DisplayTopology) => void): Promise<PluginListenerHandle>;
}
const NativeDisplay = registerPlugin<NativeBridge>("DisplayTopology");
// DOM fold layout properties belong to the newest mounted adaptation only.
// Old React teardown must not clear a newer screen's measured pane styles.
let activeAdaptation: symbol | null = null;
type Split = "vertical" | "horizontal" | "none";
type Region = { left: number; top: number; width: number; height: number };
/** Ignore transient zero, negative and non-finite WebView dimensions.
 * In particular never feed "NaNpx" into the CSS layout after a fold.
 */
/** Conservative rectangle inside the circle of the measured round window.
 * Convert native bounds through the actual WebView origin; do not assume
 * that a keyboard, inset or cropped external display has the same origin.
 * A one-pixel margin avoids a fractional CSS corner touching the circle. */
export function roundDisplaySafeBounds(topology:DisplayTopology|null,cssWidth:number,cssHeight:number):Region|null {
  if(topology?.screenRound!==true||!Array.isArray(topology.foldingFeatures)||
    topology.foldingFeatures.some(f=>f?.separating===true)||
    topology.source==="android-windowmanager-feature-overflow")return null;
  const w=topology.widthPx,h=topology.heightPx,b=topology.webViewBoundsPx;
  if(!b||![w,h,cssWidth,cssHeight,b.left,b.top,b.right,b.bottom].every(Number.isFinite)||
    w<=0||h<=0||cssWidth<=0||cssHeight<=0||
    b.left<0||b.top<0||b.right>w||b.bottom>h||b.right<=b.left||b.bottom<=b.top)return null;
  // Use the smaller diameter, so a non-square window is conservative.
  const half=Math.min(w,h)/(2*Math.SQRT2);
  const sx=cssWidth/(b.right-b.left),sy=cssHeight/(b.bottom-b.top);
  const left=Math.ceil(Math.max(0,(w/2-half-b.left)*sx))+1;
  const top=Math.ceil(Math.max(0,(h/2-half-b.top)*sy))+1;
  const right=Math.floor(Math.min(cssWidth,(w/2+half-b.left)*sx))-1;
  const bottom=Math.floor(Math.min(cssHeight,(h/2+half-b.top)*sy))-1;
  if(![left,top,right,bottom].every(Number.isFinite)||right<=left||bottom<=top)return null;
  return {left,top,width:right-left,height:bottom-top};
}
export function safeViewportDimension(value: number): number | null {
  return Number.isFinite(value) && value > 0 ? value : null;
}
/** Keep invalid transient CSS viewport readings from clearing a valid
 * fold layout while Android resizes an Activity.
 */
export function retainedViewportDimension(incoming: number, previous: number | null): number | null {
  return safeViewportDimension(incoming) ?? previous;
}
export function windowClass(width: number) {
  // Do not advertise a huge foldable layout for a temporarily invalid width.
  if (!Number.isFinite(width) || width <= 0) return "compact";
  return width < 600 ? "compact" : width < 840 ? "medium" : width < 1200 ? "expanded" : width < 1600 ? "large" : "extra-large";
}
const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));
/** Do not subscribe to expensive subtree mutations for malformed OEM folds. */
export function hasPlausibleSeparatingHinge(topology: DisplayTopology | null): boolean {
  if (!topology || !Array.isArray(topology.foldingFeatures) ||
      topology.foldingFeatures.length > 32 ||
      !Number.isFinite(topology.widthPx) || topology.widthPx <= 0 ||
      !Number.isFinite(topology.heightPx) || topology.heightPx <= 0) return false;
  if (topology.source === "android-windowmanager-feature-overflow") return false;
  const bounds = topology.webViewBoundsPx;
  if (bounds && (![
    bounds.left, bounds.top, bounds.right, bounds.bottom,
  ].every(Number.isFinite) || bounds.left < 0 || bounds.top < 0 ||
    bounds.right > topology.widthPx || bounds.bottom > topology.heightPx ||
    bounds.right <= bounds.left || bounds.bottom <= bounds.top)) return false;
  return topology.foldingFeatures.some(feature => feature && feature.separating &&
    typeof feature.orientation === "string" &&
    typeof feature.occlusion === "string" && /^(full|none)$/i.test(feature.occlusion) &&
    /^(vertical|horizontal)$/i.test(feature.orientation) &&
    [feature.leftPx, feature.topPx, feature.rightPx, feature.bottomPx].every(Number.isFinite) &&
    feature.leftPx >= 0 && feature.topPx >= 0 &&
    feature.rightPx >= feature.leftPx && feature.bottomPx >= feature.topPx &&
    feature.rightPx <= topology.widthPx && feature.bottomPx <= topology.heightPx &&
    // Partial creases and hinges outside the active app window do not
    // require costly subtree observation: they do not split its usable panes.
    (/vertical/i.test(feature.orientation)
      ? Math.max(0, Math.min(feature.bottomPx, bounds?.bottom ?? topology.heightPx) -
          Math.max(feature.topPx, bounds?.top ?? 0)) >=
          ((bounds?.bottom ?? topology.heightPx) - (bounds?.top ?? 0)) * 0.85 &&
        feature.leftPx > (bounds?.left ?? 0) &&
        feature.rightPx < (bounds?.right ?? topology.widthPx)
      : Math.max(0, Math.min(feature.rightPx, bounds?.right ?? topology.widthPx) -
          Math.max(feature.leftPx, bounds?.left ?? 0)) >=
          ((bounds?.right ?? topology.widthPx) - (bounds?.left ?? 0)) * 0.85 &&
        feature.topPx > (bounds?.top ?? 0) &&
        feature.bottomPx < (bounds?.bottom ?? topology.heightPx)));
}

/** Native folding bounds are in physical window pixels; map them to the WebView's actual CSS viewport.
 * Separate only when a feature physically occludes content or reports two logical regions.
 * Ignore unsupported/outside-window hinge geometries instead of inventing a posture.
 */
export function calculateDisplayRegions(topology: DisplayTopology, cssWidth: number, cssHeight: number): { regions: Region[]; split: Split; occluded: boolean; hinges: FoldFeature[] } {
  if (!Number.isFinite(cssWidth) || !Number.isFinite(cssHeight) ||
      cssWidth <= 0 || cssHeight <= 0 || !Number.isFinite(topology.widthPx) ||
      !Number.isFinite(topology.heightPx) || topology.widthPx <= 0 ||
      topology.heightPx <= 0 || !Array.isArray(topology.foldingFeatures) ||
      topology.foldingFeatures.length>32 ||
      topology.source==="android-windowmanager-feature-overflow") {
    return { regions: [], split: "none", occluded: false, hinges: [] };
  }
  // WindowManager reports folding bounds in WINDOW pixels; the browser's
  // CSS origin is instead the top-left of the embedded WebView. The latter
  // can be inset from the DecorView on cover displays or in multi-window.
  // Treat an explicitly corrupted WebView rectangle as unknown geometry,
  // not as permission to place controls over a guessed physical hinge.
  const fullWindow = {left:0,top:0,right:topology.widthPx,bottom:topology.heightPx};
  const reported = topology.webViewBoundsPx;
  const validWebView = !reported || (
    [reported.left,reported.top,reported.right,reported.bottom].every(Number.isFinite) &&
    reported.left >= 0 && reported.top >= 0 &&
    reported.right <= topology.widthPx && reported.bottom <= topology.heightPx &&
    reported.right > reported.left && reported.bottom > reported.top
  );
  if (!validWebView)
    // A malformed measured WebView origin is not evidence of a safe
    // fullscreen pane. Keep the last valid layout until Android reports
    // actual coordinates rather than covering a hinge or control surface.
    return {regions:[],split:"none",occluded:false,hinges:[]};
  const viewport = reported ?? fullWindow;
  const sx = cssWidth / (viewport.right - viewport.left);
  const sy = cssHeight / (viewport.bottom - viewport.top);
  // Refuse malformed native values that would produce infinite CSS positions.
  if (!Number.isFinite(sx) || !Number.isFinite(sy) || sx <= 0 || sy <= 0)
    return { regions: [], split:"none", occluded:false, hinges:[] };
  let regions: Region[] = [{ left: 0, top: 0, width: cssWidth, height: cssHeight }];
  let split: Split = "none";
  let occluded = false;
  const usedHinges: FoldFeature[] = [];
  // Some foldable OEMs emit the same geometry more than once in one
  // WindowManager update. Deduplicate *identical* reports before pane
  // calculation so duplicate callbacks cannot amplify layout work.
  const seenFoldGeometry = new Set<string>();
  const hinges = topology.foldingFeatures.filter(f => f && typeof f === "object" && f.separating &&
    typeof f.orientation === "string" &&
    /^(vertical|horizontal)$/i.test(f.orientation) &&
    typeof f.occlusion === "string" && /^(full|none)$/i.test(f.occlusion) &&
    [f.leftPx, f.rightPx, f.topPx, f.bottomPx].every(Number.isFinite) &&
    f.rightPx >= f.leftPx && f.bottomPx >= f.topPx &&
    f.leftPx >= 0 && f.topPx >= 0 &&
    f.rightPx <= topology.widthPx && f.bottomPx <= topology.heightPx)
    .filter(f => {
      const key = [f.leftPx,f.topPx,f.rightPx,f.bottomPx,
        f.orientation,f.occlusion,f.state].join("|");
      if (seenFoldGeometry.has(key)) return false;
      seenFoldGeometry.add(key);
      return true;
    });
  // Processing order is NOT a physical posture: OEMs may enumerate the
  // exact same perpendicular folds in either order on consecutive callbacks.
  // Canonical geometry prevents fake transitions and unstable pane indices.
  hinges.sort((a, b) =>
    Number(!a.orientation.toUpperCase().includes("VERTICAL")) -
      Number(!b.orientation.toUpperCase().includes("VERTICAL")) ||
    a.leftPx - b.leftPx || a.topPx - b.topPx ||
    a.rightPx - b.rightPx || a.bottomPx - b.bottomPx);
  for (const f of hinges) {
    // Clip a *reported* physical fold to the portion actually occupied by
    // WebView; do not assume it starts at Android window coordinate (0,0).
    // Clamping also handles a full-width hinge partly outside a split window.
    const left = clamp((f.leftPx - viewport.left) * sx, 0, cssWidth);
    const right = clamp((f.rightPx - viewport.left) * sx, 0, cssWidth);
    const top = clamp((f.topPx - viewport.top) * sy, 0, cssHeight);
    const bottom = clamp((f.bottomPx - viewport.top) * sy, 0, cssHeight);
    const vertical = f.orientation.toUpperCase().includes("VERTICAL");
    const full = f.occlusion.toUpperCase().includes("FULL");
    // A fold crease without physical occlusion is not a black line.
    const gap = full ? Math.max(0, vertical ? right - left : bottom - top) : 0;
    let next: Region[] = [];
    for (const region of regions) {
      // A hinge segment only divides a pane if it traverses substantially
      // the *entire* pane on the perpendicular axis. Short decorations,
      // camera cutouts and out-of-window feature bounds never create panes.
      const coversHeight = Math.max(0, Math.min(bottom, region.top + region.height) -
        Math.max(top, region.top)) >= region.height * 0.85;
      const coversWidth = Math.max(0, Math.min(right, region.left + region.width) -
        Math.max(left, region.left)) >= region.width * 0.85;
      if (vertical && coversHeight && left > region.left + 40 && right < region.left + region.width - 40) {
        const a: Region = { ...region, width: left - region.left };
        const b: Region = { left: left + gap, top: region.top, width: region.left + region.width - (left + gap), height: region.height };
        if (a.width > 0 && b.width > 0) { next.push(a, b); split = "vertical"; occluded ||= full; }
        else next.push(region);
      } else if (!vertical && coversWidth && top > region.top + 40 && bottom < region.top + region.height - 40) {
        const a: Region = { ...region, height: top - region.top };
        const b: Region = { left: region.left, top: top + gap, width: region.width, height: region.top + region.height - (top + gap) };
        if (a.height > 0 && b.height > 0) { next.push(a, b); split = "horizontal"; occluded ||= full; }
        else next.push(region);
      } else next.push(region);
    }
    // Malformed OEM feature streams can describe many mutually crossing
    // lines. Never expand an unbounded number of React/CSS pane targets.
    // Ignore only the overflowing feature; keep the last measured safe panes.
    if(next.length>16)continue;
    if (next.length > regions.length) usedHinges.push(f);
    regions = next;
  }
  // Report only features that actually split usable regions.
  // A short/non-crossing hinge cannot be claimed as an active camera pane gap.
  return { regions, split, occluded, hinges: usedHinges };
}


/** Passive geometry evidence; a resize never proves uninterrupted recording. */
export function foldEventDetails(state: DisplayTopology, cssWidth: number, cssHeight: number) {
  const geometry = calculateDisplayRegions(state, cssWidth, cssHeight);
  return {
    revision: state.revision,
    // WindowManager may report identical physical hinges in a different
    // array order. A reordered callback is not a new physical posture.
    posture: [...geometry.hinges]
      .sort((a,b) => a.leftPx - b.leftPx || a.topPx - b.topPx ||
        a.rightPx - b.rightPx || a.bottomPx - b.bottomPx)
      .map(f => f.state).filter(x => typeof x === "string").join(",") || state.posture,
    hingeCount: geometry.hinges.length,
    usableRegions: geometry.regions.length,
    layout: geometry.split,
    // Native revisions may not change when only the WebView viewport changes.
    // WindowManager may reorder two physical hinges between callbacks.
    // Sort measured pane coordinates to avoid fictitious fold events.
    regionGeometry: [...geometry.regions].sort((a,b)=>a.left-b.left || a.top-b.top)
      .map(r => {
        // Round absolute EDGES, not origin and size independently.
        // Fractional WebView-to-window scaling otherwise creates a fake 1px
        // overlap between genuinely adjacent panes, invalidating the fold
        // passport and allowing an obsolete layout to persist.
        const left=Math.round(r.left), top=Math.round(r.top);
        const right=Math.round(r.left+r.width), bottom=Math.round(r.top+r.height);
        return [left,top,Math.max(0,right-left),Math.max(0,bottom-top)].join(",");
      }).join(";"),
  };
}

/** Intersect an actual pane with the camera container (below its persistent
 * header). Blindly clamping a negative top coordinate to zero would extend
 * the preview across an occluding horizontal hinge.
 */
export function clipFoldPaneToCamera(
  pane: Region, camera: Region,
): Region | null {
  if (![pane.left,pane.top,pane.width,pane.height,
         camera.left,camera.top,camera.width,camera.height].every(Number.isFinite) ||
      pane.width<=0 || pane.height<=0 || camera.width<=0 || camera.height<=0)
    return null;
  const left=Math.max(pane.left,camera.left), top=Math.max(pane.top,camera.top);
  const right=Math.min(pane.left+pane.width,camera.left+camera.width);
  const bottom=Math.min(pane.top+pane.height,camera.top+camera.height);
  return right>left&&bottom>top?{left,top,width:right-left,height:bottom-top}:null;
}

/** For vertical folds use actual intersections with the camera container.
 * In a three-pane window a narrow third pane must not extend a two-pane
 * control dock across the second hinge. No synthetic panels or camera reopen. */
export function verticalFoldCameraLayout(regions:readonly Region[],camera:Region):{kind:"side"|"tri"|"single";preview:Region;hud:Region;controls:Region}|null{
 if(regions.length<2||regions.length>3)return null;
 const panes=regions.map(p=>clipFoldPaneToCamera(p,camera)).filter((p):p is Region=>p!==null).sort((a,b)=>a.left-b.left);
 if(!panes.length)return null;
 const aligned=panes.every(p=>Math.abs(p.top-panes[0]!.top)<4&&Math.abs(p.height-panes[0]!.height)<4);
 if(!aligned)return null;
 // Slightly offset OEM pane edges may be reported as aligned. Use their
 // common vertical intersection so no CSS child can escape its own pane.
 const commonTop=Math.max(...panes.map(p=>p.top));
 const commonBottom=Math.min(...panes.map(p=>p.top+p.height));
 if(commonBottom<=commonTop)return null;
 for(const pane of panes){pane.top=commonTop;pane.height=commonBottom-commonTop;}
 const usable=(p:Region,width:number)=>p.width>=width&&p.height>=260;
 const first=panes[0],second=panes[1],third=panes[2];
 if(first&&second&&third&&usable(first,260)&&usable(second,230)&&usable(third,230))
  return {kind:"tri",preview:first,hud:second,controls:third};
 for(let i=0;i<panes.length-1;i++){
  const preview=panes[i]!,controls=panes[i+1]!;
  if(usable(preview,260)&&usable(controls,230))return {kind:"side",preview,hud:controls,controls};
 }
 // One visible pane or no sufficiently wide pair: all camera children stay
 // in one real region without altering the camera-screen measurement itself.
 const single=[...panes].sort((a,b)=>b.width*b.height-a.width*a.height||a.left-b.left)[0]!;
 return {kind:"single",preview:single,hud:single,controls:single};
}

/** A horizontal separating fold must use clipped camera content, not the
 * height of the full Android panel. Prefer two usable stacked regions;
 * otherwise retain one measured region with compact recording controls. */
export function horizontalFoldCameraLayout(regions:readonly Region[],camera:Region):{kind:"tabletop"|"single";preview:Region;hud:Region;controls:Region}|null{
 if(regions.length!==2)return null;
 const panes=regions.map(p=>clipFoldPaneToCamera(p,camera)).filter((p):p is Region=>p!==null).sort((a,b)=>a.top-b.top);
 const upper=panes[0],lower=panes[1];
 if(!upper)return null;
 if(lower&&Math.abs(upper.left-lower.left)<4&&Math.abs(upper.width-lower.width)<4&&upper.top+upper.height<=lower.top+1&&upper.height>=170&&lower.height>=170)
  return {kind:"tabletop",preview:upper,hud:upper,controls:lower};
 const single=[...panes].sort((a,b)=>b.width*b.height-a.width*a.height||a.top-b.top)[0]!;
 return {kind:"single",preview:single,hud:single,controls:single};
}

/** Restrict editor/settings to the *intersection* of reported WindowManager
 * panes and the currently visible content viewport, on BOTH axes.
 * Otherwise a lower tabletop pane can be selected by area while its UI still
 * crosses the physical horizontal hinge.
 */
export function selectSafeFoldWorkspace(
  regions:Region[], contentBounds:Region,
  minWidth=300,minHeight=220,previous?:Region|null,
):Region|null {
  if(regions.length<2)return null;
  const usable=regions.map(region=>clipFoldPaneToCamera(region,contentBounds))
    .filter((region):region is Region=>region!==null &&
      region.width>=minWidth && region.height>=minHeight);
  usable.sort((a,b)=>b.width*b.height-a.width*a.height||a.top-b.top||a.left-b.left);
  const largest=usable[0];
  if(!largest||!previous)return largest??null;
  // Keep the current measured pane during small geometry changes, but
  // immediately switch if it is no longer usable or materially smaller.
  const overlap=(region:Region)=>{
    const intersection=clipFoldPaneToCamera(region,previous);
    return intersection?intersection.width*intersection.height:0;
  };
  const retained=usable.filter(region=>overlap(region)>=region.width*region.height*.6)
    .sort((a,b)=>overlap(b)-overlap(a))[0];
  return retained&&retained.width*retained.height>=largest.width*largest.height*.85?retained:largest;
}

/** Constrain editor/settings to the portion visible above the Android
 * software keyboard. VisualViewport may be offset during zoom/keyboard
 * transitions; do not treat its height alone as a screen-origin rectangle.
 * Camera2 and the underlying physical hinge mapping remain unchanged.
 */
export function foldVisibleContentBounds(
  shell:Region, content:Region, headerBottom:number,
  visual:{offsetLeft?:number;offsetTop:number;width?:number;height:number}|null|undefined,
):Region {
  const safeVisual=!!visual && Number.isFinite(visual.offsetTop) &&
    Number.isFinite(visual.height) && visual.height>0;
  // Rotation/keyboard updates can temporarily invalidate just one axis.
  // Retain the other valid restriction independently, with no invented hinge.
  const safeVisualX=!!visual && Number.isFinite(visual.offsetLeft) &&
    Number.isFinite(visual.width) && visual.width!>0;
  const top=Math.max(shell.top,content.top,Number.isFinite(headerBottom)?headerBottom:content.top,
    safeVisual?visual!.offsetTop:content.top);
  const bottom=Math.min(shell.top+shell.height,content.top+content.height,
    safeVisual?visual!.offsetTop+visual!.height:content.top+content.height);
  const left=Math.max(shell.left,content.left,
    safeVisualX ? visual!.offsetLeft! : content.left);
  const right=Math.min(shell.left+shell.width,content.left+content.width,
    safeVisualX ? visual!.offsetLeft!+visual!.width! : content.left+content.width);
  // A temporarily disjoint visible viewport has zero usable area. Keep
  // even its empty origin within the app shell, never outside the pane.
  return {left:Math.min(shell.left+shell.width,left),top:Math.min(shell.top+shell.height,top),width:Math.max(0,right-left),height:Math.max(0,bottom-top)};
}

/** Dialogs are fixed relative to the transformed app shell, not the entire
 * browser viewport. Intersect the actual visible area then translate it. */
export function shellRelativeDialogBounds(shell:Region,visible:Region):Region{
 const left=Math.max(shell.left,visible.left),top=Math.max(shell.top,visible.top);
 const right=Math.min(shell.left+shell.width,visible.left+visible.width);
 const bottom=Math.min(shell.top+shell.height,visible.top+visible.height);
 return {left:Math.min(shell.width,Math.max(0,left-shell.left)),top:Math.min(shell.height,Math.max(0,top-shell.top)),width:Math.max(0,right-left),height:Math.max(0,bottom-top)};
}

/** Fit navigation into the same actual pane as the non-camera workspace.
 * The content region already excludes the ordinary bottom dock; reserve
 * additional space only when the relocated dock overlaps that content.
 */
export function foldWorkspaceNavigation(regions:readonly Region[],workspace:Region,shell:Region,visible:Region,navHeight:number):{bottom:number;height:number;contentHeight:number}|null{
  if(!Number.isFinite(navHeight)||navHeight<=0)return null;
  const pane=regions.find(region=>{
    const overlap=clipFoldPaneToCamera(region,workspace);
    return overlap!==null&&Math.abs(overlap.width-workspace.width)<1&&Math.abs(overlap.height-workspace.height)<1;
  });
  if(!pane)return null;
  const safeShell=clipFoldPaneToCamera(shell,visible);
  const bounds=safeShell?clipFoldPaneToCamera(pane,safeShell):null;
  if(!bounds)return null;
  const bottom=bounds.top+bounds.height;
  const height=Math.min(navHeight,bounds.height);
  return {bottom:Math.max(0,shell.top+shell.height-bottom),height,
    contentHeight:Math.max(0,Math.min(workspace.height,bottom-height-workspace.top))};
}

/** True four-pane camera workstation only with four actual usable regions
 * forming a 2x2 grid. No synthetic sections or device-name heuristics.
 */
export function fourPaneCameraLayout(regions: Region[]): {
  preview: Region; hud: Region; settings: Region; controls: Region;
} | null {
  if(regions.length!==4 || regions.some(r=>![r.left,r.top,r.width,r.height]
    .every(Number.isFinite) || r.width<220 || r.height<170))return null;
  const byRow=[...regions].sort((a,b)=>a.top-b.top||a.left-b.left);
  // Tiny measured Y differences must not swap the left and right roles.
  const [topLeft,topRight]=byRow.slice(0,2).sort((a,b)=>a.left-b.left);
  const [bottomLeft,bottomRight]=byRow.slice(2).sort((a,b)=>a.left-b.left);
  if(!topLeft||!topRight||!bottomLeft||!bottomRight)return null;
  const near=(x:number,y:number)=>Math.abs(x-y)<4;
  const ordered=topLeft.left<topRight.left && bottomLeft.left<bottomRight.left &&
    topLeft.top<bottomLeft.top && topRight.top<bottomRight.top;
  if(!ordered ||
     !near(topLeft.top,topRight.top) ||
     !near(bottomLeft.top,bottomRight.top) ||
     !near(topLeft.left,bottomLeft.left) ||
     !near(topRight.left,bottomRight.left) ||
     !near(topLeft.width,bottomLeft.width) ||
     !near(topRight.width,bottomRight.width) ||
     topLeft.left+topLeft.width>topRight.left ||
     bottomLeft.left+bottomLeft.width>bottomRight.left ||
     topLeft.top+topLeft.height>bottomLeft.top+4 ||
     topRight.top+topRight.height>bottomRight.top+4) return null;
  return {preview:topLeft,hud:topRight,settings:bottomLeft,controls:bottomRight};
}

/** A mixed/undersized fold must never fall back to a full-screen camera
 * across an occluding hinge. Choose one real, measured pane instead. */
export function singleFoldCameraLayout(regions:readonly Region[],camera:Region):{kind:"single";preview:Region;hud:Region;controls:Region}|null{
  const pane=regions.map(p=>clipFoldPaneToCamera(p,camera))
    .filter((p):p is Region=>p!==null)
    .sort((a,b)=>b.width*b.height-a.width*a.height||a.top-b.top||a.left-b.left)[0];
  return pane?{kind:"single",preview:pane,hud:pane,controls:pane}:null;
}

/** Emits when something OBSERVABLE changed or a newer native revision must
 * advance the recording journal's chronology watermark. Purely repeating the
 * same revision and pane layout is not a new event.
 */
export function shouldPublishFoldObservation(
  previousSignature: string, previousRevision: number,
  nextSignature: string, nextRevision: number,
): boolean {
  return nextSignature !== previousSignature || nextRevision > previousRevision;
}

export function startDisplayAdaptation(): () => void {
  const token = Symbol("display-adaptation");
  activeAdaptation = token;
  let disposed = false, lastRevision = -1;
  // Independent native leases prevent a slow old tab cleanup from stopping
  // the new tab's WindowManager observer.
  const ownerId = "fold-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2);
  let lastFoldSignature = "";
  let lastFoldRevision = -1;
  let listener: PluginListenerHandle | undefined;
  let lastNative: DisplayTopology | null = null;
  let refreshFrame = 0;
  let workspaceTarget:Element|null=null;
  let workspaceYOffset=0;
  let previousWorkspace:Region|null=null;
  const root = document.documentElement;
  // A no-op CSS write can trigger layout and another ResizeObserver callback
  // on Android WebView. Only mutate when the computed pane value changes.
  // This keeps every fold/rotation/keyboard layout feature fully active.
  const writeCss = (name: string, value: string) => {
    if (root.style.getPropertyValue(name) !== value) root.style.setProperty(name, value);
  };
  const clearCss = (name: string) => {
    if (root.style.getPropertyValue(name) !== "") root.style.removeProperty(name);
  };
  const roundVars=["--round-safe-left","--round-safe-top","--round-safe-width","--round-safe-height"];
  const clearRoundLayout=()=>{delete root.dataset["roundDisplay"];for(const name of roundVars)clearCss(name);};
  const clearLargeText=()=>{delete root.dataset["largeText"];};
  const helpAxes=["left","top","width","height"] as const;
  const publishHelpBounds=(bounds:Region)=>{
    for(const axis of helpAxes)writeCss("--help-safe-"+axis,bounds[axis]+"px");
  };
  const clearCompactControls=()=>{
    delete root.dataset["compactControls"];
    delete root.dataset["stackedCaptureControls"];
  };
  const publishCompactControls=(bounds:Region)=>{
    // Use the actual visible pane, not the physical device or its name.
    if(bounds.width<360||bounds.height<=280){
      if(root.dataset["compactControls"]!=="true")root.dataset["compactControls"]="true";
      // Below 220px the two side groups and wider central shutter group
      // cannot reliably share a three-column grid with 44px touch targets.
      if(bounds.width<220){
        if(root.dataset["stackedCaptureControls"]!=="true")root.dataset["stackedCaptureControls"]="true";
      }else delete root.dataset["stackedCaptureControls"];
    }else clearCompactControls();
  };
  let helpFallback:Region|null=null;
  let compactFallback:Region|null=null;
  const width = () => window.innerWidth;
  const height = () => window.innerHeight;
  let lastGoodWidth: number | null = null;
  let lastGoodHeight: number | null = null;
  // Native Android single-screen devices need no repeated fold geometry
  // writes on every ResizeObserver or DOM mutation. Those writes can trigger
  // another reflow while Settings switches themes. Genuine foldables remain
  // on the existing live measurement path.
  // A ResizeObserver notification may be caused by our own CSS variables.
  // Idempotence applies to *all* devices, including emulators whose native
  // WindowManager bridge has not answered yet and real folding devices.
  // A genuine size, tab or native-revision change still recalculates panes.
  let lastMeasurement = "";
  const measure = () => {
    if (disposed || activeAdaptation !== token) return;
    const currentWidth = retainedViewportDimension(width(), lastGoodWidth);
    const currentHeight = retainedViewportDimension(height(), lastGoodHeight);
    if (currentWidth === null || currentHeight === null) return;
    // The CSS viewport alone is insufficient: Android keyboards, inset
    // changes, newly loaded editor panels and unchanged-revision hinges
    // can move the *visible content* without changing window.innerHeight.
    // Include only geometry used by layout(), while deduplicating paint work.
    const viewport = window.visualViewport;
    // Normal phones and Android emulators have no pane split. DOM
    // measurements on every Settings/editor layout can force Chromium
    // style/layout work; only real folding features need these rectangles.
    const hasFoldBounds = hasPlausibleSeparatingHinge(lastNative);
    const scroll = hasFoldBounds ? document.querySelector(".app-scroll")?.getBoundingClientRect() : null;
    const header = hasFoldBounds ? document.querySelector(".app-header")?.getBoundingClientRect() : null;
    const camera = (hasFoldBounds||currentWidth>=600) ? document.querySelector(".camera-screen")?.getBoundingClientRect() : null;
    const foldNavHeight=hasFoldBounds?document.querySelector(".bottom-nav")?.getBoundingClientRect().height:null;
    const restrictedViewport=!!viewport&&((viewport.width>0&&viewport.width<currentWidth)||(viewport.height>0&&viewport.height<currentHeight));
    // Tablet navigation and Settings are positioned inside the app shell,
    // whose width is capped and whose origin can differ from the viewport.
    // Reuse this one measurement for dialog bounds when needed.
    const measuredShell=(restrictedViewport||currentWidth>=600)?document.querySelector(".app-shell")?.getBoundingClientRect():null;
    const dialogShell=restrictedViewport?measuredShell:null;
    const hinges = lastNative?.foldingFeatures.map(f => [
      f.leftPx,f.topPx,f.rightPx,f.bottomPx,f.orientation,f.state,
      f.occlusion,f.separating,
    ]) ?? [];
    const signature = JSON.stringify([
      currentWidth,currentHeight,
      root.dataset["activeMulticamTab"] ?? "",
      lastNative?.revision ?? "pending",
      lastNative?.posture ?? "unknown",
      lastNative?.screenRound,lastNative?.fontScale,lastNative?.webViewBoundsPx,lastNative?.widthPx,lastNative?.heightPx,
      hinges,
      viewport?.offsetTop,viewport?.offsetLeft,
      viewport?.width,viewport?.height,viewport?.scale,
      scroll?.left,scroll?.top,scroll?.width,scroll?.height,
      header?.bottom,camera?.left,camera?.top,camera?.width,camera?.height,foldNavHeight,
      measuredShell?.left,measuredShell?.top,measuredShell?.width,measuredShell?.height,
    ]);
    if (signature === lastMeasurement) return;
    lastMeasurement = signature;
    lastGoodWidth = currentWidth; lastGoodHeight = currentHeight;
    if (root.dataset["windowClass"] !== (windowClass(currentWidth))) root.dataset["windowClass"] = windowClass(currentWidth);
    const full={left:0,top:0,width:currentWidth,height:currentHeight};
    const fontScale=lastNative?.fontScale;
    // WebView already renders system text scaling. Reflow controls instead
    // of multiplying font size again or disabling the accessibility setting.
    if(typeof fontScale==="number"&&Number.isFinite(fontScale)&&fontScale>=1.25&&fontScale<=10){
      if(root.dataset["largeText"]!=="true")root.dataset["largeText"]="true";
    }else clearLargeText();
    const roundBounds=roundDisplaySafeBounds(lastNative,currentWidth,currentHeight);
    const visibleBounds=foldVisibleContentBounds(full,roundBounds??full,0,viewport);
    if(roundBounds){
      root.dataset["roundDisplay"]="true";
      for(const axis of ["left","top","width","height"] as const)writeCss("--round-safe-"+axis,roundBounds[axis]+"px");
    }else clearRoundLayout();
    helpFallback=visibleBounds;
    if(!hasFoldBounds)publishHelpBounds(visibleBounds);
    const usableHeight=visibleBounds.height;
    const windowHeight=usableHeight<480?"short":"regular";
    if(root.dataset["windowHeight"]!==windowHeight)root.dataset["windowHeight"]=windowHeight;
    // One existing RAF measurement drives both tablets and foldables.
    // Never add a second ResizeObserver, a UI subscription or a camera lease.
    let tabletMode = tabletLayoutForWindow({
      width: currentWidth, height: currentHeight,
      visibleHeight: viewport?.height, visibleWidth: viewport?.width,
      visibleScale: viewport?.scale,
      visibleOffsetLeft:viewport?.offsetLeft,visibleOffsetTop:viewport?.offsetTop,
      // Only actual separating features preempt the tablet layout.
      // A flat non-separating fold is one unobstructed usable window.
      reportedFoldCount: lastNative?.foldingFeatures.filter(f => f?.separating === true).length,
      nativeReportValid: lastNative?.source !== "android-windowmanager-feature-overflow",
    });
    // The camera may be narrower/shorter than its containing app shell.
    // Use its actual local rectangle, not the full display's right edge.
    const cameraMeasured=camera&&[camera.left,camera.top,camera.width,camera.height].every(Number.isFinite)&&camera.width>0&&camera.height>0;
    const cameraVisible=cameraMeasured&&camera?shellRelativeDialogBounds(camera,visibleBounds):null;
    if(roundBounds)tabletMode="none";
    if(tabletMode==="landscape"&&cameraVisible&&(cameraVisible.width<600||cameraVisible.height<220))
      tabletMode="none";
    if (root.dataset["tabletLayout"] !== tabletMode)
      root.dataset["tabletLayout"] = tabletMode;
    writeCss("--app-viewport-height", currentHeight + "px");
    const usableWidth=visibleBounds.width;
    writeCss("--app-visible-height",usableHeight+"px");
    writeCss("--app-visible-width",usableWidth+"px");
    // Convert to shell-local coordinates before publishing CSS offsets.
    // Otherwise an ultrawide tablet/window shifts controls by the shell's
    // own margin twice and can clip their last column.
    const tabletBounds=measuredShell&&[measuredShell.left,measuredShell.top,measuredShell.width,measuredShell.height].every(Number.isFinite)&&measuredShell.width>0&&measuredShell.height>0
      ?shellRelativeDialogBounds(measuredShell,visibleBounds):visibleBounds;
    const rail=tabletCameraRailWidth(tabletMode,cameraVisible?.width??tabletBounds.width);
    if(rail!==null)writeCss("--tablet-measured-rail-width",rail+"px");else clearCss("--tablet-measured-rail-width");
    // The tablet controls rail may be narrow even in a wide window.
    // Use its measured width for camera control reflow, not for body dialogs.
    const cameraTab=root.dataset["activeMulticamTab"]==="camera"||
      (!root.dataset["activeMulticamTab"]&&!!camera);
    compactFallback=cameraTab&&rail!==null&&cameraVisible
      ?{...visibleBounds,width:rail,height:cameraVisible.height}:visibleBounds;
    if(!hasFoldBounds)publishCompactControls(compactFallback);
    const cameraVars:Record<string,number>=rail!==null&&cameraVisible?{
      "--tablet-camera-preview-left":cameraVisible.left,
      "--tablet-camera-preview-width":cameraVisible.width-rail,
      "--tablet-camera-controls-left":cameraVisible.left+cameraVisible.width-rail,
      "--tablet-camera-top":cameraVisible.top,
      "--tablet-camera-height":cameraVisible.height,
    }:{};
    for(const name of ["--tablet-camera-preview-left","--tablet-camera-preview-width","--tablet-camera-controls-left","--tablet-camera-top","--tablet-camera-height"]){
      if(name in cameraVars)writeCss(name,cameraVars[name]+"px");else clearCss(name);
    }
    const nav=tabletNavigationBounds(tabletMode,tabletBounds.left,tabletBounds.width);
    if(nav){writeCss("--tablet-nav-left",nav.left+"px");writeCss("--tablet-nav-width",nav.width+"px");}
    else {clearCss("--tablet-nav-left");clearCss("--tablet-nav-width");}
    const settings=tabletSettingsBounds(tabletMode,tabletBounds.left,tabletBounds.width);
    if(settings){
      writeCss("--tablet-settings-columns",settings.columns===2?"repeat(2, minmax(0, 1fr))":"minmax(0, 1fr)");
      writeCss("--tablet-settings-left",settings.left+"px");
      writeCss("--tablet-settings-width",settings.width+"px");
    }else for(const name of ["--tablet-settings-columns","--tablet-settings-left","--tablet-settings-width"])clearCss(name);
    const monitor=tabletEditorMonitorWidth(tabletMode,tabletBounds.width,tabletBounds.height);
    if(monitor!==null){writeCss("--tablet-monitor-max-width",monitor+"px");writeCss("--tablet-tools-max-height",Math.floor(tabletBounds.height*.6)+"px");writeCss("--tablet-small-tools-max-height",Math.floor(tabletBounds.height*.5)+"px");}
    else for(const name of ["--tablet-monitor-max-width","--tablet-tools-max-height","--tablet-small-tools-max-height"])clearCss(name);
    // Publish the actual intersection, not a shifted full-size rectangle.
    const visibleLeft=visibleBounds.left,visibleTop=visibleBounds.top;
    writeCss("--app-visible-left",visibleLeft+"px");
    writeCss("--app-visible-top",visibleTop+"px");
    if(dialogShell&&[dialogShell.left,dialogShell.top,dialogShell.width,dialogShell.height].every(Number.isFinite)&&dialogShell.width>0&&dialogShell.height>0){
      const bounds=shellRelativeDialogBounds(dialogShell,{left:visibleLeft,top:visibleTop,width:usableWidth,height:usableHeight});
      for(const axis of ["left","top","width","height"] as const)writeCss("--app-dialog-"+axis,bounds[axis]+"px");
    }else for(const axis of ["left","top","width","height"])clearCss("--app-dialog-"+axis);
    // Native folding bounds are stable in their own coordinate system, but
    // the CSS viewport and camera region can change independently.
    // Avoid repeatedly publishing identical pane geometry on mutation storms.
    // Actual viewport changes still re-evaluate the latest Android topology.
    if (lastNative && safeViewportDimension(width()) !== null && safeViewportDimension(height()) !== null)
      layout(lastNative);
  };
  const resetUntrustedLayout=()=>{
    // Fail closed: an invalid new window measurement must not leave the old
    // book/tabletop pane coordinates available for an Android TextureView.
    forgetActiveFoldSnapshot(token);
    clearRoundLayout();clearLargeText();clearCompactControls();
    // Invalid topology cannot authorize stale pane placement. A help dialog
    // still needs the current visible window to be dismissible.
    if(helpFallback)publishHelpBounds(helpFallback);else for(const axis of helpAxes)clearCss("--help-safe-"+axis);
    if (root.dataset["tabletLayout"] !== "none") root.dataset["tabletLayout"] = "none";
    clearCss("--tablet-measured-rail-width");for(const name of ["--tablet-camera-preview-left","--tablet-camera-preview-width","--tablet-camera-controls-left","--tablet-camera-top","--tablet-camera-height"])clearCss(name);clearCss("--tablet-settings-columns");
    clearCss("--tablet-settings-left");clearCss("--tablet-settings-width");
    clearCss("--tablet-nav-left");clearCss("--tablet-nav-width");
    for(const name of ["--tablet-monitor-max-width","--tablet-tools-max-height","--tablet-small-tools-max-height"])clearCss(name);
    lastFoldSignature="untrusted";lastFoldRevision=-1;
    // Always clear stale CSS geometry, even after repeated invalid native
    // callbacks. A previous interrupted reset must not preserve pane offsets.
    if (root.dataset["foldWorkspace"] !== ("unknown")) root.dataset["foldWorkspace"]="unknown";
    if (root.dataset["foldInfo"] !== ("unknown")) root.dataset["foldInfo"]="unknown";
    if (root.dataset["foldCount"] !== ("0")) root.dataset["foldCount"]="0";if (root.dataset["foldSplit"] !== ("none")) root.dataset["foldSplit"]="none";
    if (root.dataset["separatingFold"] !== ("false")) root.dataset["separatingFold"]="false";if (root.dataset["occludingFold"] !== ("false")) root.dataset["occludingFold"]="false";
    if (root.dataset["foldRegions"] !== ("0")) root.dataset["foldRegions"]="0";if (root.dataset["foldWorkspace"] !== ("unknown")) root.dataset["foldWorkspace"]="unknown";
    if (root.dataset["cameraSplit"] !== ("none")) root.dataset["cameraSplit"]="none";if (root.dataset["cameraTabletop"] !== ("false")) root.dataset["cameraTabletop"]="false";
    if (root.dataset["foldSurface"] !== ("none")) root.dataset["foldSurface"]="none";
    workspaceTarget=null;workspaceYOffset=0;previousWorkspace=null;
    for(const name of ["--fold-nav-bottom","--fold-nav-height","--fold-content-height"])clearCss(name);
    const vars=["--fold-work-left","--fold-work-width","--fold-work-height","--fold-work-top",
      "--fold-work-y-offset","--camera-left-pane-start","--camera-side-nav-left","--camera-left-pane-width","--camera-right-pane-left",
      "--camera-right-pane-width","--camera-control-pane-left",
      "--camera-control-pane-width","--camera-single-top","--camera-single-height","--camera-upper-top","--camera-upper-height","--camera-lower-top","--camera-lower-height","--camera-tabletop-left","--camera-tabletop-width"];
    for(const pane of ["preview","hud","settings","controls"])
      for(const axis of ["left","top","width","height"])
        vars.push("--camera-quad-"+pane+"-"+axis);
    for(const name of vars)clearCss(name);
    window.dispatchEvent(new CustomEvent(FOLD_EVENT,{detail:{invalid:true}}));
  };
  const layout = (state: DisplayTopology) => {
    if (disposed || activeAdaptation !== token) return;
    const geometry = calculateDisplayRegions(state, width(), height());
    if (!geometry.regions.length){resetUntrustedLayout();return;}
    // Explicit active surface avoids CSS :has(), which is missing from older
    // Android WebViews (including supported legacy Android versions).
    const currentTab = root.dataset["activeMulticamTab"];
    if (root.dataset["foldSurface"] !== (currentTab === "camera" || currentTab === "editor" || currentTab === "settings"
      ? currentTab
      : document.querySelector(".camera-screen") ? "camera" :
        document.querySelector(".editor-fold-workspace") ? "editor" :
        document.querySelector(".settings-fold-workspace") ? "settings" : "none")) root.dataset["foldSurface"] = currentTab === "camera" || currentTab === "editor" || currentTab === "settings"
      ? currentTab
      : document.querySelector(".camera-screen") ? "camera" :
        document.querySelector(".editor-fold-workspace") ? "editor" :
        document.querySelector(".settings-fold-workspace") ? "settings" : "none";
    // A viewport resize can change the usable panes without a fresh native
    // WindowManager revision. Persist real observed transitions during capture.
    const details = foldEventDetails(state, width(), height());
    // Camera sessions outlive layout changes. Only observed geometry is logged;
    // do not restart or reopen Android capture on a fold transition.
    rememberActiveFoldSnapshot(token, details, Date.now());
    const signature = [details.posture, details.hingeCount, details.usableRegions,
      details.layout, details.regionGeometry].join("|");
    // Native revision alone is not a physical transition; the capture journal
    // records visible postures/regions, not OEM bookkeeping callbacks.
    if (shouldPublishFoldObservation(lastFoldSignature, lastFoldRevision, signature, state.revision)) {
      lastFoldSignature = signature;
      lastFoldRevision = Math.max(lastFoldRevision, state.revision);
      // appendFoldTransition deduplicates unchanged physical geometry while
      // advancing the revision watermark to reject later stale native events.
      window.dispatchEvent(new CustomEvent(FOLD_EVENT, { detail: details }));
    }
    if (root.dataset["foldInfo"] !== (state.posture)) root.dataset["foldInfo"] = state.posture;
    // Never present off-window or malformed reported features as active folds.
    if (root.dataset["foldCount"] !== (String(geometry.hinges.length))) root.dataset["foldCount"] = String(geometry.hinges.length);
    if (root.dataset["foldSplit"] !== (geometry.split)) root.dataset["foldSplit"] = geometry.split;
    if (root.dataset["separatingFold"] !== (String(geometry.hinges.length > 0))) root.dataset["separatingFold"] = String(geometry.hinges.length > 0);
    if (root.dataset["occludingFold"] !== (String(geometry.occluded))) root.dataset["occludingFold"] = String(geometry.occluded);
    // Keep all reported hinge bounds: two separate hinges stay two separate features.
    if (root.dataset["foldRegions"] !== (String(geometry.regions.length))) root.dataset["foldRegions"] = String(geometry.regions.length);
    // A single-screen window needs no pane geometry. This short-circuit
    // prevents DOM read/write/ResizeObserver feedback on every Settings
    // expansion, Camera HUD tap or editor panel animation. It preserves
    // genuine fold observations above, including non-separating postures.
    if (geometry.hinges.length === 0) {
      if(helpFallback)publishHelpBounds(helpFallback);
      if(compactFallback)publishCompactControls(compactFallback);
      if (root.dataset["foldWorkspace"] !== "normal") root.dataset["foldWorkspace"] = "normal";
      if (root.dataset["cameraSplit"] !== "none") root.dataset["cameraSplit"] = "none";
      if (root.dataset["cameraTabletop"] !== "false") root.dataset["cameraTabletop"] = "false";
      workspaceTarget = null; workspaceYOffset = 0;previousWorkspace=null;
      for(const name of ["--fold-nav-bottom","--fold-nav-height","--fold-content-height"])clearCss(name);
      const ordinaryVars = [
        "--fold-work-left","--fold-work-width","--fold-work-height",
        "--fold-work-top","--fold-work-y-offset",
        "--camera-left-pane-start","--camera-side-nav-left","--camera-left-pane-width","--camera-right-pane-left","--camera-right-pane-width",
        "--camera-control-pane-left","--camera-control-pane-width",
        "--camera-single-top","--camera-single-height","--camera-upper-top","--camera-upper-height","--camera-lower-top","--camera-lower-height","--camera-tabletop-left","--camera-tabletop-width",
      ];
      for (const pane of ["preview","hud","settings","controls"])
        for (const axis of ["left","top","width","height"])
          ordinaryVars.push("--camera-quad-" + pane + "-" + axis);
      for (const name of ordinaryVars) clearCss(name);
      return;
    }
    // Keep non-camera working surfaces fully inside an available pane if a real
    // hinge cuts across the app window. Unlike camera this region is chosen
    // by usable size rather than a hard-coded left/right position.
    const shell = document.querySelector(".app-shell")?.getBoundingClientRect();
    const scroll = document.querySelector(".app-scroll")?.getBoundingClientRect();
    const header = document.querySelector(".app-header")?.getBoundingClientRect();
    const shellLeft = Number.isFinite(shell?.left) ? shell!.left : 0;
    const shellWidth = Number.isFinite(shell?.width) && shell!.width>0 ? shell!.width : width();
    const contentBounds=foldVisibleContentBounds(
      {left:shellLeft,top:shell?.top??0,width:shellWidth,height:shell?.height??height()},
      {left:scroll?.left??shellLeft,top:scroll?.top??0,
        width:scroll?.width??shellWidth,height:scroll?.height??height()},
      header?.bottom??0,
      window.visualViewport
        ?{offsetLeft:window.visualViewport.offsetLeft,offsetTop:window.visualViewport.offsetTop,width:window.visualViewport.width,height:window.visualViewport.height}
        :null,
    );
    const contentTop=contentBounds.top;
    // Keep the preferred comfortably sized pane. If the keyboard leaves
    // only small visible pieces, use the largest ACTUAL intersected pane and
    // let its contents scroll, never silently span the physical hinge.
    const multiPane = geometry.regions.length > 1;
    const workspace = selectSafeFoldWorkspace(geometry.regions,contentBounds,300,220,previousWorkspace) ??
      (multiPane ? selectSafeFoldWorkspace(geometry.regions,contentBounds,1,1,previousWorkspace) : null);
    previousWorkspace=workspace;
    if (multiPane && !workspace) {
      resetUntrustedLayout();
      return;
    }
    if (root.dataset["foldWorkspace"] !== (workspace ? "pane" : "normal")) root.dataset["foldWorkspace"] = workspace ? "pane" : "normal";
    writeCss("--fold-work-left",Math.max(0,(workspace?.left??contentBounds.left)-shellLeft)+"px");
    writeCss("--fold-work-width",(workspace?.width??contentBounds.width)+"px");
    writeCss("--fold-work-height",(workspace?.height??contentBounds.height)+"px");
    // Fixed descendants of the transformed app shell use shell-relative
    // coordinates. The measured workspace remains in viewport coordinates
    // for pane selection and recording evidence.
    const shellTop=Number.isFinite(shell?.top)?shell!.top:0;
    writeCss("--fold-work-top",Math.max(0,(workspace?.top??contentBounds.top)-shellTop)+"px");
    const shellBounds={left:shellLeft,top:shellTop,width:shellWidth,height:shell?.height??height()};
    const navBounds=workspace&&(currentTab==="editor"||currentTab==="settings")
      ?foldWorkspaceNavigation(geometry.regions,workspace,shellBounds,
        foldVisibleContentBounds(shellBounds,shellBounds,shellTop,window.visualViewport),
        document.querySelector(".bottom-nav")?.getBoundingClientRect().height??0):null;
    if(navBounds){
      writeCss("--fold-nav-bottom",navBounds.bottom+"px");
      writeCss("--fold-nav-height",navBounds.height+"px");
      writeCss("--fold-content-height",navBounds.contentHeight+"px");
    }else for(const name of ["--fold-nav-bottom","--fold-nav-height","--fold-content-height"])clearCss(name);
    const target=currentTab==="editor"?document.querySelector(".editor-fold-workspace"):
      currentTab==="settings"?document.querySelector(".settings-fold-workspace"):
      currentTab==="camera"?document.querySelector(".native-camera-fold-workspace"):
      document.querySelector(".editor-fold-workspace, .settings-fold-workspace, .native-camera-fold-workspace");
    if(target!==workspaceTarget){
      // A newly mounted workspace inherits the previous tab's root CSS
      // offset before its first measurement. Remove it before measuring,
      // so the first layout is correct even without another resize event.
      workspaceTarget=target;workspaceYOffset=0;
      clearCss("--fold-work-y-offset");
    }
    // position:relative top offsets can be measured without accumulating
    // drift through ResizeObserver or repeated fold callbacks.
    const targetTop=target?.getBoundingClientRect().top??contentTop;
    const unshiftedTop=targetTop-workspaceYOffset;
    workspaceYOffset=target&&workspace
      ?Math.max(0,workspace.top-unshiftedTop):0;
    writeCss("--fold-work-y-offset",workspaceYOffset+"px");
    const panes = [...geometry.regions].sort((a,b) => a.left - b.left || a.top - b.top);
    const cameraRect = document.querySelector(".camera-screen")?.getBoundingClientRect();
    const cameraLeft = cameraRect?.left ?? 0;
    const cameraTop = cameraRect?.top ?? 0;
    const cameraBounds: Region = {
      left:cameraLeft,top:cameraTop,
      width:cameraRect?.width??width(),height:cameraRect?.height??height(),
    };
    // Fit the camera inside the visible viewport as well as its DOM box.
    // A keyboard or a shifted multi-window viewport must not leave
    // preview, HUD or recording controls behind an obscured pane.
    const visibleCamera=foldVisibleContentBounds(cameraBounds,cameraBounds,cameraTop,window.visualViewport);
    const horizontal=geometry.split==="horizontal"?horizontalFoldCameraLayout(panes,visibleCamera):null;
    const preferredVertical=geometry.split==="vertical"?verticalFoldCameraLayout(panes,visibleCamera):horizontal?.kind==="single"?horizontal:null;
    // Require all four ACTUAL pane intersections to remain usable after
    // excluding the persistent header and other non-camera window regions.
    const clippedQuadRegions=geometry.hinges.length>=2
      ? geometry.regions.map(p=>clipFoldPaneToCamera(p,visibleCamera))
      : [];
    const quad=clippedQuadRegions.length===4 &&
      clippedQuadRegions.every((r):r is Region=>r!==null)
      ?fourPaneCameraLayout(clippedQuadRegions as Region[]):null;
    const vertical=preferredVertical??(!quad&&horizontal?.kind!=="tabletop"&&geometry.hinges.length>0
      ?singleFoldCameraLayout(panes,visibleCamera):null);
    const cameraSplit=quad?"quad":vertical?.kind??"none";
    if(root.dataset["cameraSplit"]!==cameraSplit)root.dataset["cameraSplit"]=cameraSplit;
    const verticalVars:Record<string,number>=vertical?{
      "--camera-left-pane-start":vertical.preview.left-cameraLeft,
      "--camera-left-pane-width":vertical.preview.width,
      "--camera-right-pane-left":vertical.hud.left-cameraLeft,
      "--camera-right-pane-width":vertical.hud.width,
      "--camera-control-pane-left":vertical.controls.left-cameraLeft,
      "--camera-control-pane-width":vertical.controls.width,
      "--camera-side-nav-left":vertical.controls.left-shellLeft,
      "--camera-single-top":vertical.preview.top-cameraTop,
      "--camera-single-height":vertical.preview.height,
    }:{};
    for(const name of ["--camera-left-pane-start","--camera-left-pane-width","--camera-right-pane-left","--camera-right-pane-width","--camera-control-pane-left","--camera-control-pane-width","--camera-side-nav-left","--camera-single-top","--camera-single-height"]){
      if(vertical&&!quad)writeCss(name,Math.max(0,verticalVars[name]??0)+"px");else clearCss(name);
    }
    // Layout coordinates must be relative to the actual camera container,
    // not the full Android display or the page's top-left origin.
    const quadVars: Record<string, number> = quad ? {
      "--camera-quad-preview-left":quad.preview.left-cameraLeft,
      "--camera-quad-preview-top":quad.preview.top-cameraTop,
      "--camera-quad-preview-width":quad.preview.width,
      "--camera-quad-preview-height":quad.preview.height,
      "--camera-quad-hud-left":quad.hud.left-cameraLeft,
      "--camera-quad-hud-top":quad.hud.top-cameraTop,
      "--camera-quad-hud-width":quad.hud.width,
      "--camera-quad-hud-height":quad.hud.height,
      "--camera-quad-settings-left":quad.settings.left-cameraLeft,
      "--camera-quad-settings-top":quad.settings.top-cameraTop,
      "--camera-quad-settings-width":quad.settings.width,
      "--camera-quad-settings-height":quad.settings.height,
      "--camera-quad-controls-left":quad.controls.left-cameraLeft,
      "--camera-quad-controls-top":quad.controls.top-cameraTop,
      "--camera-quad-controls-width":quad.controls.width,
      "--camera-quad-controls-height":quad.controls.height,
    }: {};
    for(const name of [
      "--camera-quad-preview-left","--camera-quad-preview-top",
      "--camera-quad-preview-width","--camera-quad-preview-height",
      "--camera-quad-hud-left","--camera-quad-hud-top",
      "--camera-quad-hud-width","--camera-quad-hud-height",
      "--camera-quad-settings-left","--camera-quad-settings-top",
      "--camera-quad-settings-width","--camera-quad-settings-height",
      "--camera-quad-controls-left","--camera-quad-controls-top",
      "--camera-quad-controls-width","--camera-quad-controls-height",
    ]) {
      if(quad) writeCss(name,Math.max(0,quadVars[name]??0)+"px");
      else clearCss(name);
    }
    const tabletop=horizontal?.kind==="tabletop"&&!quad;
    // Both help overlays are body portals: use absolute CSS viewport
    // coordinates, not the shell-local offsets used by inline dialogs.
    const controls=quad?.controls??(tabletop?horizontal?.controls:vertical?.controls);
    const actualHelpPane=currentTab==="camera"?(controls??workspace):workspace;
    if(actualHelpPane){publishHelpBounds(actualHelpPane);publishCompactControls(actualHelpPane);}
    else if(helpFallback){publishHelpBounds(helpFallback);publishCompactControls(helpFallback);}
    // Navigation is a child of app-shell, not the camera viewport. In the
    // quad and tabletop layouts use the actual control pane's horizontal
    // intersection in shell coordinates, just as side/single layouts do.
    const navPane=quad?.controls??(tabletop?horizontal?.controls:null);
    if(navPane){
      const navLeft=Math.max(shellLeft,navPane.left);
      const navRight=Math.min(shellLeft+shellWidth,navPane.left+navPane.width);
      writeCss("--camera-side-nav-left",Math.max(0,navLeft-shellLeft)+"px");
      writeCss("--camera-control-pane-width",Math.max(0,navRight-navLeft)+"px");
    }
    if(root.dataset["cameraTabletop"]!==(tabletop?"true":"false"))root.dataset["cameraTabletop"]=tabletop?"true":"false";
    const horizontalVars:Record<string,number>=horizontal?.kind==="tabletop"&&!quad?{
      "--camera-upper-top":horizontal.preview.top-cameraTop,
      "--camera-upper-height":horizontal.preview.height,
      "--camera-lower-top":horizontal.controls.top-cameraTop,
      "--camera-lower-height":horizontal.controls.height,
      "--camera-tabletop-left":horizontal.preview.left-cameraLeft,
      "--camera-tabletop-width":horizontal.preview.width,
    }:{};
    for(const name of ["--camera-upper-top","--camera-upper-height","--camera-lower-top","--camera-lower-height","--camera-tabletop-left","--camera-tabletop-width"]){
      if(tabletop)writeCss(name,Math.max(0,horizontalVars[name]??0)+"px");else clearCss(name);
    }
  };
  const apply = (state: DisplayTopology) => {
    if (disposed || activeAdaptation !== token || !Number.isSafeInteger(state.revision) ||
        state.revision < 0 || state.revision < lastRevision) return;
    if(!Number.isFinite(state.widthPx) || !Number.isFinite(state.heightPx) ||
       state.widthPx<=0 || state.heightPx<=0 || !Array.isArray(state.foldingFeatures)){
      // An Activity that disappeared may report 0x0 after a fold. Do not
      // preserve the old measured pane layout or its TextureView placement.
      // An older revision is discarded by the earlier guard above.
      lastNative=null;
      lastRevision=state.revision;
      syncContentObservation();
      resetUntrustedLayout();
      return;
    }
    lastRevision = state.revision;
    lastNative = state;
    syncContentObservation();
    measure();
  };
  // Tab changes can remount the scroll root under an unchanged app shell.
  let observedContent: Element | null = null;
  // Coalesce resize/mutation bursts without postponing measurements forever:
  // continuous DOM mutations must not starve fold layout updates.
  const scheduleMeasure = () => {
    if (disposed || activeAdaptation !== token || refreshFrame) return;
    refreshFrame = requestAnimationFrame(() => {
      refreshFrame = 0;
      measure();
    });
  };
  // WindowManager, CSS resize and viewport changes can occur in bursts when
  // the hinge animates. One RAF update avoids repeated synchronous DOM writes.
  window.addEventListener("resize", scheduleMeasure);
  window.addEventListener("orientationchange", scheduleMeasure);
  window.visualViewport?.addEventListener("resize", scheduleMeasure);
  // On mobile pinch/keyboard pans VisualViewport can move without resizing.
  window.visualViewport?.addEventListener("scroll", scheduleMeasure);
  const geometryObserver = typeof ResizeObserver !== "undefined"
    ? new ResizeObserver(scheduleMeasure) : null;
  const shell = document.querySelector(".app-shell");
  if (shell) geometryObserver?.observe(shell);
  const camera = document.querySelector(".camera-screen");
  if (camera) geometryObserver?.observe(camera);
  let observedCamera: Element | null = camera;
  // A normal single-screen WebView can mutate many Settings rows during
  // navigation/theme changes. Those content additions do not move any fold
  // pane. Keep the observer attached for camera/tab remounts, but avoid
  // unnecessary forced layout reads on a regular Android emulator.
  let observedTab = root.dataset["activeMulticamTab"] ?? "";
  const mutations = typeof MutationObserver !== "undefined" ? new MutationObserver(() => {
    const nextCamera = document.querySelector(".camera-screen");
    const cameraChanged = nextCamera !== observedCamera;
    if (cameraChanged) {
      if (observedCamera) geometryObserver?.unobserve(observedCamera);
      if (nextCamera) geometryObserver?.observe(nextCamera);
      observedCamera = nextCamera;
    }
    const nextTab = root.dataset["activeMulticamTab"] ?? "";
    const tabChanged = nextTab !== observedTab;
    observedTab = nextTab;
    // Real fold-pane geometry can change when controls expand/collapse, even
    // without a CSS viewport resize. Preserve that full observation path.
    const foldHasSeparatingHinge = hasPlausibleSeparatingHinge(lastNative);
    if (cameraChanged || tabChanged || foldHasSeparatingHinge) scheduleMeasure();
  }) : null;
  // Retain content observation for real separating hinges and for any
  // dynamic transition INTO a fold. Ordinary screens have no fold panes,
  // and observing every Settings mutation needlessly schedules browser work.
  let contentObserved = false;
  const syncContentObservation = () => {
    if (!mutations) return;
    const currentContent = document.querySelector(".app-scroll");
    const needed = currentContent !== null && hasPlausibleSeparatingHinge(lastNative);
    if (needed === contentObserved &&
        (!needed || currentContent === observedContent)) return;
    mutations.disconnect();
    contentObserved = needed;
    observedContent = needed ? currentContent : null;
    if (observedContent) mutations.observe(observedContent, { childList: true, subtree: true });
  };
  // Tab transitions already emit an explicit event, even on ordinary phones.
  // Retarget the ResizeObserver there without requiring a subtree observer.
  const onTabRendered = () => {
    const nextCamera = document.querySelector(".camera-screen");
    if (nextCamera !== observedCamera) {
      if (observedCamera) geometryObserver?.unobserve(observedCamera);
      if (nextCamera) geometryObserver?.observe(nextCamera);
      observedCamera = nextCamera;
    }
    observedTab = root.dataset["activeMulticamTab"] ?? "";
    syncContentObservation();
    scheduleMeasure();
  };
  window.addEventListener("multicam-tab-rendered", onTabRendered);
  syncContentObservation();
  measure();
  if (Capacitor.isNativePlatform()) {
    void NativeDisplay.addListener("topologyChanged", apply).then(handle => {
      if (disposed) { void handle.remove(); return; }
      listener = handle;
      void NativeDisplay.startObserving({ ownerId }).then(state => {
        if (disposed) {
          // A slow native start may finish AFTER the React screen unmounted.
          // Stop it again so it cannot leak a WindowManager observer.
          void NativeDisplay.stopObserving({ ownerId }).catch(() => undefined);
          return;
        }
        apply(state);
      }).catch(() => {
        if (!disposed && activeAdaptation === token) resetUntrustedLayout();
      });
    }).catch(() => {
      if (!disposed && activeAdaptation === token) resetUntrustedLayout();
    });
  }
  return () => {
    disposed = true;
    forgetActiveFoldSnapshot(token);
    window.removeEventListener("multicam-tab-rendered", onTabRendered);
    window.removeEventListener("resize", scheduleMeasure);
    window.removeEventListener("orientationchange", scheduleMeasure);
    window.visualViewport?.removeEventListener("resize", scheduleMeasure);
    window.visualViewport?.removeEventListener("scroll", scheduleMeasure);
    mutations?.disconnect();
    if (observedCamera) geometryObserver?.unobserve(observedCamera);
    observedCamera = null;
    geometryObserver?.disconnect();
    cancelAnimationFrame(refreshFrame);
    void listener?.remove();
    if (Capacitor.isNativePlatform()) void NativeDisplay.stopObserving({ ownerId }).catch(() => {});
    if (activeAdaptation === token) {
      clearRoundLayout();clearLargeText();clearCompactControls();
      for(const axis of helpAxes)clearCss("--help-safe-"+axis);
      for(const name of ["--tablet-camera-preview-left","--tablet-camera-preview-width","--tablet-camera-controls-left","--tablet-camera-top","--tablet-camera-height"])clearCss(name);
      for(const name of ["--fold-nav-bottom","--fold-nav-height","--fold-content-height"])clearCss(name);
      activeAdaptation = null;
      ["foldInfo","foldCount","foldSplit","separatingFold","occludingFold","foldRegions","foldWorkspace","foldSurface","cameraSplit","cameraTabletop","windowClass","windowHeight","tabletLayout"].forEach(key => { delete root.dataset[key]; });
      ["--app-viewport-height","--app-visible-height","--app-visible-width","--tablet-measured-rail-width","--tablet-settings-columns","--tablet-settings-left","--tablet-settings-width","--tablet-nav-left","--tablet-nav-width","--tablet-monitor-max-width","--tablet-tools-max-height","--tablet-small-tools-max-height","--app-visible-left","--app-visible-top","--app-dialog-left","--app-dialog-top","--app-dialog-width","--app-dialog-height","--fold-work-left","--fold-work-width","--fold-work-height","--fold-work-top","--fold-work-y-offset","--camera-left-pane-start","--camera-side-nav-left","--camera-left-pane-width","--camera-right-pane-left","--camera-right-pane-width","--camera-control-pane-left","--camera-control-pane-width","--camera-single-top","--camera-single-height","--camera-upper-top","--camera-upper-height","--camera-lower-top","--camera-lower-height","--camera-tabletop-left","--camera-tabletop-width","--camera-quad-preview-left","--camera-quad-preview-top","--camera-quad-preview-width","--camera-quad-preview-height","--camera-quad-hud-left","--camera-quad-hud-top","--camera-quad-hud-width","--camera-quad-hud-height","--camera-quad-settings-left","--camera-quad-settings-top","--camera-quad-settings-width","--camera-quad-settings-height","--camera-quad-controls-left","--camera-quad-controls-top","--camera-quad-controls-width","--camera-quad-controls-height"].forEach(key => clearCss(key));
    }
  };
}

/** Real usable CSS WINDOW geometry, not device branding or a UA string.
 * Tablet-sized Android windows may be portrait, landscape or split-screen.
 * The policy never manufactures WindowManager folds and never locks rotation.
 */
export type TabletLayout = "none" | "portrait" | "landscape";
export interface TabletWindow {
  width: number;
  height: number;
  /** Native report when present; null during bridge startup or on web. */
  reportedFoldCount?: number | undefined;
  nativeReportValid?: boolean | undefined;
  /** Current visible VisualViewport; may shrink while layout viewport is
   * unchanged by Android's keyboard or pinch zoom. */
  visibleHeight?: number | undefined;
  visibleWidth?: number | undefined;
  visibleScale?: number | undefined;
  visibleOffsetLeft?: number | undefined;
  visibleOffsetTop?: number | undefined;
}

/** A tablet layout is deliberately unavailable in narrow multi-window panes,
 * with an on-screen keyboard reducing available space, or where a genuine
 * folding feature is present. Those states retain existing safe phone/fold UI.
 */
export function tabletLayoutForWindow(input: TabletWindow): TabletLayout {
  const {width,height,reportedFoldCount,nativeReportValid,visibleHeight,visibleWidth,visibleScale,visibleOffsetLeft,visibleOffsetTop}=input;
  if (!Number.isFinite(width) || !Number.isFinite(height) ||
      width<=0 || height<=0 || width>10000 || height>10000) return "none";
  if ((typeof visibleOffsetLeft==="number"&&!Number.isFinite(visibleOffsetLeft))||(typeof visibleOffsetTop==="number"&&!Number.isFinite(visibleOffsetTop)))return "none";
  if (nativeReportValid===false || (reportedFoldCount!==undefined &&
      (!Number.isSafeInteger(reportedFoldCount) || reportedFoldCount<0 ||
        reportedFoldCount>0))) return "none";
  // A report from before rotation/split-screen may extend beyond the
  // current window. Avoid activating tablet rails from obsolete geometry.
  if(typeof visibleWidth==="number"&&Number.isFinite(visibleWidth)&&visibleWidth>0&&typeof visibleOffsetLeft==="number"&&Number.isFinite(visibleOffsetLeft)&&(visibleOffsetLeft< -1||visibleOffsetLeft+visibleWidth>width+1))return "none";
  if(typeof visibleHeight==="number"&&Number.isFinite(visibleHeight)&&visibleHeight>0&&typeof visibleOffsetTop==="number"&&Number.isFinite(visibleOffsetTop)&&(visibleOffsetTop< -1||visibleOffsetTop+visibleHeight>height+1))return "none";
  // Negative explicit dimensions are corrupt, unlike the transient zero
  // emitted during rotation. Do not publish tablet controls for them.
  if((typeof visibleWidth==="number"&&visibleWidth<0)||(typeof visibleHeight==="number"&&visibleHeight<0)||(typeof visibleScale==="number"&&visibleScale<0))return "none";
  // Pinch zoom can reduce usable visual geometry without a layout resize.
  if(typeof visibleScale==="number"&&Number.isFinite(visibleScale)&&(visibleScale>1.15||(visibleScale>0&&visibleScale<.85)))return "none";
  // Android's soft keyboard often shrinks VisualViewport only. Keep using
  // layout viewport for orientation, but fall back to the compact controls
  // when a keyboard/pinch leaves too little actual visible space.
  // Ignore transient 0/NaN viewport reports during Activity rotation.
  if (typeof visibleHeight === "number" && Number.isFinite(visibleHeight) &&
      visibleHeight > 0 && (visibleHeight < 480 || height - visibleHeight >= Math.max(180,height * .24)))
    return "none";
  if (typeof visibleWidth === "number" && Number.isFinite(visibleWidth) &&
      visibleWidth > 0 && (visibleWidth < 480 || width - visibleWidth >= Math.max(160,width * .35)))
    return "none";
  // Use logical CSS pixels of the APP, never physical panel resolution.
  // A 600x800 app window can rotate to 800x600 without losing tablet UI.
  // 800 wide x 600 tall still leaves a usable 550px preview beside the
  // 250px recording rail. Do not classify a 780x360 landscape phone.
  // Nearly square freeform windows and square tablets must not bounce
  // between portrait/landscape rails for a 1px insets/rotation jitter.
  if ((width>=740 && height>=740 && Math.abs(width-height)<64)||(height>width && width>=600 && height>=740)) {
    if(typeof visibleWidth==="number"&&Number.isFinite(visibleWidth)&&visibleWidth>0&&visibleWidth<600)return "none";
    return "portrait";
  }
  // A floating IME may shrink both dimensions just below the independent
  // loss thresholds. Keep at least 400px beside the recording rail.
  if (width>height && width>=800 && height>=600) {
    if(typeof visibleWidth==="number"&&Number.isFinite(visibleWidth)&&visibleWidth>0&&visibleWidth<600)return "none";
    return "landscape";
  }
  return "none";
}


/** Use the real visible width to size the landscape controls, not the
 * physical panel or a wide layout viewport behind a floating keyboard. */
/** The existing measured window drives the editor monitor without a second
 * observer. Keep its 16:9 width within the visible area. */
export function tabletEditorMonitorWidth(layout:TabletLayout,width:number,height:number):number|null{
 if(layout==="none"||![width,height].every(Number.isFinite)||width<=0||height<=0)return null;
 return Math.floor(Math.min(width,980,height*.9));
}
/** Real visible width controls Settings columns, including floating windows. */
export function tabletSettingsColumns(layout:TabletLayout,visibleWidth:number):1|2|null{
 if(layout==="none"||!Number.isFinite(visibleWidth)||visibleWidth<=0)return null;
 return visibleWidth>=760?2:1;
}
export function tabletCameraRailWidth(layout:TabletLayout,visibleWidth:number):number|null{
 if(layout!=="landscape"||!Number.isFinite(visibleWidth)||visibleWidth<600)return null;
 return Math.round(Math.min(360,Math.max(200,visibleWidth*.26),visibleWidth*.36));
}

/** Center the bottom navigation within the visible tablet window, not the
 * hidden portion behind a shifted or floating viewport. */
export function tabletNavigationBounds(layout:TabletLayout,visibleLeft:number,visibleWidth:number):{left:number;width:number}|null{
 if(layout==="none"||!Number.isFinite(visibleLeft)||visibleLeft<0||!Number.isFinite(visibleWidth)||visibleWidth<600)return null;
 const width=Math.min(840,visibleWidth);
 return {left:visibleLeft+(visibleWidth-width)/2,width};
}

/** Keep the complete Settings workspace inside the currently visible
 * tablet rectangle, including the advanced tool controls. */
export function tabletSettingsBounds(layout:TabletLayout,visibleLeft:number,visibleWidth:number):{left:number;width:number;columns:1|2}|null{
 const columns=tabletSettingsColumns(layout,visibleWidth);
 if(columns===null||!Number.isFinite(visibleLeft)||visibleLeft<0||visibleWidth<600)return null;
 const width=Math.min(1120,visibleWidth);
 return {left:visibleLeft+(visibleWidth-width)/2,width,columns};
}

import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { activateAccessibleDialog } from "@/lib/accessible-dialog";
import { AnimatePresence, motion } from "framer-motion";
import { Info, X } from "lucide-react";
import { useT, type TipKey } from "@/lib/i18n";

/** Native click activation supports keyboard and TalkBack as well as taps.
 * A long pointer press opens help exactly once, without toggling the tool. */
export function useLongPress(onLong: () => void, onTap?: () => void) {
  const timer = useRef<number | null>(null);
  const fired = useRef(false);
  const latest = useRef({onLong,onTap}); latest.current={onLong,onTap};
  const clear = () => { if (timer.current !== null) window.clearTimeout(timer.current); timer.current = null; };
  useEffect(()=>()=>{if(timer.current!==null)window.clearTimeout(timer.current);},[]);
  return {
    onPointerDown: (event:React.PointerEvent) => {
      if(event.button>0)return;
      fired.current=false;clear();
      timer.current=window.setTimeout(()=>{timer.current=null;fired.current=true;navigator.vibrate?.(15);latest.current.onLong();},500);
    },
    onPointerUp: clear, onPointerLeave: clear, onPointerCancel: clear,
    onClick:(event:React.MouseEvent)=>{
      if(event.detail!==0&&fired.current){fired.current=false;event.preventDefault();event.stopPropagation();return;}
      fired.current=false;latest.current.onTap?.();
    },
    onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
  };
}

export function LongPressLabel({ tipKey, onOpen, children }: { tipKey: TipKey; onOpen: (k: TipKey) => void; children: ReactNode }) {
  const handlers = useLongPress(() => onOpen(tipKey),()=>onOpen(tipKey));
  return <span role="button" tabIndex={0} {...handlers} onKeyDown={event=>{if(event.key==="Enter"||event.key===" "){event.preventDefault();event.stopPropagation();onOpen(tipKey);}}} className="inline-flex cursor-help select-none items-center gap-1 [touch-action:manipulation]">{children}</span>;
}

export function ProTipPopover({ tipKey, onClose }: { tipKey: TipKey | null; onClose: () => void }) {
  const { tip, t } = useT();
  const dialogRef=useRef<HTMLDivElement>(null);
  const closeRef=useRef(onClose);closeRef.current=onClose;
  // A closed camera must not allocate a portal during startup or SSR.
  // Wait for a client effect even if an initial tip was already selected.
  const [portalReady,setPortalReady]=useState(false);
  useEffect(()=>{if(tipKey)setPortalReady(true);},[tipKey]);
  useEffect(()=>{if(portalReady&&tipKey&&dialogRef.current)return activateAccessibleDialog(dialogRef.current,()=>closeRef.current());return undefined;},[tipKey,portalReady]);
  if(!portalReady||typeof document==="undefined")return null;
  return createPortal(<AnimatePresence>{tipKey && <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="multicam-protip-overlay fixed inset-0 z-[55] flex items-end justify-center p-4 pb-[calc(6.5rem+env(safe-area-inset-bottom))] sm:items-center" onClick={onClose}>
    <motion.div ref={dialogRef} role="dialog" aria-modal="true" aria-label={tip(tipKey)[0]} tabIndex={-1} initial={{ y: 20, scale: .96 }} animate={{ y: 0, scale: 1 }} exit={{ y: 12, opacity: 0 }} transition={{ type: "spring", damping: 24, stiffness: 340 }} onClick={(e) => e.stopPropagation()} className="multicam-help-card glass-panel w-full max-w-sm rounded-2xl p-4">
      <div className="mb-2 flex items-center justify-between gap-2"><h3 className="flex items-center gap-2 font-semibold"><Info className="size-4 text-tracking" />{tip(tipKey)[0]}</h3><button aria-label={t("close")} onClick={onClose} className="rounded-full p-1 text-muted-foreground hover:text-foreground"><X className="size-4" /></button></div>
      <p className="text-sm leading-relaxed text-muted-foreground">{tip(tipKey)[1]}</p>
    </motion.div>
  </motion.div>}</AnimatePresence>,document.body);
}

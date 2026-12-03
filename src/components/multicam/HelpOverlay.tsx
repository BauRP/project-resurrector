import { createPortal } from "react-dom";
import {useEffect,useRef} from "react";
import {activateAccessibleDialog} from "@/lib/accessible-dialog";
import { AnimatePresence, motion } from "framer-motion";
import { X } from "lucide-react";

export function HelpOverlay({ entry, open, onClose }: {
  entry: [string, string]; open: boolean; onClose: () => void;
}) {
  const dialogRef=useRef<HTMLDivElement>(null);
  const closeRef=useRef(onClose);closeRef.current=onClose;
  useEffect(()=>{if(open&&dialogRef.current)return activateAccessibleDialog(dialogRef.current,()=>closeRef.current());return undefined;},[open]);
  if (typeof document === "undefined") return null;
  return createPortal(
    <AnimatePresence>{open && <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={onClose} className="multicam-help-overlay fixed inset-0 z-[200] flex items-center justify-center bg-background p-6">
      <motion.div ref={dialogRef} role="dialog" aria-modal="true" aria-label={entry[0]} tabIndex={-1} initial={{ scale: .92, y: 8 }} animate={{ scale: 1, y: 0 }} exit={{ scale: .95 }} transition={{ type: "spring", stiffness: 420, damping: 30 }} onClick={(e) => e.stopPropagation()} className="multicam-help-card glass-panel w-full max-w-xs rounded-2xl p-4 text-start text-xs">
        <div className="mb-2 flex items-center justify-between gap-2"><b className="text-sm">{entry[0]}</b><button aria-label="Закрыть" onClick={onClose}><X className="size-4" /></button></div>
        <p className="leading-relaxed text-muted-foreground">{entry[1]}</p>
      </motion.div>
    </motion.div>}</AnimatePresence>,
    document.body,
  );
}

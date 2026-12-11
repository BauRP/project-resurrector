/** Coalesce observer bursts and move forced geometry reads out of the
 * ResizeObserver delivery phase. Do not keep a callback alive on tab exit. */
export function observeEditorGeometry(elements: readonly (Element | null)[], measure: () => void): () => void {
  let frame: number | null = null;
  let active = true;
  const schedule = () => {
    if (!active || frame !== null) return;
    frame = window.requestAnimationFrame(() => {
      frame = null;
      if (active) measure();
    });
  };
  const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(schedule) : null;
  if (observer) {
    for (const element of elements) if (element) observer.observe(element);
  } else {
    window.addEventListener("resize", schedule);
    window.addEventListener("orientationchange", schedule);
  }
  schedule();
  return () => {
    active = false;
    if (frame !== null) window.cancelAnimationFrame(frame);
    frame = null;
    observer?.disconnect();
    window.removeEventListener("resize", schedule);
    window.removeEventListener("orientationchange", schedule);
  };
}

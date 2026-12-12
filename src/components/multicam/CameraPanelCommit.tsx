import { useEffect } from "react";

/** A sibling INSIDE the Suspense boundary, not a loading-state prediction.
 * It runs only when the actual camera panel commits. The geometry listener
 * observes the newly mounted DOM on its next frame. No visual node is added.
 */
export function CameraPanelCommit({ onCommit }: { onCommit: () => void }) {
  useEffect(() => {
    window.dispatchEvent(new Event("multicam-tab-rendered"));
    onCommit();
  }, [onCommit]);
  return null;
}

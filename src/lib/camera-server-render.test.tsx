import { describe, expect, it } from "vitest";
import { renderToString } from "react-dom/server";
import { CameraWorkspace } from "@/components/multicam/CameraWorkspace";
import { CameraTab } from "@/components/multicam/CameraTab";
import { HelpOverlay } from "@/components/multicam/HelpOverlay";
import { ProTipPopover } from "@/components/multicam/ProTip";
import { MulticamStoreProvider } from "./multicam-store";

describe("camera preview server rendering", () => {
  it("renders both ownership subscribers without abandoning the server boundary", () => {
    expect(() => renderToString(<MulticamStoreProvider><CameraWorkspace /></MulticamStoreProvider>)).not.toThrow();
    expect(() => renderToString(<MulticamStoreProvider><CameraTab /></MulticamStoreProvider>)).not.toThrow();
  });
  it("defers even initially open help portals until client effects", () => {
    const html=renderToString(<MulticamStoreProvider>
      <HelpOverlay entry={["Help","Description"]} open onClose={()=>{}} />
      <ProTipPopover tipKey="shutter" onClose={()=>{}} />
    </MulticamStoreProvider>);
    expect(html).not.toContain('role="dialog"');
  });
});
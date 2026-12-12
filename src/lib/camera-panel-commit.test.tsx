import { lazy, Suspense, type ComponentType } from "react";
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CameraPanelCommit } from "@/components/multicam/CameraPanelCommit";

afterEach(cleanup);
function pendingPanel() {
  let finish!: (value: { default: ComponentType }) => void;
  const pending = new Promise<{ default: ComponentType }>(resolve => { finish=resolve; });
  return { Panel: lazy(() => pending), resolve: () => finish({default:()=> <div className="camera-screen">Actual camera</div>}) };
}
describe("actual camera commit, not lazy import request", () => {
  it("notifies only after the resolved camera DOM exists", async () => {
    const {Panel,resolve}=pendingPanel();
    const commit=vi.fn(()=>expect(document.querySelector(".camera-screen")).not.toBeNull());
    const event=vi.fn();
    window.addEventListener("multicam-tab-rendered",event);
    try {
      render(<Suspense fallback={<p>Loading camera</p>}><Panel/><CameraPanelCommit onCommit={commit}/></Suspense>);
      expect(screen.getByText("Loading camera")).toBeTruthy();
      expect(commit).not.toHaveBeenCalled();
      expect(event).not.toHaveBeenCalled();
      await act(async()=>{resolve();});
      expect(screen.getByText("Actual camera")).toBeTruthy();
      expect(commit).toHaveBeenCalledOnce();
      expect(event).toHaveBeenCalledOnce();
    } finally {window.removeEventListener("multicam-tab-rendered",event);}
  });
  it("does not request diagnostics for a camera abandoned during loading", async () => {
    const {Panel,resolve}=pendingPanel();
    const commit=vi.fn();
    const view=render(<Suspense fallback={<p>Loading camera</p>}><Panel/><CameraPanelCommit onCommit={commit}/></Suspense>);
    view.unmount();
    await act(async()=>{resolve();});
    expect(commit).not.toHaveBeenCalled();
  });
});

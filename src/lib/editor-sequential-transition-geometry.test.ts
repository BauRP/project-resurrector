import {describe,it,expect,vi} from "vitest";
import {EXTRA_SEQUENTIAL_TRANSITIONS,transitionGeometry,clipTransitionGeometry} from "./editor-sequential-transition-geometry";
import {planSequentialVideoRender,SEQUENTIAL_TRANSITION_TYPES} from "./editor-sequential-render";
describe("existing 2D transition geometry",()=>{
 it("supports every existing transition including the bounded perspective effects",()=>{
  expect(EXTRA_SEQUENTIAL_TRANSITIONS).toHaveLength(24);
  expect(SEQUENTIAL_TRANSITION_TYPES.size).toBe(30);
  for(const type of EXTRA_SEQUENTIAL_TRANSITIONS){
   const state=transitionGeometry(type,.5,3);
   expect([state.dx,state.dy,state.sx,state.sy,state.rotation,state.amount].every(Number.isFinite)).toBe(true);
  }
  for(const type of ["flip","flipV","cube","swing"])expect(SEQUENTIAL_TRANSITION_TYPES.has(type)).toBe(true);
  expect(SEQUENTIAL_TRANSITION_TYPES.has("unknown-effect")).toBe(false);
  expect(typeof planSequentialVideoRender).toBe("function");
 });
 it("uses directional movement, rotation, scale and filters at the centered cut",()=>{
  expect(transitionGeometry("slide",.25,2.75).dx).toBeCloseTo(-.2);
  expect(transitionGeometry("slideV",.75,3.25).dy).toBeCloseTo(.2);
  expect(transitionGeometry("zoom",.5,3).sx).toBe(1.5);
  expect(transitionGeometry("spin",.5,3).rotation).toBe(Math.PI);
  expect(transitionGeometry("fold",.5,3).sx).toBeCloseTo(.05);
  expect(transitionGeometry("blur",.5,3).filter).toBe("blur(14px)");
  expect(transitionGeometry("invert",.5,3).filter).toBe("invert(1)");
 });
 it("clips wipes and doors on the video rectangle, and leaves an inactive mask untouched",()=>{
  const ctx={beginPath:vi.fn(),rect:vi.fn(),clip:vi.fn()};
  clipTransitionGeometry(ctx as unknown as CanvasRenderingContext2D,transitionGeometry("wipe",.25,2.75),10,20,100,80);
  expect(ctx.rect).toHaveBeenLastCalledWith(10,20,50,80);
  clipTransitionGeometry(ctx as unknown as CanvasRenderingContext2D,transitionGeometry("doors",.25,2.75),10,20,100,80);
  expect(ctx.rect).toHaveBeenLastCalledWith(35,20,50,80);
  clipTransitionGeometry(ctx as unknown as CanvasRenderingContext2D,transitionGeometry("wipe",0,2.5),10,20,100,80);
  expect(ctx.clip).toHaveBeenCalledTimes(2);
 });
});
